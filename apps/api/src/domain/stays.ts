import type { ChannelName, LifecycleState } from "@stayfix/contracts";

/** A reservation that is not off: cancelled, expired, a no-show, or already over. */
export const OFF_STATES: LifecycleState[] = ["cancelled", "expired", "no_show", "post_checkout", "completed"];
export const isOff = (state: string): boolean => (OFF_STATES as string[]).includes(state);
/** Off for the calendar: a cancelled, expired or no-show booking holds no nights (a completed one did). */
export const NO_NIGHTS: LifecycleState[] = ["cancelled", "expired", "no_show"];

type Stay = { lifecycleState: string; checkInAt: Date; checkOutAt: Date };

/**
 * Who is staying is a matter of time: a reservation that is not off, with its check-in passed and its
 * check-out to come. Nothing moves `lifecycleState` to `during_stay` at check-in, so the state alone never says it. Pure.
 */
export function staysNow(r: Stay, now: Date): boolean {
  return !isOff(r.lifecycleState) && r.checkInAt.getTime() <= now.getTime() && now.getTime() < r.checkOutAt.getTime();
}

/** A reservation still to arrive: not off, its check-in to come. */
export function arrivesLater(r: Pick<Stay, "lifecycleState" | "checkInAt">, now: Date): boolean {
  return !isOff(r.lifecycleState) && r.checkInAt.getTime() > now.getTime();
}

/**
 * The case's guest as the board's facts carry them: staying now by the same rule. A guest without a
 * state or a check-in (older facts) counts as staying from the start.
 */
export function guestStaysNow(g: { status?: string; checkIn?: Date; checkOut: Date }, now: Date): boolean {
  return staysNow({ lifecycleState: g.status ?? "during_stay", checkInAt: g.checkIn ?? new Date(0), checkOutAt: g.checkOut }, now);
}

/**
 * The door code's window, also the one Fixie sends plan cards in: a stay that is on or to come, from its
 * check-in day (local, the apartment's time zone) until its check-out. Pure.
 */
export function doorCodeWindowOpen(r: Stay, now: Date, timeZone: string): boolean {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
  return !isOff(r.lifecycleState) && day(now) >= day(r.checkInAt) && now.getTime() < r.checkOutAt.getTime();
}

/** The instant of a local date and time (`2026-11-28`, `15:00`) in a time zone. */
export function localInstant(date: string, time: string, timeZone: string): Date {
  const guess = new Date(`${date}T${time.length === 5 ? `${time}:00` : time}Z`);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(guess).map((p) => [p.type, p.value]),
  );
  const asLocal = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return new Date(guess.getTime() - (asLocal - guess.getTime()));
}

type Guestish = { guest: { fullName: string; firstName: string; preferredLanguage: string; email: string | null; phone: string | null; composition: { numberOfGuests: number }; trip?: { purposeOfTravel?: string | null } | null } };

export const guestNameOf = (r: Guestish): string => r.guest.fullName;
export const guestLanguageOf = (r: Guestish): string => r.guest.preferredLanguage || "en";
export const partyOf = (r: Guestish): number => r.guest.composition.numberOfGuests;
export const purposeOf = (r: Guestish): "leisure" | "business" => (r.guest.trip?.purposeOfTravel === "business" ? "business" : "leisure");

type ReservationRow = Guestish & {
  id: string;
  externalId: string;
  channelName: ChannelName;
  lifecycleState: LifecycleState;
  checkInAt: Date;
  checkOutAt: Date;
  unit: { id: string };
};

/** A reservation as the read side's sentences take it: its number, channel, times, party and guest. */
export function stayOf(r: ReservationRow) {
  return {
    id: r.id,
    code: r.externalId,
    channel: r.channelName,
    status: r.lifecycleState,
    checkIn: r.checkInAt,
    checkOut: r.checkOutAt,
    guests: partyOf(r),
    purpose: purposeOf(r),
    unit: r.unit,
    guest: { name: r.guest.fullName, first: r.guest.firstName, email: r.guest.email ?? "", phone: r.guest.phone ?? undefined, language: guestLanguageOf(r) },
  };
}
export type StayOf = ReturnType<typeof stayOf>;
