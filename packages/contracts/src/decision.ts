import { z } from "zod";
import { Actor } from "./ticket.js";

/**
 * Somebody must say yes or no before something goes on. A repair that costs more than the owner's
 * limit waits for the owner (the job stays on hold); a refund waits for a colleague who may give that
 * much: within the manager's limit the team, above it a lead.
 */
export const DecisionKind = z.enum(["owner_cost", "refund"]);
export type DecisionKind = z.infer<typeof DecisionKind>;

/** open: waiting for the answer. decided: answered. withdrawn: taken back before anyone answered. */
export const DecisionStatus = z.enum(["open", "decided", "withdrawn"]);
export type DecisionStatus = z.infer<typeof DecisionStatus>;

export const DecisionDecider = z.enum(["owner", "lead", "team"]);
export type DecisionDecider = z.infer<typeof DecisionDecider>;

export const Decision = z.object({
  id: z.string(),
  kind: DecisionKind,
  caseId: z.string().nullable(),
  /** The job it holds (the owner's OK on a repair). */
  ticketId: z.string().nullable(),
  /** The stay the money is for (a refund). */
  reservationId: z.string().nullable(),
  /** Short: "Refund for no hot water", "Boiler repair €640". */
  title: z.string(),
  /** Who answers: the owner; any of the manager's leads; the team (a refund within the manager's limit). */
  decider: DecisionDecider,
  /** The owner's id; null for "a lead". */
  deciderId: z.string().nullable(),
  /** The people it waits for (a refund); empty for the owner. */
  waitingFor: z.array(z.object({ id: z.string(), name: z.string() })),
  askedBy: Actor,
  askedAt: z.iso.datetime(),
  /** The limit in force when it was asked (the owner's or the manager's terms may change later). */
  limitCents: z.number().int().nonnegative().nullable(),
  amountCents: z.number().int().nonnegative(),
  currency: z.literal("EUR"),
  /** A refund: what the stay had already, given or waiting, when it was asked. */
  alreadyCents: z.number().int().nonnegative().nullable(),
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
  /** A refund, for the person reading it: whether they may decide it now, whether they lead, their limit and what the stay has besides. */
  decide: z.object({ you: z.boolean(), lead: z.boolean(), limitCents: z.number().int().nonnegative().nullable(), alreadyCents: z.number().int().nonnegative() }).optional(),
});
export type Decision = z.infer<typeof Decision>;

/**
 * GET /decisions?scope=: a decision with what it is about, for a list: the case's key, the
 * job's or the refund's title, the apartment. An owner reads only their own, without guests' names.
 */
export const DecisionRow = Decision.extend({
  caseKey: z.string().nullable(),
  /** The job's title (the owner's OK on a repair) or the decision's own (a refund). */
  about: z.string(),
  /** The apartment's code. */
  place: z.string().nullable(),
});
export type DecisionRow = z.infer<typeof DecisionRow>;

export const DecisionScope = z.enum(["mine", "all"]);
export type DecisionScope = z.infer<typeof DecisionScope>;

/**
 * POST /decisions/:id/decide: the owner on a repair, a colleague on a refund. A refund is approved
 * for the amount asked, or for `amountCents` within the decider's limit; declining one says why (`note`).
 */
export const DecideDecision = z.object({
  outcome: z.enum(["approve", "decline"]),
  note: z.string().trim().min(1).max(500).optional(),
  amountCents: z.number().int().min(100).max(100_000).optional(),
});
export type DecideDecision = z.infer<typeof DecideDecision>;

/** What `decide` answers: the decided decision; for the owner what happens next. */
export const DecidedDecision = z.object({
  decision: Decision,
  /** The owner portal's sentence on what happens next. */
  outcome: z.string().nullable().optional(),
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

/** POST /cases/:id/refunds: a colleague or an agent proposes a refund for the case's stay; a person who may give that much decides. */
export const ProposeRefund = z.object({
  amountCents: z.number().int().min(100).max(100_000),
  /** One sentence the decider reads. */
  reason: z.string().trim().min(1).max(500),
});
export type ProposeRefund = z.infer<typeof ProposeRefund>;

/**
 * How a refund is paid: the manager's terms, policy text the system does not check. One source for the
 * guest's message, the console's card and the job that pays it (due after that many working days).
 */
export const REFUND_TERMS = {
  paidTo: (who: string) => (who === "you" ? "The card you booked with" : `the card ${who} booked with`),
  workingDays: 5,
} as const;
