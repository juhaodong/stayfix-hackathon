import { z } from "zod";

/**
 * A case is one guest problem. It comes from a conversation and can spawn several tickets.
 * `playbookId`: the playbook it follows (see @stayfix/playbook).
 */
export const CaseKind = z.enum(["problem"]);
export type CaseKind = z.infer<typeof CaseKind>;

export const CaseStatus = z.enum([
  "triage", // agent is still figuring out what it is
  "self_serve", // guest is following playbook steps with the agent
  "escalated", // a person or a team has to act
  "in_progress", // tickets are being worked on
  "resolved",
  "closed",
]);
export type CaseStatus = z.infer<typeof CaseStatus>;

/** Allowed case status moves; the api enforces it. */
export const CASE_TRANSITIONS: Record<CaseStatus, readonly CaseStatus[]> = {
  triage: ["self_serve", "escalated", "in_progress", "resolved", "closed"],
  self_serve: ["triage", "escalated", "in_progress", "resolved", "closed"],
  escalated: ["in_progress", "resolved", "closed"],
  in_progress: ["escalated", "resolved", "closed"],
  resolved: ["escalated", "in_progress", "closed"],
  closed: ["escalated", "in_progress", "resolved"],
};

export const Severity = z.enum(["low", "medium", "high", "critical"]);
export type Severity = z.infer<typeof Severity>;

export const Case = z.object({
  id: z.string(),
  /** The case's short number: "C-142". Absent from older servers. */
  key: z.string().optional(),
  conversationId: z.string(),
  /** Null for a case a team found (no guest): see CaseCard.origin. */
  reservationId: z.string().nullable(),
  unitId: z.string(),
  kind: CaseKind,
  playbookId: z.string().nullable(),
  severity: Severity,
  status: CaseStatus,
  summary: z.string(),
  /** The one line the guest sees about this case. Kept short on purpose. */
  guestStatus: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Case = z.infer<typeof Case>;
