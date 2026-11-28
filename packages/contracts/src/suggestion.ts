import { z } from "zod";
import { TeamKind } from "./team.js";
import { Actor, Priority, TicketStatus } from "./ticket.js";

/**
 * Layer 3, beyond the rules: the dispatcher agent proposes ticket changes, a person accepts or
 * dismisses them. Nothing the agent proposes changes a ticket by itself.
 */
export const SuggestedChange = z.discriminatedUnion("kind", [
  /**
   * Retired: nobody sees priorities on the board and the SLA sweep raises them by rule. Kept
   * so rows written earlier still read; nothing proposes it now, and a pending one is withdrawn.
   */
  z.object({ kind: z.literal("priority"), ticketKey: z.string(), to: Priority }),
  z.object({ kind: z.literal("status"), ticketKey: z.string(), to: TicketStatus }),
  z.object({ kind: z.literal("widen"), ticketKey: z.string(), to: z.enum(["unit", "building"]) }),
  /** Move the case's guest to this free apartment. */
  z.object({ kind: z.literal("relocate"), unitCode: z.string() }),
  z.object({
    kind: z.literal("create"),
    title: z.string().min(1),
    description: z.string().default(""),
    team: TeamKind,
    priority: Priority,
    scope: z.enum(["reservation", "unit", "building"]),
  }),
]);
export type SuggestedChange = z.infer<typeof SuggestedChange>;

export const SuggestionStatus = z.enum(["pending", "accepted", "dismissed", "stale"]);
export type SuggestionStatus = z.infer<typeof SuggestionStatus>;

export const TicketSuggestion = z.object({
  id: z.string(),
  caseId: z.string(),
  /** The ticket it changes; null for a new ticket. */
  ticketId: z.string().nullable(),
  change: SuggestedChange,
  /** One line, why — shown to the person deciding. */
  reason: z.string(),
  status: SuggestionStatus,
  createdBy: Actor,
  createdAt: z.iso.datetime(),
  resolvedBy: Actor.nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  /** The ticket the accepted change created or changed. */
  resultTicketId: z.string().nullable(),
});
export type TicketSuggestion = z.infer<typeof TicketSuggestion>;

/** A suggestion with what the board needs to show it. */
export const SuggestionView = TicketSuggestion.extend({
  caseSummary: z.string(),
  unitCode: z.string(),
  /** Who manages the apartment, so a partner sees only their own. */
  managerId: z.string().default("7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f"),
  ticketKey: z.string().nullable(),
  ticketTitle: z.string().nullable(),
});
export type SuggestionView = z.infer<typeof SuggestionView>;

export const ResolveSuggestion = z.object({ decision: z.enum(["accept", "dismiss"]) });
export type ResolveSuggestion = z.infer<typeof ResolveSuggestion>;
