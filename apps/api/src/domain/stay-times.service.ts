import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, NotFoundException } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { FIXIE_MEMBER, OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { fill, settlingPlaybook, type Playbook } from "@stayfix/playbook";
import { ConversationSchema, MessageSchema, ReservationSchema, TicketSchema, type Reservation } from "../entities/index.js";
import { moveGuestCodes } from "./access-codes.js";
import { CasesService } from "./cases.service.js";
import { ConversationsService } from "./conversations.service.js";
import { EventBus, makeEvent, type Uow } from "./event-bus.js";
import { cleaningJobOn, clock, earliestCheckIn, latestCheckOut, minutes, PEST_CONTROL_STEP } from "./guest-booking.js";
import { UNIT_PLACE, doorKindOf, unitTimeZone } from "./places.js";
import { isOff, localInstant, NO_NIGHTS } from "./stays.js";
import { clockTime } from "./time.js";
import { TicketsService } from "./tickets.service.js";

/** Earlier than this before now still counts as "now" (the guest says "I'm leaving now"). */
const NOW_SLACK_MS = 15 * 60_000;
const CONFIRM_WITHIN_MS = 60 * 60_000;
const CODE_GRACE_MS = 60 * 60_000;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CHANGES: C.StayTimeChange[] = ["early_check_out", "late_check_out", "early_check_in"];
const TOPIC: Record<C.StayTimeChange, string> = { early_check_out: "Early check-out", late_check_out: "Late check-out", early_check_in: "Early check-in" };

/**
 * A guest's check-in or check-out moved by Fixie within what the plan allows: the reservation, its
 * door codes and the apartment's cleaning move together, under the case, in one transaction.
 */
@Injectable()
export class StayTimesService {
  /** The early check-out each conversation was last asked to confirm; a yes counts only for it, and only from a later guest message. */
  private readonly asked = new Map<string, C.LocalSlot & { at: Date }>();

  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly cases: CasesService,
    private readonly tickets: TicketsService,
    private readonly conversations: ConversationsService,
  ) {}

  async now(conversationId: string, at = new Date()): Promise<C.StayTimesNow> {
    const em = this.em.fork();
    const r = await this.reservationOf(em, conversationId);
    return this.read(em, r, at);
  }

  async change(conversationId: string, input: { change: C.StayTimeChange; date?: string; time: string; confirmed?: boolean }, actor: C.Actor, at = new Date()): Promise<C.StayTimesResult> {
    return this.bus.run(async (uow) => {
      const { em } = uow;
      const r = await this.reservationOf(em, conversationId, true);
      const playbook = settlingPlaybook(input.change);
      const lines = playbook?.settle?.guestLines;
      const no = (reason: string, extra: { latestCheckOut?: string | null; earliestCheckIn?: string | null } = {}): C.StayTimesResult => ({
        changed: false,
        reason,
        guestMessage: lines ? fill(lines.notPossible, { reason }) : reason,
        ...extra,
      });
      if (!playbook || !lines) return no("A colleague from our team decides this one.");
      if (!HHMM.test(input.time)) return no("The time must be written as HH:MM.");
      if (input.date !== undefined && !DATE.test(input.date)) return no("The date must be written as YYYY-MM-DD.");
      const tz = unitTimeZone(r.unit);
      const allowed = await this.read(em, r, at);
      let cleaning: string | null = null;
      let codesUntil: Date | null = null;
      const from = { checkIn: { date: r.arrivalDate, time: r.checkInTime }, checkOut: { date: r.departureDate, time: r.checkOutTime } };

      if (input.change === "early_check_out") {
        const date = input.date ?? r.departureDate;
        const leaveAt = localInstant(date, input.time, tz);
        if (isOff(r.lifecycleState) || at.getTime() >= r.checkOutAt.getTime()) return no("the stay has already ended.");
        if (at.getTime() < r.checkInAt.getTime()) return no("the stay has not started yet; changes before arrival go through the booking platform.");
        if (leaveAt.getTime() >= r.checkOutAt.getTime()) return no(`that is not earlier than the booked check-out (${r.departureDate} ${r.checkOutTime}).`);
        if (leaveAt.getTime() < at.getTime() - NOW_SLACK_MS || date < r.arrivalDate) return no("that time has already passed.");
        // The stay ends with no way back for Fixie: another day, or within the hour, only on the guest's yes to this exact time.
        if ((date !== r.departureDate || leaveAt.getTime() - at.getTime() < CONFIRM_WITHIN_MS) && !(input.confirmed && (await this.guestAnswered(em, conversationId, { date, time: input.time })))) {
          this.asked.set(conversationId, { date, time: input.time, at });
          return { changed: false, reason: "The guest has not confirmed this date and time yet.", confirm: true, guestMessage: fill(lines.confirm ?? lines.confirmed, { date: dayLabel(date), time: input.time }) };
        }
        this.asked.delete(conversationId);
        cleaning = await this.moveCleaning(em, r, { date, time: input.time }, "Moved with the guest's earlier check-out", actor, uow);
        r.departureDate = date;
        r.checkOutTime = input.time;
        // The door keeps opening a while after the new time (loading the car, a forgotten charger), never past the booking.
        codesUntil = new Date(Math.min(r.checkOutAt.getTime(), leaveAt.getTime() + CODE_GRACE_MS));
        r.checkOutAt = leaveAt;
        await moveGuestCodes(em, r.id, { until: codesUntil }, at);
      } else if (input.change === "late_check_out") {
        if (allowed.latestCheckOut === null) return no("the stay has already ended.");
        if (input.date !== undefined && input.date !== r.departureDate) return no("a later check-out is on the departure day only; staying another night is a new booking.");
        if (minutes(input.time) <= minutes(r.checkOutTime)) return no(`that is not later than the booked check-out (${r.checkOutTime}).`);
        const limit = await latestCheckOut(em, r);
        if (minutes(input.time) > minutes(allowed.latestCheckOut)) {
          const declined = no(lines.reasons?.[limit.why] ?? "a check-out that late is not possible.");
          return lines.offerLuggage ? { ...declined, guestMessage: `${declined.guestMessage} ${lines.offerLuggage}` } : declined;
        }
        const leaveAt = localInstant(r.departureDate, input.time, tz);
        if (leaveAt.getTime() <= at.getTime()) return no("that time has already passed.");
        cleaning = await this.moveCleaning(em, r, { date: r.departureDate, time: input.time }, "Moved with the guest's later check-out", actor, uow, limit.cleanBy);
        const booked = r.checkOutAt;
        r.checkOutTime = input.time;
        r.checkOutAt = leaveAt;
        await moveGuestCodes(em, r.id, { until: leaveAt, endedAt: booked }, at);
      } else {
        if (allowed.earliestCheckIn === null) return no("the check-in time has already come.");
        if (input.date !== undefined && input.date !== r.arrivalDate) return no("an earlier check-in is on the arrival day only; arriving a day earlier is a new booking.");
        if (minutes(input.time) >= minutes(r.checkInTime)) return no(`that is not earlier than the booked check-in (${r.checkInTime}).`, { earliestCheckIn: allowed.earliestCheckIn });
        if (minutes(input.time) < minutes(allowed.earliestCheckIn))
          return no(`the apartment is cleaned after the guest before you; the earliest possible is ${allowed.earliestCheckIn}.`, { earliestCheckIn: allowed.earliestCheckIn });
        const arriveAt = localInstant(r.arrivalDate, input.time, tz);
        if (arriveAt.getTime() < at.getTime() - NOW_SLACK_MS) return no("that time has already passed.");
        r.checkInTime = input.time;
        r.checkInAt = arriveAt;
        await moveGuestCodes(em, r.id, { from: arriveAt }, at);
      }

      const to = { checkIn: { date: r.arrivalDate, time: r.checkInTime }, checkOut: { date: r.departureDate, time: r.checkOutTime } };
      const kase = await this.caseFor(conversationId, playbook, input.change, actor, uow);
      const slot = input.change === "early_check_in" ? "checkIn" : "checkOut";
      uow.emit(makeEvent("reservation.times_changed", actor, { reservationId: r.id, caseId: kase.id, conversationId, change: input.change, from: from[slot], to: to[slot] }));
      await em.flush();
      const said = this.guestLines(playbook, r, to[slot], slot, clockTime(codesUntil ?? r.checkOutAt, tz));
      const first = r.guest.firstName || "The guest";
      const what = `${TOPIC[input.change]}: Fixie moved ${first}'s ${slot === "checkIn" ? "check-in" : "check-out"} from ${from[slot].date} ${from[slot].time} to ${to[slot].date} ${to[slot].time}, within the plan.`;
      await this.conversations.post(conversationId, { role: "agent", text: [what, cleaning].filter(Boolean).join(" "), audience: "team", author: FIXIE_MEMBER }, actor, uow);
      if (kase.playbookId === playbook.id) {
        await this.cases.setStatus(kase.id, "resolved", actor, uow);
        await this.cases.setGuestStatus(kase.id, fill(lines.confirmed, { date: dayLabel(to[slot].date), time: to[slot].time, what: slot === "checkIn" ? "check-in" : "check-out" }), actor, uow);
      }
      return { changed: true, caseId: kase.id, ...to, guestMessage: said };
    });
  }

  private async read(em: EntityManager, r: Reservation, at: Date): Promise<C.StayTimesNow> {
    const over = isOff(r.lifecycleState) || at.getTime() >= r.checkOutAt.getTime();
    // Still in the apartment after the booked time: a later check-out holds while the plan's latest has not passed.
    const latest = isOff(r.lifecycleState) ? null : (await latestCheckOut(em, r)).until;
    const latestOpen = latest && localInstant(r.departureDate, latest, unitTimeZone(r.unit)).getTime() > at.getTime() ? latest : null;
    return {
      checkIn: { date: r.arrivalDate, time: r.checkInTime },
      checkOut: { date: r.departureDate, time: r.checkOutTime },
      latestCheckOut: latestOpen,
      earliestCheckIn: over || at.getTime() >= r.checkInAt.getTime() ? null : (await earliestCheckIn(em, r)).from,
      canStayNights: nightsFree(r.departureDate, (await em.findOne(ReservationSchema, { unit: r.unit.id, arrivalDate: { $gte: r.departureDate }, id: { $ne: r.id }, lifecycleState: { $nin: NO_NIGHTS } }, { orderBy: { arrivalDate: "asc" }, fields: ["arrivalDate"] }))?.arrivalDate ?? null),
      fixieMay: CHANGES.filter((c) => !!settlingPlaybook(c)),
    };
  }

  /** The departure cleaning follows the check-out: the same gap after it, never before it, and done by the next check-in (`cleanBy`). */
  private async moveCleaning(em: EntityManager, r: Reservation, leave: C.LocalSlot, reason: string, actor: C.Actor, uow: Uow, cleanBy: string | null = null): Promise<string | null> {
    const job = await cleaningJobOn(em, r.unit, r.departureDate);
    if (!job?.scheduledTime || !OPEN_TICKET_STATUSES.includes(job.status)) return null;
    // Pests: the apartment is treated before anyone cleans it, so the cleaning keeps its time.
    if (await em.count(TicketSchema, { scope: { unitId: r.unit.id }, playbookStep: PEST_CONTROL_STEP, status: { $in: OPEN_TICKET_STATUSES } })) return `The cleaning ${job.key} stays at ${job.scheduledTime}: pest control comes first.`;
    const gap = Math.max(0, minutes(job.scheduledTime) - minutes(r.checkOutTime));
    const later = leave.date === r.departureDate && minutes(job.scheduledTime) >= minutes(leave.time) && leave.time > r.checkOutTime;
    const latestStart = Math.min(cleanBy ? minutes(cleanBy) : Infinity, 23 * 60 + 59);
    const start = later ? minutes(job.scheduledTime) : Math.max(minutes(leave.time), Math.min(minutes(leave.time) + gap, latestStart));
    const moved = await this.tickets.reschedule(job.id, { date: leave.date, time: clock(start) }, reason, actor, uow);
    return `The cleaning ${moved.key} is now ${moved.scheduledDate} ${moved.scheduledTime}.`;
  }

  private async caseFor(conversationId: string, playbook: Playbook, change: C.StayTimeChange, actor: C.Actor, uow: Uow): Promise<C.Case> {
    const open = await this.cases.openCaseOf(conversationId);
    return open ?? this.cases.open({ conversationId, playbookId: playbook.id, summary: TOPIC[change] }, actor, uow);
  }

  private guestLines(playbook: Playbook, r: Reservation, slot: C.LocalSlot, which: "checkIn" | "checkOut", codeUntil: string): string {
    const lines = playbook.settle!.guestLines;
    const confirmed = fill(lines.confirmed, { date: dayLabel(slot.date), time: slot.time, what: which === "checkIn" ? "check-in" : "check-out" });
    const leaving = lines.leaving?.[doorKindOf(r.unit)];
    return leaving && which === "checkOut" ? `${confirmed} ${fill(leaving, { time: slot.time, codeUntil })}` : confirmed;
  }

  private async guestAnswered(em: EntityManager, conversationId: string, slot: C.LocalSlot): Promise<boolean> {
    const asked = this.asked.get(conversationId);
    if (!asked || asked.date !== slot.date || asked.time !== slot.time) return false;
    return (await em.count(MessageSchema, { conversation: conversationId, role: "guest", createdAt: { $gt: asked.at } })) > 0;
  }

  private async reservationOf(em: EntityManager, conversationId: string, lock = false): Promise<Reservation> {
    const conv = await em.findOne(ConversationSchema, conversationId, { populate: ["reservation"] });
    if (!conv?.reservation) throw new NotFoundException(`Conversation ${conversationId} has no stay`);
    if (lock) await em.findOneOrFail(ReservationSchema, conv.reservation.id, { lockMode: LockMode.PESSIMISTIC_WRITE });
    return em.findOneOrFail(ReservationSchema, conv.reservation.id, { populate: UNIT_PLACE });
  }
}

/** Whole nights between the departure and the next booking's arrival; null when nothing is booked after it. */
const nightsFree = (departure: string, nextArrival: string | null) => (nextArrival ? Math.max(0, Math.round((Date.parse(`${nextArrival}T12:00:00Z`) - Date.parse(`${departure}T12:00:00Z`)) / 86_400_000)) : null);

const dayLabel = (date: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
