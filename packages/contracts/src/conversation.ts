import { z } from "zod";
import { MessagePart } from "./floor-plan.js";
import { QuickReply } from "./visit.js";

export const MessageRole = z.enum(["guest", "agent", "staff", "system"]);
export type MessageRole = z.infer<typeof MessageRole>;

/** A photo sent with a message. The bytes are at GET /attachments/:id. */
export const AttachmentRef = z.object({ id: z.string(), mediaType: z.string() });
export type AttachmentRef = z.infer<typeof AttachmentRef>;

/**
 * The languages the guest app speaks. What the rules say to a guest is translated only into
 * these; a guest who writes another language reads the rules' lines in English.
 */
export const GUEST_APP_LANGUAGES = ["en", "de", "fr", "es", "it"] as const;

/**
 * A quick reply the guest can tap: an answer with an identity, whatever language it is shown
 * in. The api offers them (`GuestCaseView.chips`, and the starters while the chat is empty) and reads
 * the id of a tapped one, never its words.
 */
export const GuestChip = z.enum(["worked", "not_working", "person", "how_long", "confirm_yes", "confirm_no", "start_hot_water", "start_cant_get_in", "start_wifi", "start_not_clean"]);
export type GuestChip = z.infer<typeof GuestChip>;
export const STARTER_CHIPS: GuestChip[] = ["start_hot_water", "start_cant_get_in", "start_wifi", "start_not_clean"];

/**
 * Who reads a message: `everyone` in the group (the guest too; in a team case, the team);
 * `team`, the team's own lines (notes, Fixie's summaries, the jobs' lines), shown only in the Work drawer, never in
 * the chat; `private`, a colleague's question to Fixie and its answer, read only by `privateTo`.
 */
export const MessageAudience = z.enum(["everyone", "team", "private"]);
export type MessageAudience = z.infer<typeof MessageAudience>;
/** A place in an apartment's file Fixie answered from: the team sees "From … p. 12". */
/** A file Fixie quoted. `title`: added when the team reads it, never stored. Team only. */
export const MessageSource = z.object({ fileId: z.string(), page: z.number().int().positive().optional(), title: z.string().optional() });
export type MessageSource = z.infer<typeof MessageSource>;

export const Message = z.object({
  id: z.string(),
  conversationId: z.string(),
  role: MessageRole,
  text: z.string(),
  /** Who sent it, as the channel manager names them: "Auto-reply", "Arbio (automatic message)" or a colleague's name. */
  sentBy: z.string().optional(),
  /** Sent by an automation (the automatic replies, the booking confirmation, the check-in message). */
  isAutomation: z.boolean().optional(),
  /** The channel it came or went through ("airbnb", "bookingcom", "email"), for a message from the channel manager. */
  communicationType: z.string().optional(),
  /** The phone call it was said in (`communicationType` "phone"): one call's lines group together. */
  callId: z.string().optional(),
  /** Attachments the history describes without their bytes. */
  attachmentNotes: z.array(z.object({ type: z.string(), description: z.string().nullable() })).optional(),
  /** Who reads it. */
  audience: MessageAudience.default("everyone"),
  /** Not for the guest: `audience` is `team` or `private` (derived, kept for readers that only ask that). */
  internal: z.boolean().default(false),
  /** A private exchange with Fixie (`audience: private`): the one colleague who reads it (their staff id). */
  privateTo: z.string().optional(),
  /** Where Fixie's answer came from in the apartment's files. Staff views only. */
  sources: z.array(MessageSource).optional(),
  /** Who said it, when it was a colleague or Fixie (the room shows names). */
  author: z.object({ id: z.string(), name: z.string() }).nullable().default(null),
  /** Photos the guest sent with it. */
  attachments: z.array(AttachmentRef).default([]),
  /**
   * `update`: Fixie telling the guest what changed about the work (a time, a delay, on hold, under
   * way), the same sentence as the status line. Fronts may show it more quietly. Absent otherwise.
   */
  kind: z.enum(["update"]).optional(),
  /** Quick replies Fixie offers under this message (times to pick, the key, "None of these work"). */
  replies: z.array(QuickReply).optional(),
  /** A plan card Fixie sent with it: one marker of the apartment's plan, drawn as it is now. */
  parts: z.array(MessagePart).optional(),
  /**
   * The id of the domain event that caused it: Fixie's update to the guest and the team's line
   * about the same event carry the same one, so the room shows them as one line. Absent otherwise.
   */
  cause: z.string().optional(),
  /**
   * The round, by its first message's id: on a guest message, the round of Fixie's that read it;
   * on Fixie's reply, the round that wrote it. The guest app ends "Thinking…" on that round's own answer.
   */
  round: z.string().optional(),
  /** On a guest message a round read: where it read it, the conversation's highest `seq` then. Staff views only. */
  roundAt: z.number().optional(),
  /** The order of storing. Staff views only. */
  seq: z.number().optional(),
  /**
   * The language `text` is written in (ISO 639-1, "de"), when it is not English and could be told
   *. Staff views only.
   */
  lang: z.string().optional(),
  /** `text` in English, for colleagues, when it is in another language. Never sent to the guest. */
  textEn: z.string().optional(),
  /**
   * What the guest was shown, when it is not `text`: a line the rules wrote in English,
   * translated when it was posted. Staff views only; the guest gets it as `text`.
   */
  guestText: z.string().optional(),
  /** A line the rules wrote for the guest: delivered in the guest's language. */
  ruleLine: z.boolean().optional(),
  /** The guest's message this one answers: Fixie's update after a tapped answer answers that message, and only it. */
  answersMessageId: z.string().optional(),
  /** Written to be read as it is (safety instructions): never translated. */
  asWritten: z.boolean().optional(),
  /** The quick reply the guest tapped, when it was one the api offered. `text` is what they saw. */
  chip: GuestChip.optional(),
  createdAt: z.iso.datetime(),
});
export type Message = z.infer<typeof Message>;

/** A message as the guest receives it: no colleague's English, no translation bookkeeping. */
export const GuestMessage = Message.omit({ textEn: true, lang: true, guestText: true, ruleLine: true, asWritten: true, cause: true, roundAt: true, seq: true, privateTo: true, sources: true });
export type GuestMessage = z.infer<typeof GuestMessage>;

/**
 * A conversation is a room: the guest and the AI concierge, plus the colleagues who joined and
 * Fixie when invited. Team-only messages (internal) never reach the guest.
 */
export const RoomMember = z.object({
  id: z.string(),
  name: z.string(),
  /** A profile photo, when the person has one; else their initials. */
  avatarUrl: z.string().optional(),
});
export type RoomMember = z.infer<typeof RoomMember>;
export const FIXIE_MEMBER: RoomMember = { id: "fixie", name: "Fixie" };

/** agent = the AI handles it; human = a guest comms person took over; assisted = human answers with the copilot. */
export const ConversationMode = z.enum(["agent", "human", "assisted"]);
export type ConversationMode = z.infer<typeof ConversationMode>;

export const Conversation = z.object({
  id: z.string(),
  /** Null for a team case's conversation: no guest, team-only messages. */
  reservationId: z.string().nullable(),
  channel: z.enum(["app_chat", "voice", "whatsapp", "email"]),
  mode: ConversationMode,
  assigneeId: z.string().nullable(),
  /** Display name of the colleague who took over. */
  assigneeName: z.string().nullable(),
  /** Colleagues (and Fixie, id "fixie") in the room besides the guest and the concierge. */
  members: z.array(z.lazy(() => RoomMember)).default([]),
  /**
   * The language the guest writes (ISO 639-1), from their own messages when it is clear.
   * Absent before the guest has written one clear message, for a team conversation and from older
   * servers. The language to speak to the guest in (this, else their profile's) is
   * `GuestSession.language` / `GuestSnapshot.language`; colleagues read it in the room's facts.
   */
  language: z.string().optional(),
  /**
   * A colleague's reply can be translated into the guest's language now: the guest writes a
   * language the guest app speaks (not English) and the translator can run. Only from GET /conversations/:id.
   */
  replyTranslation: z.boolean().optional(),
  createdAt: z.iso.datetime(),
});
export type Conversation = z.infer<typeof Conversation>;
