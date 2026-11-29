import type { EntityManager } from "@mikro-orm/postgresql";
import { CaseSchema, DecisionSchema, EventSchema } from "../entities/index.js";

/**
 * The guest's money request, as marks in time: an ask (`case.refund_requested`) and a
 * decision (`case.refund_settled`: no refund, or not a request; a refund decided). The request is open
 * from the first ask after the last decision; an ask after a decision is a new request. `refundAskOpenSince`
 * is pure; `moneyUndecided` reads the case's marks and refund decisions.
 */
export type RefundMark = { kind: "ask" | "decided"; at: Date; outcome?: "no_refund" | "not_a_request"; by?: string };

export function refundAskOpenSince(marks: readonly RefundMark[]): Date | null {
  let open: Date | null = null;
  // A decision and an ask in the same instant: the decision answered what came before it.
  for (const m of [...marks].sort((a, b) => a.at.getTime() - b.at.getTime() || (a.kind === "decided" ? -1 : 1))) {
    if (m.kind === "ask") open ??= m.at;
    else open = null;
  }
  return open;
}

/**
 * Whether a case's money request is still undecided: asked after the last decision, or a refund
 * of it waits for someone. One rule for both ways a request comes in: the console's assisted mode
 * and the concierge's own.
 */
export async function moneyUndecided(em: EntityManager, caseId: string): Promise<boolean> {
  return (await refundUndecidedSince(em, caseId)) !== null;
}

/** Since when the case's money request is undecided (an open refund: since it was asked); null when it is decided. */
export async function refundUndecidedSince(em: EntityManager, caseId: string): Promise<Date | null> {
  const refunds = await em.find(DecisionSchema, { case: caseId, kind: "refund" }, { fields: ["status", "askedAt", "decidedAt"] });
  const open = refunds.find((d) => d.status === "open");
  if (open) return open.askedAt;
  const events = await em.find(EventSchema, { caseId, type: { $in: ["case.refund_requested", "case.refund_settled"] } }, { fields: ["type", "at"] });
  return refundAskOpenSince([
    ...events.map((e) => ({ kind: e.type === "case.refund_requested" ? ("ask" as const) : ("decided" as const), at: e.at })),
    ...refunds.flatMap((d) => (d.status === "decided" && d.decidedAt ? [{ kind: "decided" as const, at: d.decidedAt }] : [])),
  ]);
}

/** Why a case cannot be closed yet: its guest's refund is not decided. Null when it can. */
export async function refundUndecidedWhy(em: EntityManager, caseId: string): Promise<string | null> {
  const c = await em.findOne(CaseSchema, caseId, { populate: ["reservation"] });
  if (!c?.reservation) return null;
  return (await refundUndecidedSince(em, caseId)) ? `${c.reservation.guest.fullName.split(" ")[0]}'s refund is not decided yet.` : null;
}
