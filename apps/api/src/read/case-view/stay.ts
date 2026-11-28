/** The Stay tab (`CaseStay`): this guest's booking only, from the reservation and its charges. Team only. */
import type * as C from "@stayfix/contracts";

type Reservation = { code: string; channel: C.BookingChannel; checkIn: Date; checkOut: Date; guests: number; guest: { name: string; email: string; phone?: string; language: string } };
type Charge = { kind: C.ReservationChargeKind; title: string; amountCents: number; status: "pending" | "paid" | "cancelled"; decisionId: string | null; at: Date };
type Refund = Pick<C.Decision, "id" | "title" | "status" | "outcome" | "amountCents" | "decidedBy" | "askedBy">;
type OtherCase = { id: string; key: string; title: string; closed: boolean; line: string };

const DAY = 86_400_000;
const eur = (cents: number) => Math.round(cents) / 100;
const refundMark = (d: Refund): C.StatusMark =>
  d.status === "open" ? { word: "Waits for an OK", tone: "attention" } : d.status === "withdrawn" ? { word: "Taken back", tone: "done" } : d.outcome === "approved" ? { word: "Approved", tone: "done" } : { word: "Declined", tone: "done" };
const nameOf = (a: C.Actor | null) => (a && "name" in a && a.name ? a.name.split(" ")[0]! : a?.type === "agent" ? "Fixie" : "A colleague");
const refundLine = (d: Refund) => (d.status === "open" ? `Asked by ${nameOf(d.askedBy)}.` : d.status === "withdrawn" ? "Not needed any more." : `${d.outcome === "approved" ? "Approved" : "Declined"} by ${nameOf(d.decidedBy)}.`);

/** `GET /cases/:id/stay`. `arrivedAt`: when the guest got in (their first message after check-in, or null). */
export function caseStayOf(r: Reservation, charges: Charge[], refunds: Refund[], others: OtherCase[], arrivedAt: Date | null, now: Date): C.CaseStay {
  const live = charges.filter((c) => c.status !== "cancelled");
  const stay = live.filter((c) => c.kind === "stay");
  const total = stay.reduce((s, c) => s + c.amountCents, 0);
  const paid = stay.filter((c) => c.status === "paid");
  const paidCents = paid.reduce((s, c) => s + c.amountCents, 0);
  const nights = Math.max(1, Math.round((r.checkOut.getTime() - r.checkIn.getTime()) / DAY));
  const nightNow = now >= r.checkIn && now < r.checkOut ? Math.min(nights, Math.floor((now.getTime() - r.checkIn.getTime()) / DAY) + 1) : null;
  return {
    booking: { code: r.code, channel: r.channel },
    checkIn: r.checkIn.toISOString(),
    checkOut: r.checkOut.toISOString(),
    arrivedAt: arrivedAt?.toISOString() ?? null,
    nights,
    nightNow,
    guests: r.guests,
    language: r.guest.language ?? null,
    contact: { email: r.guest.email || null, phone: r.guest.phone ?? null },
    payment: stay.length
      ? { totalEur: eur(total), paidEur: eur(paidCents), openEur: eur(total - paidCents), paidAt: paid.at(-1)?.at.toISOString() ?? null, paidBy: paid.length ? r.channel : null, includes: stay.length === 1 ? stay[0]!.title : null }
      : null,
    extras: live
      .filter((c) => c.kind === "extra")
      .map((c) => ({ title: c.title, amountEur: eur(c.amountCents), status: c.status === "paid" ? "Paid" : "Agreed", askedAt: c.at.toISOString(), charge: "on_check_out" as const, chargedAt: c.status === "paid" ? c.at.toISOString() : null })),
    refunds: refunds.map((d) => ({ decisionId: d.id, title: d.title, amountEur: eur(d.amountCents), status: refundMark(d), line: refundLine(d) })),
    otherCases: others.map((o) => ({ caseId: o.id, key: o.key, title: o.title, status: o.closed ? { word: "Closed", tone: "done" } : { word: "Open", tone: "open" }, line: o.line })),
  };
}
