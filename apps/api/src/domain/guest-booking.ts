import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { ReservationSchema, TicketSchema, type Reservation, type Ticket } from "../entities/index.js";
import { NO_NIGHTS, isOff } from "./stays.js";

/** The latest a late check-out goes, and the earliest an early check-in starts, in an empty flat. */
const LATEST_CHECK_OUT = "14:00";
const EARLIEST_CHECK_IN = "12:00";
/** How long a departure cleaning takes. */
const CLEANING_MIN = 150;
/** An extra hour at least, or it is not worth offering. */
const MIN_GAIN_MIN = 60;

export const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const DAY_MS = 86_400_000;

type Unit = Reservation["unit"];

/** The apartment's first planned cleaning that day, not cancelled. */
export async function cleaningJobOn(em: EntityManager, unit: Unit, date: string): Promise<Ticket | null> {
  return em.findOne(
    TicketSchema,
    { scope: { unitId: unit.id }, department: "housekeeping", scheduledDate: date, scheduledTime: { $ne: null }, status: { $ne: "cancelled" } },
    { orderBy: { scheduledTime: "asc" } },
  );
}

/** The latest the guest may stay on the departure day, and the cleaning that rules a later time out. */
export async function latestCheckOut(em: EntityManager, r: Reservation): Promise<{ until: string; cleaningAt: string | null }> {
  const next = await em.findOne(ReservationSchema, { unit: r.unit.id, arrivalDate: r.departureDate, id: { $ne: r.id }, lifecycleState: { $nin: NO_NIGHTS } });
  const cleaning = (await cleaningJobOn(em, r.unit, r.departureDate))?.scheduledTime ?? null;
  let until = minutes(LATEST_CHECK_OUT);
  if (next) {
    until = Math.min(until, minutes(next.checkInTime) - CLEANING_MIN);
    if (cleaning) until = Math.min(until, minutes(cleaning));
  }
  return { until: clock(Math.max(until, minutes(r.checkOutTime))), cleaningAt: cleaning ?? (next ? clock(minutes(next.checkInTime) - CLEANING_MIN) : null) };
}

/** The earliest the guest may arrive on the arrival day, and the cleaning that rules an earlier time out. */
export async function earliestCheckIn(em: EntityManager, r: Reservation): Promise<{ from: string; cleaningAt: string | null }> {
  const before = await em.findOne(ReservationSchema, { unit: r.unit.id, departureDate: r.arrivalDate, id: { $ne: r.id }, lifecycleState: { $nin: NO_NIGHTS } });
  let from = minutes(EARLIEST_CHECK_IN);
  let cleaningAt: string | null = null;
  if (before) {
    cleaningAt = (await cleaningJobOn(em, r.unit, r.arrivalDate))?.scheduledTime ?? before.checkOutTime;
    from = Math.max(from, minutes(cleaningAt) + CLEANING_MIN);
  }
  return { from: clock(Math.min(from, minutes(r.checkInTime))), cleaningAt };
}

async function lateCheckOut(em: EntityManager, r: Reservation): Promise<C.GuestExtraOffer> {
  const { until, cleaningAt } = await latestCheckOut(em, r);
  const ok = minutes(until) - minutes(r.checkOutTime) >= MIN_GAIN_MIN;
  return { at: ok ? until : null, cleaningAt: ok ? null : cleaningAt };
}

async function earlyCheckIn(em: EntityManager, r: Reservation): Promise<C.GuestExtraOffer> {
  const { from, cleaningAt } = await earliestCheckIn(em, r);
  const ok = minutes(r.checkInTime) - minutes(from) >= MIN_GAIN_MIN;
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
