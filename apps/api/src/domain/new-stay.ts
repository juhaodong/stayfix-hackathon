import { randomInt } from "node:crypto";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { ReservationSchema } from "../entities/index.js";
import { issueGuestCode } from "./access-codes.js";
import { ConversationsService } from "./conversations.service.js";
import { newId } from "./ids.js";
import { loadUnits, lockIdsOf, unitTimeZone } from "./places.js";
import { localInstant, NO_NIGHTS } from "./stays.js";
import { postWelcome } from "./welcome.js";

const NIGHTS = 2;
/** Lindenhof Loft 31, the video's story (seed/story.ts): a new guest never lands there. */
const STORY_UNIT = "unt-a80ad179fd0b";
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
 * The demo's "new guest": a stay that starts today in an apartment free tonight and tomorrow (else in
 * any apartment but the story's, alongside its stay: a demo stay), for an
 * invented guest (or the name given), booked on a channel, with our automation's confirmation and
 * check-in message and a personal code on the apartment's smart locks. A demo reset wipes it with
 * everything else.
 */
@Injectable()
export class NewStayService {
  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
  ) {}

  async create(input: { name?: string; channel?: C.ChannelName }, now = new Date()): Promise<{ reservationId: string } | null> {
    const em = this.em.fork();
    const units = await loadUnits(em);
    const free = [];
    for (const u of units) {
      const today = localDate(now, unitTimeZone(u));
      const taken = await em.count(ReservationSchema, { unit: u.id, lifecycleState: { $nin: NO_NIGHTS }, arrivalDate: { $lt: addDays(today, NIGHTS) }, departureDate: { $gt: today } });
      if (!taken) free.push(u);
    }
    // The pack's apartments are all let around its snapshot: then the demo stay shares one, never the story's.
    const unit = free.length ? pick(free) : pick(units.filter((u) => u.id !== STORY_UNIT));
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
    const conversation = await this.conversations.findOrStart({ reservationId: r.id, channel: "app_chat" });
    await postWelcome(this.conversations, conversation.id, r, new Date(now.getTime() - 60_000));
    return { reservationId: r.id };
  }
}
