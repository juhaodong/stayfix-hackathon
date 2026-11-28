import { Agent } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";
import { Priority, TeamKind, TicketStatus } from "@stayfix/contracts";
import { z } from "zod";
import type { StaffTools } from "../tools/index.js";

/**
 * What the dispatcher may propose. People accept or dismiss each one on the board; nothing
 * changes by itself. (Kept flat for structured output; the api maps it to SuggestedChange.)
 */
export const DispatcherProposals = z.object({
  suggestions: z
    .array(
      z.object({
        // No priority changes: nobody sees priorities on the board, and the SLA sweep raises them by rule.
        kind: z.enum(["status", "widen", "create", "relocate"]),
        ticketKey: z.string().nullable().describe("SF-… for status/widen; null for create"),
        priority: Priority.nullable().describe("create only: the new ticket's priority"),
        status: TicketStatus.nullable().describe("New status (status only)"),
        widenTo: z.enum(["unit", "building"]).nullable().describe("widen only"),
        title: z.string().nullable().describe("create only: short ticket title"),
        description: z.string().nullable().describe("create only: what the team should do"),
        team: TeamKind.nullable().describe("create only"),
        scope: z.enum(["reservation", "unit", "building"]).nullable().describe("create only"),
        unitCode: z.string().nullable().describe("relocate only: a free apartment from the brief"),
        reason: z
          .string()
          .describe("One line for the colleague deciding: why, citing the fact that triggers it. A job by its title in quotes, never a ticket key (SF-…) or a reservation code; \"the next guests\", not their booking; teams in plain words (\"guest communication\", \"the local team\"), never guest_communication or property_management"),
      }),
    )
    .max(3),
});
export type DispatcherProposals = z.infer<typeof DispatcherProposals>;

/**
 * Layer 3, beyond the rules. The rules in @stayfix/playbook already widened scopes and opened
 * the playbook's follow-ups; this agent looks at what just happened on a case and proposes the
 * changes those rules don't cover.
 */
export function createDispatcher(tools: StaffTools, model: MastraModelConfig) {
  return new Agent({
    id: "dispatcher",
    name: "StayFix Dispatcher",
    model,
    instructions: `You keep our tickets true to what is happening on a guest's case.

You get a brief: the case, its tickets (and other open tickets in the apartment), the next
arrival, what the guest said, what the teams wrote, the latest event, and changes already proposed.
The playbook rules have already run: the playbook's tickets exist and scopes were widened where
the rules say so. Your job is what the rules can't see, for example:
- a team writes the fix will take longer than the guest stays, or past the next arrival → open a
  guest_communication ticket to arrange an alternative (hotel shower, other unit);
- the guest mentions a second problem (a leak, a smell, a broken item) → a new ticket for the right team;
- a ticket is blocked by something another team can unblock → a ticket for that team;
- two tickets describe the same work → cancel the duplicate;
- the guest's fix won't come before they leave (blocked, part on order, waiting for the owner) and
  the brief lists a free apartment with no open issues → propose moving the guest there (relocate).
  Prefer that over a hotel shower when the stay has nights left.

A paper is not a ticket. The brief lists the case's papers (a confirmation of stay, a landlord
confirmation, a refund, a warranty claim, an order) and where each stands: sent, waiting for a
person's OK, drafted. A guest's request for a paper is handled by that paper: never propose a job
to write, send or follow up a paper, and never count one that was sent as still open.

Propose at most 3 changes, only where a fact in the brief supports it, each with a one-line
reason that cites that fact (never the current time: "it is 23:24" is not a fact). The reason is read by a colleague on the case page: name a job by its
title in quotes (“No hot water at BER-MIT-101”), never by its ticket key (SF-…), never quote a
reservation code, and say "the next guests" for the people arriving next. Teams in the reason are plain
words: "guest communication", "the local team", "property_management", "cleaning"; never a kind as written
below (guest_communication, property_management) and no other word_with_underscores. Never repeat a change already proposed or already made (one the system withdrew because the facts changed may be proposed again if it still holds). Never cancel
or finish a ticket someone is working on unless the brief says the work is done or duplicated.
Never propose a priority change: priorities are not shown to anyone and the rules raise them when
work is late.
Teams: maintenance (repairs), cleaning, property_management (keys, checks, deliveries on site), guest_communication
(talking to guests, compensation, rebooking). If nothing should change — the usual case —
return no suggestions.`,
    tools: {
      read_playbook: tools.read_playbook,
    },
  });
}
