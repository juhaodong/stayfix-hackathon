import type { EntityManager } from "@mikro-orm/postgresql";
import { DocumentSchema } from "../documents/document.entity.js";
import { EventSchema } from "../entities/index.js";

/**
 * The guest's money request, as marks in time: an ask (`case.refund_requested`) and a
 * decision (`case.refund_settled`: no refund, or not a request; a refund sent). The request is open
 * from the first ask after the last decision; an ask after a decision is a new request. `refundAskOpenSince`
 * is pure; `moneyUndecided` reads the case's marks and papers.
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
 * of it waits for a lead. One rule for both ways a request comes in: the console's
 * assisted mode and the concierge's own.
 */
export async function moneyUndecided(em: EntityManager, caseId: string): Promise<boolean> {
  const docs = await em.find(DocumentSchema, { case: caseId, kind: "compensation" }, { fields: ["status", "sentAt"] });
  if (docs.some((d) => d.status === "waiting_lead")) return true;
  const events = await em.find(EventSchema, { caseId, type: { $in: ["case.refund_requested", "case.refund_settled"] } }, { fields: ["type", "at"] });
  return !!refundAskOpenSince([
    ...events.map((e) => ({ kind: e.type === "case.refund_requested" ? ("ask" as const) : ("decided" as const), at: e.at })),
    ...docs.flatMap((d) => (d.status === "sent" && d.sentAt ? [{ kind: "decided" as const, at: d.sentAt }] : [])),
  ]);
}
