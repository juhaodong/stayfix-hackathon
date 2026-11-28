import { z } from "zod";
import { Actor } from "./ticket.js";

/**
 * One kind of thing: somebody must say yes or no before something goes on. A repair that
 * costs more than the owner's limit waits for the owner; a refund above the manager's limit waits for
 * a lead. The job keeps its own status (on hold) and the paper its own (waiting for a lead); the
 * decision holds only the ask and its answer.
 */
export const DecisionKind = z.enum(["owner_cost", "refund"]);
export type DecisionKind = z.infer<typeof DecisionKind>;

/** open: waiting for the answer. decided: answered. withdrawn: the person who asked took it back. */
export const DecisionStatus = z.enum(["open", "decided", "withdrawn"]);
export type DecisionStatus = z.infer<typeof DecisionStatus>;

export const Decision = z.object({
  id: z.string(),
  kind: DecisionKind,
  caseId: z.string().nullable(),
  /** The job it holds (the owner's OK on a repair). */
  ticketId: z.string().nullable(),
  /** The paper it holds (a refund above the limit). */
  documentId: z.string().nullable(),
  /** Who answers: the owner, or any of the manager's leads. */
  decider: z.enum(["owner", "lead"]),
  /** The owner's id; null for "a lead". */
  deciderId: z.string().nullable(),
  /** The leads it waits for (a refund); empty for the owner. */
  waitingFor: z.array(z.object({ id: z.string(), name: z.string() })),
  askedBy: Actor,
  askedAt: z.iso.datetime(),
  /** The limit in force when it was asked (the owner's or the manager's terms may change later). */
  limitCents: z.number().int().nonnegative().nullable(),
  amountCents: z.number().int().nonnegative(),
  reason: z.string(),
  /** The facts the decider reads beside the reason (a refund: the stay, the problem, the nights). */
  facts: z.string().nullable(),
  /** Lateness is derived from it; nothing expires by itself. */
  dueAt: z.iso.datetime().nullable(),
  status: DecisionStatus,
  outcome: z.enum(["approved", "declined"]).nullable(),
  note: z.string().nullable(),
  decidedBy: Actor.nullable(),
  decidedAt: z.iso.datetime().nullable(),
  remindedAt: z.iso.datetime().nullable(),
});
export type Decision = z.infer<typeof Decision>;

/**
 * GET /decisions?scope=: a decision with what it is about, for a list: the case's key, the
 * job's or the paper's title, the apartment. An owner reads only their own, without guests' names.
 */
export const DecisionRow = Decision.extend({
  caseKey: z.string().nullable(),
  /** The job's title (the owner's OK on a repair) or the paper's (a refund). */
  about: z.string(),
  /** The apartment's code. */
  place: z.string().nullable(),
});
export type DecisionRow = z.infer<typeof DecisionRow>;

export const DecisionScope = z.enum(["mine", "all"]);
export type DecisionScope = z.infer<typeof DecisionScope>;

/**
 * POST /decisions/:id/decide: the owner on a repair, a lead on a refund. A lead approves the
 * amount as prepared (a different amount is a new paper); a lead's decline says why (`note`).
 */
export const DecideDecision = z.object({
  outcome: z.enum(["approve", "decline"]),
  note: z.string().trim().min(1).max(500).optional(),
});
export type DecideDecision = z.infer<typeof DecideDecision>;

/** What `decide` answers: the decided decision; for the owner what happens next, for a lead the paper as they read it now. */
export const DecidedDecision = z.object({
  decision: Decision,
  /** The owner portal's sentence on what happens next. */
  outcome: z.string().nullable().optional(),
  /** The refund's paper after the lead's answer, for the caller (`Document`). */
  document: z.unknown().optional(),
});
export type DecidedDecision = z.infer<typeof DecidedDecision>;

/** What a stay costs and gives back: the stay itself, extras, refunds. Seeded for the demo; a sent refund adds one. */
export const ReservationChargeKind = z.enum(["stay", "extra", "refund"]);
export type ReservationChargeKind = z.infer<typeof ReservationChargeKind>;

export const ReservationCharge = z.object({
  id: z.string(),
  reservationId: z.string(),
  kind: ReservationChargeKind,
  title: z.string(),
  /** Positive for what the guest pays, positive too for a refund (its kind says the direction). */
  amountCents: z.number().int().nonnegative(),
  /** pending: not paid yet (a refund: the job to pay is open). */
  status: z.enum(["pending", "paid", "cancelled"]),
  at: z.iso.datetime(),
});
export type ReservationCharge = z.infer<typeof ReservationCharge>;
