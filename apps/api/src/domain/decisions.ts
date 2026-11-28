import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { DecisionSchema, type Decision } from "../entities/index.js";
import { newId } from "./ids.js";

/**
 * Somebody must say yes or no before something goes on: the owner on a repair above their limit
 * (`owner_cost`, held by the job), a colleague on a refund (`refund`, RefundsService). These helpers
 * write the row; the service emits the event in the same unit of work. Lateness is read from `dueAt`:
 * nothing expires by itself.
 */

/** A refund waits this long before it shows as late. */
export const REFUND_DECISION_MINUTES = 24 * 60;

export function askDecision(
  em: EntityManager,
  input: {
    kind: C.DecisionKind;
    caseId: string | null;
    ticketId?: string | null;
    reservationId?: string | null;
    title: string;
    decider: C.DecisionDecider;
    deciderId?: string | null;
    waitingFor?: { id: string; name: string }[];
    askedBy: C.Actor;
    askedAt: Date;
    limitCents: number | null;
    amountCents: number;
    alreadyCents?: number | null;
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
    reservationId: input.reservationId ?? null,
    title: input.title,
    decider: input.decider,
    deciderId: input.deciderId ?? null,
    waitingFor: input.waitingFor ?? [],
    askedBy: input.askedBy,
    askedAt: input.askedAt,
    limitCents: input.limitCents,
    amountCents: input.amountCents,
    currency: "EUR",
    alreadyCents: input.alreadyCents ?? null,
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

/** Taken back before anyone answered (a refund not needed any more). */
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
    reservationId: d.reservationId ?? null,
    title: d.title,
    decider: d.decider,
    deciderId: d.deciderId ?? null,
    waitingFor: d.waitingFor ?? [],
    askedBy: d.askedBy,
    askedAt: d.askedAt.toISOString(),
    limitCents: d.limitCents ?? null,
    amountCents: d.amountCents,
    currency: "EUR",
    alreadyCents: d.alreadyCents ?? null,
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
