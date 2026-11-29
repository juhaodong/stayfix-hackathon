import { z } from "zod";
import { CaseStatus, Severity } from "./case.js";
import { ConversationMode, MessageRole } from "./conversation.js";
import { DecisionKind } from "./decision.js";
import { SuggestionStatus } from "./suggestion.js";
import { Hold } from "./job-phase.js";
import { Actor, HandoverKind, Priority, TicketScope, TicketStatus } from "./ticket.js";
import { LocalSlot, StayTimeChange } from "./stay-times.js";
import { DeviceKind, FixiePermission } from "./fixie-permissions.js";

/**
 * Everything that happens is an event. Tickets, cases and conversations change only through
 * events, so the timeline in the ops console, the room's lines and the guest's status line all
 * read one history.
 *
 * Routing keys: every ticket event carries its `caseId` (null for tickets without a case), so
 * consumers can route by case without a lookup. New fields must be optional: stored events are
 * not migrated.
 */
const base = {
  id: z.string(),
  at: z.iso.datetime(),
  actor: Actor,
};
/** How a lock was opened: a stay's code on the keypad, the vendor's app, a key, or from inside. */
export const LockUnlockMethod = z.enum(["code", "app", "key", "manual"]);
export type LockUnlockMethod = z.infer<typeof LockUnlockMethod>;

const ticketKeys = { ticketId: z.string(), caseId: z.string().nullable() };

export const DomainEvent = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("conversation.started"), conversationId: z.string(), reservationId: z.string() }),
  z.object({ ...base, type: z.literal("conversation.members_changed"), conversationId: z.string(), memberId: z.string(), memberName: z.string(), joined: z.boolean() }),
  z.object({
    ...base,
    type: z.literal("conversation.mode_changed"),
    conversationId: z.string(),
    from: ConversationMode,
    to: ConversationMode,
    assigneeId: z.string().nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("message.received"),
    conversationId: z.string(),
    messageId: z.string(),
    role: MessageRole,
    /** Who reads it; `internal` is `audience !== "everyone"`, kept for the reactions that only ask that. */
    audience: z.enum(["everyone", "team", "private"]),
    internal: z.boolean(),
    /** "update": a fact about the work, e.g. the move's message: it answers nobody. */
    kind: z.enum(["update"]).optional(),
    /** The message that tells a moved guest where to go: it closes no hand-over, ever. */
    move: z.boolean().optional(),
    /** a private exchange with Fixie, read only by this colleague (staff id). */
    privateTo: z.string().optional(),
  }),
  /** The language the guest writes changed. */
  z.object({ ...base, type: z.literal("conversation.language_changed"), conversationId: z.string(), language: z.string() }),
  /** A message got its English for colleagues. */
  z.object({ ...base, type: z.literal("call.started"), conversationId: z.string(), callId: z.string() }),
  z.object({ ...base, type: z.literal("call.joined"), conversationId: z.string(), callId: z.string(), staffId: z.string(), staffName: z.string() }),
  z.object({ ...base, type: z.literal("call.ended"), conversationId: z.string(), callId: z.string(), durationS: z.number().int(), reason: z.enum(["hung_up", "dropped", "failed"]) }),
  z.object({ ...base, type: z.literal("message.translated"), conversationId: z.string(), messageId: z.string(), role: MessageRole.optional() }),
  z.object({ ...base, type: z.literal("case.opened"), caseId: z.string(), conversationId: z.string(), kind: z.enum(["problem"]), playbookId: z.string().nullable() }),
  z.object({ ...base, type: z.literal("case.status_changed"), caseId: z.string(), from: CaseStatus, to: CaseStatus, /** Closed by a colleague without the guest's answer to "is it fixed?". */ unconfirmed: z.boolean().optional() }),
  z.object({ ...base, type: z.literal("case.severity_changed"), caseId: z.string(), from: Severity, to: Severity }),
  /** The concierge gave the guest the apartment's steps to try, in this turn: "That worked / Still not working" answer it. */
  z.object({ ...base, type: z.literal("case.steps_handed"), caseId: z.string() }),
  /**
   * The playbook's decision to hand the case over, once per escalation: the words that matched,
   * the rules that fired, the jobs opened and those not opened with why, and how the self-help went.
   * The trace (`guest_case.playbook_trace`) reads it. Team only.
   */
  z.object({
    ...base,
    type: z.literal("case.escalated"),
    caseId: z.string(),
    playbookId: z.string(),
    revision: z.number().int().nullable(),
    firedRules: z.array(z.string()),
    opened: z.array(z.string()),
    skipped: z.array(z.object({ templateId: z.string(), reason: z.string() })),
    selfHelp: z
      .object({ outcome: z.enum(["worked", "still_not_working", "asked_for_person", "skipped", "not_offered"]), tries: z.number().int(), rounds: z.number().int(), skippedBy: z.string().nullable() })
      .nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("case.guest_status_set"),
    caseId: z.string(),
    guestStatus: z.string(),
    /** The line is to be read as written (safety instructions): never translated. */
    asWritten: z.boolean().optional(),
  }),
  /** The guest asked for money: recorded on the case whoever is already in the room, until a refund is sent or a colleague says there is none. */
  z.object({ ...base, type: z.literal("case.refund_requested"), caseId: z.string() }),
  /** A colleague chose "No refund"; `text` is the one sentence they send the guest themselves. */
  z.object({ ...base, type: z.literal("case.refund_settled"), caseId: z.string(), outcome: z.enum(["no_refund", "not_a_request"]), text: z.string() }),
  /**
   * A colleague leaves a timed hold as it is while the guest lives with it: nothing more is
   * done for the guest until that stated time (`eta`, the job's time when it was chosen).
   */
  z.object({ ...base, type: z.literal("case.hold_accepted"), caseId: z.string(), ticketId: z.string(), eta: z.iso.datetime() }),
  z.object({ ...base, type: z.literal("ticket.created"), ...ticketKeys, parentId: z.string().nullable().optional(), blocksParent: z.boolean().optional() }),
  z.object({
    ...base,
    type: z.literal("ticket.status_changed"),
    ...ticketKeys,
    from: TicketStatus,
    to: TicketStatus,
    /** Why, when the system knows it: reopened because the guest said it is not fixed. */
    cause: z.enum(["guest_not_fixed"]).optional(),
    /** Put on hold: what it waits for. */
    hold: Hold.optional(),
  }),
  /** The person left with the job still open (the work goes on another visit); the status stays, the time given before is no longer one. */
  z.object({ ...base, type: z.literal("ticket.visit_ended"), ...ticketKeys, note: z.string().nullable() }),
  z.object({ ...base, type: z.literal("ticket.priority_changed"), ...ticketKeys, from: Priority, to: Priority }),
  z.object({ ...base, type: z.literal("ticket.scope_changed"), ...ticketKeys, from: TicketScope, to: TicketScope, reason: z.string() }),
  z.object({ ...base, type: z.literal("ticket.eta_set"), ...ticketKeys, eta: z.iso.datetime() }),
  /** The job's due time moved (a check before the next arrival follows the repair's time). */
  z.object({ ...base, type: z.literal("ticket.due_set"), ...ticketKeys, dueAt: z.iso.datetime(), reason: z.string() }),
  /**
   * The time on a job the guest waits for has passed and the work has not started. Once per
   * time value: a new time re-arms it. Written by the sweeper as the system.
   */
  z.object({ ...base, type: z.literal("ticket.eta_missed"), ...ticketKeys, eta: z.iso.datetime() }),
  /** A planned job moved to another local date or time (a departure cleaning after an earlier or later check-out). */
  z.object({ ...base, type: z.literal("ticket.rescheduled"), ...ticketKeys, from: LocalSlot, to: LocalSlot, reason: z.string() }),
  z.object({
    ...base,
    type: z.literal("ticket.assigned"),
    ...ticketKeys,
    assignee: z.string().nullable(),
    /** The person who had it was taken off: their time went with them. */
    etaCleared: z.boolean().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("ticket.comment"),
    ...ticketKeys,
    text: z.string(),
    internal: z.boolean(),
    /** The "asked for a person" ticket's reason changed to this; the comment says why. */
    handoverKind: HandoverKind.optional(),
  }),
  /** A person said whether the guest waits for this job: Fixie tells the guest about it, or no longer. */
  z.object({ ...base, type: z.literal("ticket.guest_facing_changed"), ...ticketKeys, guestFacing: z.boolean() }),
  z.object({ ...base, type: z.literal("ticket.sla_breached"), ...ticketKeys, dueAt: z.iso.datetime() }),
  z.object({ ...base, type: z.literal("ticket.cost_estimated"), ...ticketKeys, amountEur: z.number().int(), note: z.string().nullable() }),
  /**
   * Somebody was asked to decide: the owner on a repair above their limit (`owner_cost`, with
   * the job), or a colleague on a refund for the case's stay (`refund`).
   */
  z.object({
    ...base,
    type: z.literal("decision.requested"),
    decisionId: z.string(),
    kind: DecisionKind,
    caseId: z.string().nullable(),
    ticketId: z.string().nullable(),
    /** The owner asked (owner_cost); null for a refund. */
    ownerId: z.string().nullable(),
    amountEur: z.number(),
    reason: z.string(),
  }),
  z.object({
    ...base,
    type: z.literal("decision.decided"),
    decisionId: z.string(),
    kind: DecisionKind,
    caseId: z.string().nullable(),
    ticketId: z.string().nullable(),
    ownerId: z.string().nullable(),
    approved: z.boolean(),
    note: z.string().nullable(),
    /** The decision cleared the job's arrival time: it was given before the request and the work waited for this answer. */
    etaCleared: z.boolean().optional(),
  }),
  /** A refund was taken back before anyone answered it. */
  z.object({ ...base, type: z.literal("decision.withdrawn"), decisionId: z.string(), kind: DecisionKind, caseId: z.string().nullable() }),
  /**
   * A job's visit: the times the technician offered (recorded by a colleague), the guest's pick and
   * answer about the key, the reminder, nobody in, and the end. The `appointment` table is their read model.
   */
  z.object({ ...base, type: z.literal("appointment.offered"), ticketId: z.string(), caseId: z.string().nullable(), options: z.array(z.object({ start: z.iso.datetime(), end: z.iso.datetime() })), personId: z.string().nullable() }),
  z.object({ ...base, type: z.literal("appointment.booked"), ticketId: z.string(), caseId: z.string().nullable(), start: z.iso.datetime(), end: z.iso.datetime(), personId: z.string().nullable() }),
  z.object({ ...base, type: z.literal("appointment.entry_set"), ticketId: z.string(), caseId: z.string().nullable(), entry: z.enum(["guest_in", "key"]) }),
  z.object({ ...base, type: z.literal("appointment.reminded"), ticketId: z.string(), caseId: z.string().nullable() }),
  z.object({ ...base, type: z.literal("appointment.missed"), ticketId: z.string(), caseId: z.string().nullable(), entered: z.boolean() }),
  z.object({ ...base, type: z.literal("appointment.no_time_fits"), ticketId: z.string(), caseId: z.string().nullable() }),
  z.object({ ...base, type: z.literal("appointment.cancelled"), ticketId: z.string(), caseId: z.string().nullable(), reason: z.string() }),
  z.object({ ...base, type: z.literal("suggestion.proposed"), suggestionId: z.string(), caseId: z.string(), ticketId: z.string().nullable() }),
  z.object({
    ...base,
    type: z.literal("suggestion.resolved"),
    suggestionId: z.string(),
    caseId: z.string(),
    ticketId: z.string().nullable(),
    to: SuggestionStatus,
  }),
  z.object({ ...base, type: z.literal("reservation.changed"), reservationId: z.string(), change: z.string() }),
  /** The stay's check-in or check-out moved, local to the apartment. */
  z.object({ ...base, type: z.literal("reservation.times_changed"), reservationId: z.string(), caseId: z.string(), conversationId: z.string(), change: StayTimeChange, from: LocalSlot, to: LocalSlot }),
  z.object({
    ...base,
    type: z.literal("reservation.relocated"),
    reservationId: z.string(),
    caseId: z.string().nullable(),
    conversationId: z.string().nullable(),
    fromUnitId: z.string(),
    toUnitId: z.string(),
  }),
  /**
   * An apartment changed for the team: days blocked or freed, its access steps edited, a code
   * changed, or its floor plan or a marker on it. Never carries a code: the access log says who and what, the code stays in access_code.
   */
  z.object({
    ...base,
    type: z.literal("unit.changed"),
    unitId: z.string(),
    /** `file`: one of its files was added, replaced, switched for Fixie or removed. */
    change: z.enum(["blocked", "unblocked", "access_steps", "access_code", "file", "floor_plan", "marker"]),
    blockId: z.string().optional(),
    fileId: z.string().optional(),
    /** A floor plan or one of its markers changed; a building's floor emits once per apartment in it. */
    floorId: z.string().optional(),
    which: z.enum(["door", "keybox", "wifi"]).optional(),
  }),
  /**
   * What a smart lock reported (the vendor's webhook, `POST /devices/events`), one event per vendor
   * event (`vendorEventId`). `unitId` is the apartment whose own door it is, null for a building's
   * gate or door (`buildingId`). Never carries a code: an unlock says whose stay's code opened it.
   */
  z.object({ ...base, type: z.literal("lock.unlocked"), lockId: z.string(), vendorEventId: z.string(), unitId: z.string().nullable(), buildingId: z.string(), reservationId: z.string().nullable(), method: LockUnlockMethod }),
  /** The lock locked again, or the door was opened or closed; `reservationId`: the stay in the apartment then, if any. */
  z.object({ ...base, type: z.literal("lock.locked"), lockId: z.string(), vendorEventId: z.string(), unitId: z.string().nullable(), buildingId: z.string(), reservationId: z.string().nullable() }),
  z.object({ ...base, type: z.literal("door.opened"), lockId: z.string(), vendorEventId: z.string(), unitId: z.string().nullable(), buildingId: z.string(), reservationId: z.string().nullable() }),
  z.object({ ...base, type: z.literal("door.closed"), lockId: z.string(), vendorEventId: z.string(), unitId: z.string().nullable(), buildingId: z.string(), reservationId: z.string().nullable() }),
  /** A code typed on the lock did not open it; `reservationId`: the stay due in the apartment then, if any. */
  z.object({ ...base, type: z.literal("lock.code_failed"), lockId: z.string(), vendorEventId: z.string(), unitId: z.string().nullable(), buildingId: z.string(), reservationId: z.string().nullable() }),
  z.object({ ...base, type: z.literal("lock.battery_low"), lockId: z.string(), vendorEventId: z.string(), unitId: z.string().nullable(), buildingId: z.string(), batteryLevel: z.number().int().min(0).max(100) }),
  z.object({ ...base, type: z.literal("lock.status_changed"), lockId: z.string(), vendorEventId: z.string(), unitId: z.string().nullable(), buildingId: z.string(), to: z.enum(["online", "offline"]) }),
  /** The stay's code opened a door for the first time: the guest has arrived. */
  z.object({ ...base, type: z.literal("reservation.checked_in"), reservationId: z.string(), unitId: z.string(), lockId: z.string() }),
  /** What Fixie may do in an apartment changed: one permission (null: back to the building's or property's), or its refund maximum. */
  z.object({
    ...base,
    type: z.literal("unit.fixie_changed"),
    unitId: z.string(),
    permission: FixiePermission.nullable(),
    on: z.boolean().nullable(),
    refundMaxEur: z.number().nullable().optional(),
  }),
  /** Fixie set one of the apartment's devices for the guest: the blinds open, the heating to 21 °C. */
  z.object({
    ...base,
    type: z.literal("device.set"),
    unitId: z.string(),
    reservationId: z.string().nullable(),
    conversationId: z.string().nullable(),
    deviceId: z.string(),
    kind: DeviceKind,
    /** "open", "closed", "on", "off" or a temperature in °C ("21"). */
    state: z.string(),
  }),
  /** Fixie proposed a playbook or a change, or a person decided on one. */
  z.object({ ...base, type: z.literal("playbook.proposal_changed"), proposalId: z.string(), status: z.enum(["pending", "published", "dismissed"]) }),
  /** A playbook was published from a proposal: everything reads the new version from now on. */
  z.object({ ...base, type: z.literal("playbook.published"), playbookId: z.string(), proposalId: z.string().nullable() }),
]);
export type DomainEvent = z.infer<typeof DomainEvent>;
export type DomainEventType = DomainEvent["type"];

/** The fields a caller supplies for an event; id, time and type are filled in by the api. */
export type EventFields<T extends DomainEventType> = Omit<Extract<DomainEvent, { type: T }>, "id" | "at" | "type" | "actor">;
