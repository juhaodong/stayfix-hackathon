import { randomInt } from "node:crypto";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { AttachmentSchema, ConversationMemberSchema, ConversationSchema, LockAccessCodeSchema, MessageSchema, ReservationSchema, UnitBlockSchema, type Reservation, type Unit } from "../entities/index.js";
import { issueGuestCode } from "./access-codes.js";
import { ConversationsService } from "./conversations.service.js";
import { newId } from "./ids.js";
import { fixieRulesOfStay, loadUnits, lockIdsOf, unitTimeZone } from "./places.js";
import { localInstant, NO_NIGHTS } from "./stays.js";
import { VACANT_DEMO_UNIT_IDS } from "../seed/pack.js";
import { postWelcome } from "./welcome.js";

const NIGHTS = 2;
const USUAL_CHECK_IN = "15:00";
const CHECK_OUT = "11:00";
const DAY_MS = 86_400_000;
const CHANNELS: C.ChannelName[] = ["airbnbOfficial", "bookingcom", "expedia", "direct"];
const FIRST = ["Mia", "Jonas", "Sofia", "Luca", "Emma", "Noah", "Lea", "Elias", "Clara", "Tom"];
const LAST = ["Berger", "Novak", "Rossi", "Dubois", "Jensen", "Kowalski", "Silva", "Meyer", "Larsen", "Costa"];

const pick = <T>(xs: readonly T[]): T => xs[randomInt(xs.length)]!;
const localDate = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
const localHour = (d: Date, timeZone: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(d));
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * The demo's "new guest": a stay that starts today in the first demo apartment kept free for new guests
 * that is free tonight and tomorrow and not out of use, for an invented guest (or the name given), booked
 * on a channel, with our automation's confirmation and check-in message and a personal code on the
 * apartment's smart locks. Never a pack apartment, never a shared one: when all are taken, `full`.
 * A demo reset wipes it with everything else.
 */
@Injectable()
export class NewStayService {
  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
  ) {}

  async create(input: { name?: string; channel?: C.ChannelName }, now = new Date()): Promise<{ reservationId: string } | { full: true }> {
    const em = this.em.fork();
    // One new guest at a time: two at the same moment would otherwise both find the same apartment free.
    const r = await em.transactional(async (tx) => {
      await tx.getConnection().execute("select pg_advisory_xact_lock(hashtext(?))", ["new-stay"], "all", tx.getTransactionContext());
      return this.book(tx, input, now);
    });
    if (!r) return { full: true };
    try {
      const conversation = await this.conversations.findOrStart({ reservationId: r.id, channel: "app_chat" });
      if ((await fixieRulesOfStay(em, r.id)).permissions.message_first.on) await postWelcome(this.conversations, conversation.id, r, new Date(now.getTime() - 60_000));
    } catch (err) {
      await this.remove(r.id);
      throw err;
    }
    return { reservationId: r.id };
  }

  /** The stay and its code in the first free demo apartment; null when every one is taken. */
  private async book(em: EntityManager, input: { name?: string; channel?: C.ChannelName }, now: Date): Promise<Reservation | null> {
    const units = await loadUnits(em);
    const unit = await this.firstFree(em, VACANT_DEMO_UNIT_IDS.flatMap((id) => units.filter((u) => u.id === id)), now);
    if (!unit) return null;
    const zone = unitTimeZone(unit);
    const today = localDate(now, zone);
    // Check-in has begun: the usual 15:00, or the hour that has just started, so the code and Wi-Fi show.
    const checkInTime = `${String(Math.min(Number(USUAL_CHECK_IN.slice(0, 2)), localHour(now, zone))).padStart(2, "0")}:00`;
    const departureDate = addDays(today, NIGHTS);
    const [firstName, ...rest] = (input.name?.trim() || `${pick(FIRST)} ${pick(LAST)}`).split(/\s+/);
    const lastName = rest.join(" ");
    const nightlyRate = 120;
    const r = em.create(ReservationSchema, {
      id: newId("rsv"),
      externalId: String(randomInt(90_000_000, 100_000_000)),
      isCurrent: true,
      unit: unit.id,
      organisationId: "demo",
      userResourceId: null,
      sourcePms: "stayfix-demo",
      sourceConnectionId: null,
      channelName: input.channel ?? pick(CHANNELS),
      channelId: null,
      channelReservationId: null,
      listingName: unit.name,
      lifecycleState: "during_stay",
      paymentState: "paid",
      reservationCreatedAt: new Date(now.getTime() - 14 * DAY_MS),
      cancelledAt: null,
      arrivalDate: today,
      departureDate,
      checkInTime,
      checkOutTime: CHECK_OUT,
      checkInAt: localInstant(today, checkInTime, zone),
      checkOutAt: localInstant(departureDate, CHECK_OUT, zone),
      totalPrice: nightlyRate * NIGHTS,
      totalPaid: nightlyRate * NIGHTS,
      guest: {
        firstName: firstName!,
        lastName,
        fullName: [firstName, lastName].filter(Boolean).join(" "),
        email: null,
        phone: null,
        country: null,
        city: null,
        composition: { numberOfGuests: 2, adults: 2, children: 0, infants: 0, pets: 0 },
        preferredLanguage: "en",
      },
      pricing: { accommodation: nightlyRate * NIGHTS, nightlyRate, taxAmount: 0, cleaningFee: 0, securityDepositFee: 0, currency: "EUR", couponCode: null, extras: [] },
      operationalData: { guestNotes: null, invoiceTo: null },
      cancellationPolicy: null,
    });
    await issueGuestCode(em, { reservationId: r.id, locks: lockIdsOf(unit), from: r.checkInAt, until: r.checkOutAt });
    await em.flush();
    return r;
  }

  private async firstFree(em: EntityManager, units: Unit[], now: Date): Promise<Unit | null> {
    for (const u of units) {
      const today = localDate(now, unitTimeZone(u));
      if (await em.count(UnitBlockSchema, { unit: u.id, removedAt: null, fromDay: { $lte: addDays(today, NIGHTS - 1) }, toDay: { $gte: today } })) continue;
      if (await em.count(ReservationSchema, { unit: u.id, lifecycleState: { $nin: NO_NIGHTS }, arrivalDate: { $lt: addDays(today, NIGHTS) }, departureDate: { $gt: today } })) continue;
      return u;
    }
    return null;
  }

  /** Takes back a stay whose welcome failed: its code, its thread and the stay itself, so nothing half-made stays. */
  private async remove(reservationId: string): Promise<void> {
    const em = this.em.fork();
    await em.nativeDelete(LockAccessCodeSchema, { reservationId });
    const conversations = await em.find(ConversationSchema, { reservation: reservationId }, { fields: ["id"] });
    const ids = conversations.map((c) => c.id);
    if (ids.length) {
      const messages = await em.find(MessageSchema, { conversation: { $in: ids } }, { fields: ["id"] });
      await em.nativeDelete(AttachmentSchema, { ownerKind: "message", ownerId: { $in: messages.map((m) => m.id) } });
      await em.nativeDelete(MessageSchema, { conversation: { $in: ids } });
      await em.nativeDelete(ConversationMemberSchema, { conversation: { $in: ids } });
      await em.nativeDelete(ConversationSchema, { id: { $in: ids } });
    }
    await em.nativeDelete(ReservationSchema, { id: reservationId });
  }
}
