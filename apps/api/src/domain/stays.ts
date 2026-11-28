/**
 * Who is staying is a matter of time: a reservation that is upcoming or in house (not
 * cancelled, not checked out) with its check-in passed and its check-out to come. Nothing moves a
 * reservation from "upcoming" to "in_house" at check-in, so the status alone never says it. Pure.
 */
export function staysNow(r: { status: string; checkIn: Date; checkOut: Date }, now: Date): boolean {
  return (r.status === "upcoming" || r.status === "in_house") && r.checkIn.getTime() <= now.getTime() && now.getTime() < r.checkOut.getTime();
}

/** A reservation still to arrive: upcoming or in house, its check-in to come. */
export function arrivesLater(r: { status: string; checkIn: Date }, now: Date): boolean {
  return (r.status === "upcoming" || r.status === "in_house") && r.checkIn.getTime() > now.getTime();
}

/**
 * The case's guest as the board's facts carry them: staying now by the same rule. A guest without a
 * status or a check-in (older facts) counts as in house from the start.
 */
export function guestStaysNow(g: { status?: string; checkIn?: Date; checkOut: Date }, now: Date): boolean {
  return staysNow({ status: g.status ?? "in_house", checkIn: g.checkIn ?? new Date(0), checkOut: g.checkOut }, now);
}

/**
 * The door code's window, also the one Fixie sends plan cards in: a stay that is on or
 * to come, from its check-in day (local, the apartment's time zone) until its check-out. Pure.
 */
export function doorCodeWindowOpen(r: { status: string; checkIn: Date; checkOut: Date }, now: Date, timeZone: string): boolean {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d); // YYYY-MM-DD
  return (r.status === "upcoming" || r.status === "in_house") && day(now) >= day(r.checkIn) && now.getTime() < r.checkOut.getTime();
}
