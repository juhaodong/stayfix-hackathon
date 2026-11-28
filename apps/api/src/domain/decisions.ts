import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { DecisionSchema, type Decision } from "../entities/index.js";
import { newId } from "./ids.js";

/**
 * One kind of thing: somebody must say yes or no before something goes on. The owner on a
 * repair above their limit (`owner_cost`, held by the job), a lead on a refund above the manager's
 * limit (`refund`, held by the paper). These helpers write the row; the service that owns the job
 * or the paper emits the event in the same unit of work. Lateness is read from `dueAt`: nothing
 * expires by itself.
 */

/** A refund waits this long for a lead before it shows as late. */
export const REFUND_DECISION_MINUTES = 24 * 60;

export function askDecision(
  em: EntityManager,
  input: {
    kind: C.DecisionKind;
    caseId: string | null;
    ticketId?: string | null;
    documentId?: string | null;
    reservationId?: string | null;
    decider: "owner" | "lead";
    deciderId?: string | null;
    waitingFor?: { id: string; name: string }[];
    askedBy: C.Actor;
    askedAt: Date;
    limitCents: number | null;
    amountCents: number;
    reason: string;
    facts?: string | null;
    dueAt?: Date | null;
  },
): Decision {
  return em.create(DecisionSchema, {
    id: newId("dec"),
    kind: input.kind,
    case: input.caseId,
    ticketId: input.ticketId ?? null,
    documentId: input.documentId ?? null,
    reservationId: input.reservationId ?? null,
    decider: input.decider,
    deciderId: input.deciderId ?? null,
    waitingFor: input.waitingFor ?? [],
    askedBy: input.askedBy,
    askedAt: input.askedAt,
    limitCents: input.limitCents,
    amountCents: input.amountCents,
    reason: input.reason,
    facts: input.facts ?? null,
    dueAt: input.dueAt ?? null,
    status: "open",
    outcome: null,
    note: null,
    decidedBy: null,
    decidedAt: null,
    remindedAt: null,
  });
}

/** The answer, on the row. Throws nothing: the caller checked that it was open and who may answer. */
export function answerDecision(d: Decision, approved: boolean, note: string | null, actor: C.Actor, now: Date): void {
  Object.assign(d, { status: "decided", outcome: approved ? "approved" : "declined", note, decidedBy: actor, decidedAt: now, waitingFor: [] });
}

/** The person who asked took it back (a refund not needed any more). */
export function withdrawDecision(d: Decision): void {
  Object.assign(d, { status: "withdrawn", waitingFor: [] });
}

/**
 * The owner's decision on a job's cost, in the shape the api has always shown (`Ticket.ownerApproval`):
 * read from the job's latest ask to the owner. Null when the owner was never asked.
 */
export function approvalOf(t: { ownerDecision?: Decision | null } | null | undefined): C.OwnerApproval | null {
  const d = t?.ownerDecision;
  if (!d || d.kind !== "owner_cost" || !d.deciderId) return null;
  return {
    decisionId: d.id,
    ownerId: d.deciderId,
    status: d.status === "open" ? "pending" : d.outcome === "approved" ? "approved" : "declined",
    amountEur: Math.round(d.amountCents / 100),
    reason: d.reason,
    requestedAt: d.askedAt.toISOString(),
    decidedAt: d.decidedAt?.toISOString() ?? null,
    note: d.note ?? null,
    ...(d.limitCents !== null && d.limitCents !== undefined ? { limitEur: Math.round(d.limitCents / 100) } : {}),
  };
}

export function toDecisionDto(d: Decision): C.Decision {
  return {
    id: d.id,
    kind: d.kind,
    caseId: d.case?.id ?? null,
    ticketId: d.ticketId ?? null,
    documentId: d.documentId ?? null,
    decider: d.decider,
    deciderId: d.deciderId ?? null,
    waitingFor: d.waitingFor ?? [],
    askedBy: d.askedBy,
    askedAt: d.askedAt.toISOString(),
    limitCents: d.limitCents ?? null,
    amountCents: d.amountCents,
    reason: d.reason,
    facts: d.facts ?? null,
    dueAt: d.dueAt?.toISOString() ?? null,
    status: d.status,
    outcome: d.outcome ?? null,
    note: d.note ?? null,
    decidedBy: d.decidedBy ?? null,
    decidedAt: d.decidedAt?.toISOString() ?? null,
    remindedAt: d.remindedAt?.toISOString() ?? null,
  };
}
