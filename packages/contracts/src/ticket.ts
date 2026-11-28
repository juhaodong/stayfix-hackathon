import { z } from "zod";
import { TeamKind } from "./team.js";
import { Hold } from "./job-phase.js";
import { PlanDepartment } from "./world.js";

/** What a ticket is about. Scope can widen while the ticket is open (reservation → unit → building). */
export const TicketScope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("reservation"), reservationId: z.string(), unitId: z.string() }),
  z.object({ kind: z.literal("unit"), unitId: z.string() }),
  z.object({ kind: z.literal("building"), buildingId: z.string(), unitIds: z.array(z.string()) }),
]);
export type TicketScope = z.infer<typeof TicketScope>;

export const TicketStatus = z.enum([
  "todo",
  "acknowledged", // a team member accepted it
  "in_progress",
  "blocked",
  "done",
  "cancelled",
]);
export type TicketStatus = z.infer<typeof TicketStatus>;

/** Allowed status moves. The board uses it for drag targets; the api enforces it. */
export const TICKET_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  todo: ["acknowledged", "in_progress", "blocked", "done", "cancelled"],
  acknowledged: ["todo", "in_progress", "blocked", "done", "cancelled"],
  in_progress: ["acknowledged", "blocked", "done", "cancelled"], // acknowledged: the visit ended, the job goes on
  blocked: ["todo", "acknowledged", "in_progress", "done", "cancelled"], // done: the part arrived and it's fixed
  done: ["todo"],
  cancelled: ["todo"],
};

export const OPEN_TICKET_STATUSES: readonly TicketStatus[] = ["todo", "acknowledged", "in_progress", "blocked"];

export const Priority = z.enum(["p1", "p2", "p3", "p4"]);

/**
 * Why Fixie pulled a person into a guest's chat: the guest asked for a person; the guest asks
 * about money (a refund, compensation, a discount); the guest needs an answer Fixie cannot give (no
 * time yet, a decision, a policy); it is urgent and nobody has taken the job. Carried by the
 * "asked for a person" ticket (playbookStep guest_asked_for_person).
 */
export const HandoverKind = z.enum(["asked_for_person", "money", "needs_answer", "urgent"]);
export type HandoverKind = z.infer<typeof HandoverKind>;
export type Priority = z.infer<typeof Priority>;

export const Actor = z.discriminatedUnion("type", [
  z.object({ type: z.literal("agent"), agentId: z.string() }),
  z.object({ type: z.literal("staff"), staffId: z.string(), name: z.string() }),
  z.object({ type: z.literal("guest") }),
  z.object({ type: z.literal("owner"), ownerId: z.string(), name: z.string() }),
  z.object({ type: z.literal("system") }),
]);
export type Actor = z.infer<typeof Actor>;

/** The owner's decision on a repair above their limit. */
export const OwnerApproval = z.object({
  /** The decision it is: what the owner portal decides with `POST /decisions/:id/decide`. */
  decisionId: z.string().optional(),
  ownerId: z.string(),
  status: z.enum(["pending", "approved", "declined"]),
  amountEur: z.number().int().positive(),
  reason: z.string(),
  requestedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  note: z.string().nullable(),
  /** The owner's approval limit when they were asked (their terms may change later). Missing on older requests. */
  limitEur: z.number().int().nonnegative().optional(),
});
export type OwnerApproval = z.infer<typeof OwnerApproval>;

export const Ticket = z.object({
  id: z.string(),
  key: z.string(), // SF-123
  caseId: z.string().nullable(),
  title: z.string(),
  description: z.string(),
  team: TeamKind,
  /** Who has it, by name (derived: A2 makes the id the field). */
  assignee: z.string().nullable(),
  /** Who has it, their staff id. */
  assigneeId: z.string().nullable().optional(),
  scope: TicketScope,
  status: TicketStatus,
  priority: Priority,
  dueAt: z.iso.datetime().nullable(),
  /** When the SLA was missed (set once by the sweeper). */
  slaBreachedAt: z.iso.datetime().nullable(),
  eta: z.iso.datetime().nullable(),
  /** `eta` once it passed with the work not started, as the sweep marked it; equal to `eta` while that time is missed. */
  etaMissedFor: z.iso.datetime().nullable().optional(),
  /** Which playbook step produced it, if any. */
  playbookStep: z.string().nullable(),
  /** The guest hears about this ticket; only these ETAs reach the guest app. */
  guestFacing: z.boolean(),
  /** What the fix will cost, as the team estimated it (EUR). */
  costEstimateEur: z.number().int().nullable().default(null),
  ownerApproval: OwnerApproval.nullable().default(null),
  /** Only on the "asked for a person" ticket: why the guest needs a person. Absent from older servers. */
  handoverKind: HandoverKind.nullable().optional(),
  department: PlanDepartment.optional(),
  /** The plan's day (YYYY-MM-DD) and time (HH:MM), local to the apartment. */
  scheduledDate: z.string().nullable().optional(),
  scheduledTime: z.string().nullable().optional(),
  /** On hold: what it waits for. */
  hold: Hold.nullable().optional(),
  /** A sub-job's parent, and whether it holds the parent while open. */
  parentId: z.string().nullable().optional(),
  blocksParent: z.boolean().optional(),
  /** The person left with it still open. */
  visitEndedAt: z.iso.datetime().nullable().optional(),
  /** On hold: the status it had before ("in_progress": put on hold during a visit, which can still end). */
  heldFrom: TicketStatus.nullable().optional(),
  createdBy: Actor,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Ticket = z.infer<typeof Ticket>;
