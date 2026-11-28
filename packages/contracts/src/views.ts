import { z } from "zod";
import { CaseStatus, Severity } from "./case.js";
import { JobView } from "./case-view.js";
import { Message, RoomMember } from "./conversation.js";

/** Read models for the ops console. Built by the api's read side; never written to. */

/** Which inbox lane a conversation sits in. */
export const InboxLane = z.enum(["needs_person", "ai_handling", "waiting_on_teams", "resolved"]);
export type InboxLane = z.infer<typeof InboxLane>;

/** One guest conversation in the ops inbox. */
export const ConversationView = z.object({
  conversationId: z.string(),
  mode: z.enum(["agent", "human", "assisted"]),
  assigneeId: z.string().nullable(),
  assigneeName: z.string().nullable(),
  members: z.array(RoomMember).default([]),
  lane: InboxLane,
  guest: z.object({ name: z.string(), language: z.string(), reservationCode: z.string(), reservationId: z.string() }),
  unit: z.object({ id: z.string(), code: z.string(), city: z.string(), managerId: z.string().default("7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f") }),
  case: z
    .object({
      id: z.string(),
      playbookId: z.string().nullable(),
      summary: z.string(),
      severity: Severity,
      status: CaseStatus,
      guestStatus: z.string().nullable(),
      /** Where the guest's words about this problem start: the conversation's last other case ended. */
      wordsSince: z.iso.datetime().nullable().optional(),
    })
    .nullable(),
  lastMessage: Message.nullable(),
  /** When the guest last wrote and nobody has answered since (null if answered). */
  waitingSince: z.iso.datetime().nullable(),
  openTickets: z.number().int(),
});
export type ConversationView = z.infer<typeof ConversationView>;

export const ConversationDetail = z.object({
  view: ConversationView,
  messages: z.array(Message),
  tickets: z.array(JobView),
});
export type ConversationDetail = z.infer<typeof ConversationDetail>;
