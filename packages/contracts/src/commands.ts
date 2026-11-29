import { z } from "zod";
import { CaseStatus, Severity } from "./case.js";
import { ConversationMode, MessageAudience } from "./conversation.js";
import { TeamKind } from "./team.js";
import { Hold } from "./job-phase.js";
import { HandoverKind, Priority, TicketScope, TicketStatus } from "./ticket.js";
import { LockUnlockMethod } from "./events.js";

/** Inputs to the api's write endpoints. Validated in the browser and again in the api. */

export const CreateTicket = z.object({
  caseId: z.string().nullable().default(null),
  title: z.string().min(1),
  description: z.string().default(""),
  team: TeamKind,
  scope: TicketScope,
  priority: Priority.default("p3"),
  slaMinutes: z.number().int().positive().nullable().default(null),
  playbookStep: z.string().nullable().default(null),
  /** The guest hears about this ticket (its ETA shows in the guest app). */
  guestFacing: z.boolean().default(false),
  /** Only for the "asked for a person" ticket: why. */
  handoverKind: HandoverKind.optional(),
  /** A sub-job: the job it belongs to (id or key); it joins that job's case (`caseId`, when given, must be it). */
  parentId: z.string().nullable().default(null),
  /** While this sub-job is open, its parent is on hold. */
  blocksParent: z.boolean().default(false),
});
export type CreateTicket = z.infer<typeof CreateTicket>;

/** Whether the guest waits for this job: PATCH /tickets/:id/guest-facing. */
export const SetGuestFacing = z.object({ guestFacing: z.boolean() });
export type SetGuestFacing = z.infer<typeof SetGuestFacing>;

export const ChangeTicketStatus = z.object({ to: TicketStatus, reason: z.string().optional(), hold: Hold.optional() });

export const EndVisit = z.object({ note: z.string().trim().max(1000).optional() });
export const ReopenJob = z.object({ reason: z.string().trim().min(1).max(500).optional() });
export type ReopenJob = z.infer<typeof ReopenJob>;
export type EndVisit = z.infer<typeof EndVisit>;
export type ChangeTicketStatus = z.infer<typeof ChangeTicketStatus>;
/**
 * `POST /jobs/:key/move`: a status change; on hold it may carry what the fix costs,
 * estimated in the same unit of work (above the owner's limit the owner is asked). Done may carry a
 * note and a photo (a data URL, an image up to 5 MB): a team line in the case group, the note also
 * on the move.
 */
export const MoveJob = ChangeTicketStatus.extend({
  costEur: z.number().int().positive().max(100_000).optional(),
  note: z.string().trim().max(2000).optional(),
  photo: z.string().startsWith("data:image/").optional(),
});
export type MoveJob = z.infer<typeof MoveJob>;

/** A colleague acts on the guest's own words after "is it fixed?". */
export const ConfirmAnswer = z.object({ caseId: z.string(), answer: z.enum(["yes", "no"]) });
export type ConfirmAnswer = z.infer<typeof ConfirmAnswer>;

export const SetTicketEta = z.object({ eta: z.iso.datetime() });
export type SetTicketEta = z.infer<typeof SetTicketEta>;

export const ChangeTicketScope = z.object({ scope: TicketScope, reason: z.string().min(1) });
export type ChangeTicketScope = z.infer<typeof ChangeTicketScope>;

export const ChangeTicketPriority = z.object({ to: Priority, reason: z.string().optional() });
export type ChangeTicketPriority = z.infer<typeof ChangeTicketPriority>;

export const EstimateCost = z.object({ amountEur: z.number().int().positive().max(100_000), note: z.string().optional() });
export type EstimateCost = z.infer<typeof EstimateCost>;

export const DecideApproval = z.object({ approved: z.boolean(), note: z.string().optional() });
export type DecideApproval = z.infer<typeof DecideApproval>;

/** POST /cases/:id/hold-accepted: leave a timed hold as it is while the guest lives with it. */
export const AcceptHold = z.object({ ticketId: z.string() });
export type AcceptHold = z.infer<typeof AcceptHold>;

export const Relocate = z.object({ unitId: z.string(), note: z.string().optional() });

/** POST /cases/:id/refund-request: "No refund", with the one sentence the colleague sends the guest themselves. */
export const SettleRefundRequest = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("no_refund"), text: z.string().trim().min(1).max(500) }),
  /** The guest did not ask for money ("I don't want a refund, I want it fixed"): clears it, sends and drafts nothing. */
  z.object({ decision: z.literal("not_a_request") }),
]);
export type SettleRefundRequest = z.infer<typeof SettleRefundRequest>;
export type Relocate = z.infer<typeof Relocate>;

/**
 * Give a job to a colleague: `assigneeId` (the console), or `assignee`, a name typed as free
 * text (agents), resolved among the people the job may go to. Null takes it off whoever has it.
 */
export const AssignTicket = z.object({ assignee: z.string().nullable().optional(), assigneeId: z.string().nullable().optional() });
export type AssignTicket = z.infer<typeof AssignTicket>;

export const AddTicketComment = z.object({ text: z.string().min(1), internal: z.boolean().default(true) });
export type AddTicketComment = z.infer<typeof AddTicketComment>;

export const OpenCase = z.object({
  conversationId: z.string(),
  playbookId: z.string(),
  summary: z.string().min(1),
  severity: Severity.optional(),
});
export type OpenCase = z.infer<typeof OpenCase>;

export const ChangeCaseStatus = z.object({ to: CaseStatus });
export type ChangeCaseStatus = z.infer<typeof ChangeCaseStatus>;

export const SetGuestStatus = z.object({ guestStatus: z.string().min(1) });
export type SetGuestStatus = z.infer<typeof SetGuestStatus>;

export const StartConversation = z.object({
  reservationId: z.string(),
  channel: z.enum(["app_chat", "voice", "whatsapp", "email"]).default("app_chat"),
});
export type StartConversation = z.infer<typeof StartConversation>;

/** A staff message from the ops console. The role is set by the endpoint, not the caller. */
export const PostStaffMessage = z.object({
  text: z.string().min(1),
  /**
   * Who reads it: `everyone` (the group, the guest too), `team` (a team note, written in the Work
   * drawer, never in the chat), `private` (a question to Fixie only the asker reads, with its answer).
   */
  audience: MessageAudience.default("everyone"),
  /**
   * `text` is a translation for the guest: what the colleague wrote, in English, and the
   * language `text` is in. Kept beside the message for colleagues (`textEn`, `lang`); no second
   * model call. Only for a message to the guest.
   */
  english: z.object({ text: z.string().min(1), lang: z.string().min(2).max(8) }).optional(),
})
  // Strict: an old client's `internal: true` must be refused, never posted to the guest as `everyone`.
  .strict();
export type PostStaffMessage = z.infer<typeof PostStaffMessage>;

/** A colleague's reply to the guest, to translate into the guest's language. Only on their click. */
export const TranslateReply = z.object({ text: z.string().min(1).max(4000) });
export type TranslateReply = z.infer<typeof TranslateReply>;
/** The reply in the guest's language (`lang`). */
export const TranslatedReply = z.object({ text: z.string(), lang: z.string() });
export type TranslatedReply = z.infer<typeof TranslatedReply>;

export const InviteToRoom = z.object({ id: z.string().min(1), name: z.string().min(1) });
export type InviteToRoom = z.infer<typeof InviteToRoom>;

export const SetConversationMode = z.object({
  mode: ConversationMode,
  assigneeId: z.string().nullable().default(null),
});
export type SetConversationMode = z.infer<typeof SetConversationMode>;

export const TicketFilter = z.object({
  caseId: z.string().optional(),
  unitId: z.string().optional(),
  team: TeamKind.optional(),
  status: z.union([TicketStatus, z.literal("open")]).optional(),
});
export type TicketFilter = z.infer<typeof TicketFilter>;

/**
 * One event from a lock vendor's webhook (`POST /devices/events`). `id` is the vendor's own event id:
 * the same id again changes nothing. `deviceId` is the vendor's id for the lock (`smart_locks.json`
 * `externalId`); `accessCodeId` names the stay's code that opened it, never the code itself. Fields
 * not listed here are dropped.
 */
export const LockVendorEvent = z.object({
  id: z.string().trim().min(1).max(200),
  provider: z.string().trim().min(1).max(100),
  deviceId: z.string().trim().min(1).max(200),
  type: z.enum(["lock.unlocked", "lock.locked", "door.opened", "door.closed", "lock.code_failed", "lock.battery_low", "lock.offline", "lock.online"]),
  accessCodeId: z.string().trim().min(1).max(200).optional(),
  method: LockUnlockMethod.default("code"),
  batteryLevel: z.number().int().min(0).max(100).optional(),
});
export type LockVendorEvent = z.infer<typeof LockVendorEvent>;

/**
 * The guest app's lock on a demo deployment: their own stay's code unlocks their apartment's door (`open` unlocks it
 * first when locked), the door is opened or closed, the lock locked (`lock` closes the door first), or a wrong code is typed.
 */
export const GuestDoorAction = z.object({ action: z.enum(["unlock", "open", "close", "lock", "wrong_code"]) });
export type GuestDoorAction = z.infer<typeof GuestDoorAction>;
