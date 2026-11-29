import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { stayPlan, type StayTimeLimit } from "@stayfix/playbook";
import { ReservationSchema, TicketSchema, type Reservation, type Ticket } from "../entities/index.js";
import { resolvedOf, withLayers } from "./places.js";
import { NO_NIGHTS, isOff } from "./stays.js";

export const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 86_400_000;
const LAST_MINUTE = 23 * 60 + 59;
const NOT_STARTED: readonly C.TicketStatus[] = ["todo", "acknowledged", "blocked"];

type Unit = Reservation["unit"];

/** The apartment's first planned cleaning that day, not cancelled. */
export async function cleaningJobOn(em: EntityManager, unit: Unit, date: string): Promise<Ticket | null> {
  return em.findOne(
    TicketSchema,
    { scope: { unitId: unit.id }, department: "housekeeping", scheduledDate: date, scheduledTime: { $ne: null }, status: { $ne: "cancelled" } },
    { orderBy: { scheduledTime: "asc" } },
  );
}

/** The playbook step of a pest-control job: while one is open on the unit, nobody stays on and the cleaning waits. */
export const PEST_CONTROL_STEP = "pest_control";

export type LatestCheckOut = {
  /** The latest the guest may stay on the departure day; the booked time when nothing later fits. */
  until: string;
  /** What sets `until`. */
  why: StayTimeLimit;
  /** The latest the departure cleaning may start and still end by the next check-in. */
  cleanBy: string | null;
};

/**
 * The latest the guest may stay on the departure day: the playbook's limit, the apartment's own
 * (house rules, inherited), and the earliest next check-in less the cleaning. The departure cleaning
 * moves with the check-out, so its planned time limits nothing while it has not started.
 */
export async function latestCheckOut(em: EntityManager, r: Reservation): Promise<LatestCheckOut> {
  const plan = stayPlan();
  const booked = minutes(r.checkOutTime);
  const next = await em.find(ReservationSchema, { unit: r.unit.id, arrivalDate: r.departureDate, id: { $ne: r.id }, lifecycleState: { $nin: NO_NIGHTS } }, { orderBy: { checkInTime: "asc" } });
  const cleaning = await cleaningJobOn(em, r.unit, r.departureDate);
  await withLayers(em, [r.unit]);
  const house = resolvedOf(r.unit).houseRules.latestCheckOutTime ?? null;

  let until = minutes(plan.latestCheckOut);
  let why: StayTimeLimit = "plan";
  if (house && HHMM.test(house) && minutes(house) < until) [until, why] = [minutes(house), "house_rules"];
  const arrival = next[0] ?? null;
  const cleanBy = arrival ? minutes(arrival.checkInTime) - plan.cleaningMinutes : null;
  if (cleanBy !== null && cleanBy < until) [until, why] = [cleanBy, "next_guest"];
  if (cleaning && !NOT_STARTED.includes(cleaning.status)) [until, why] = [booked, "cleaning"];
  if (await em.count(TicketSchema, { scope: { unitId: r.unit.id }, playbookStep: PEST_CONTROL_STEP, status: { $in: OPEN_TICKET_STATUSES } })) [until, why] = [booked, "pests"];
  return {
    until: clock(Math.max(until, booked)),
    why,
    cleanBy: cleanBy === null ? null : clock(Math.max(0, Math.min(cleanBy, LAST_MINUTE))),
  };
}

/** The earliest the guest may arrive on the arrival day, and the cleaning that rules an earlier time out. */
export async function earliestCheckIn(em: EntityManager, r: Reservation): Promise<{ from: string; cleaningAt: string | null }> {
  const plan = stayPlan();
  const before = await em.findOne(ReservationSchema, { unit: r.unit.id, departureDate: r.arrivalDate, id: { $ne: r.id }, lifecycleState: { $nin: NO_NIGHTS } });
  let from = minutes(plan.earliestCheckIn);
  let cleaningAt: string | null = null;
  if (before) {
    cleaningAt = (await cleaningJobOn(em, r.unit, r.arrivalDate))?.scheduledTime ?? before.checkOutTime;
    from = Math.max(from, minutes(cleaningAt) + plan.cleaningMinutes);
  }
  return { from: clock(Math.min(from, minutes(r.checkInTime))), cleaningAt };
}

async function lateCheckOut(em: EntityManager, r: Reservation): Promise<C.GuestExtraOffer> {
  const { until } = await latestCheckOut(em, r);
  const ok = minutes(until) - minutes(r.checkOutTime) >= stayPlan().minGainMinutes;
  return { at: ok ? until : null, cleaningAt: ok ? null : ((await cleaningJobOn(em, r.unit, r.departureDate))?.scheduledTime ?? null) };
}

async function earlyCheckIn(em: EntityManager, r: Reservation): Promise<C.GuestExtraOffer> {
  const { from, cleaningAt } = await earliestCheckIn(em, r);
  const ok = minutes(r.checkInTime) - minutes(from) >= stayPlan().minGainMinutes;
  return { at: ok ? from : null, cleaningAt: ok ? null : cleaningAt };
}

/** The booking for the guest's reservation page; early check-in and late check-out checked against the plan. */
export async function guestBooking(em: EntityManager, r: Reservation, now: Date): Promise<C.GuestBooking> {
  const over = isOff(r.lifecycleState);
  return {
    channel: r.channelName,
    arrivalDate: r.arrivalDate,
    departureDate: r.departureDate,
    checkInTime: r.checkInTime,
    checkOutTime: r.checkOutTime,
    nights: Math.max(1, Math.round((Date.parse(r.departureDate) - Date.parse(r.arrivalDate)) / DAY_MS)),
    total: { amount: r.totalPrice, currency: r.pricing.currency ?? "EUR" },
    extras: r.pricing.extras.map((e) => ({ name: e.name, amount: e.amount, currency: typeof e.currency === "string" ? e.currency : (r.pricing.currency ?? "EUR") })),
    earlyCheckIn: over || now.getTime() >= r.checkInAt.getTime() ? null : await earlyCheckIn(em, r),
    lateCheckOut: over || now.getTime() >= r.checkOutAt.getTime() ? null : await lateCheckOut(em, r),
  };
}
