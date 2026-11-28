import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { AttachmentRef, Conversation as ConversationDto, ConversationMode, MessageAudience, MessageRole, MessageSource, RoomMember, MessagePart, QuickReply } from "@stayfix/contracts";

/** Whose file it is: a message's photo, an apartment file, a floor's tracing underlay or a marker's photo. */
export type AttachmentOwnerKind = "message" | "apartment_file" | "floor_underlay" | "marker_photo";
import { ReservationSchema } from "./stays.js";
import { PersonSchema } from "./people.js";

/** Rooms: conversations, their messages, photos and translations. */

export const ConversationSchema = defineEntity({
  name: "Conversation",
  properties: {
    id: p.string().primary(),
    /** Null for a team case's conversation: nobody outside the team is in it. */
    reservation: () => p.manyToOne(ReservationSchema).nullable(),
    channel: p.string().$type<ConversationDto["channel"]>(),
    mode: p.string().$type<ConversationMode>(),
    /** Who is in the room and who answers the guest: read through `roomOf` (domain/room.ts). */
    people: () => p.oneToMany(ConversationMemberSchema).mappedBy("conversation").eager(),
    /** The language the guest writes, from their messages. */
    language: p.string().nullable(),
    /** For a conversation imported from the channel manager: its id there, its source and the channel's type ("airbnb"). */
    externalId: p.string().nullable(),
    externalReservationId: p.string().nullable(),
    source: p.string().nullable(),
    channelType: p.string().nullable(),
    createdAt: p.datetime().onCreate(() => new Date()),
  },
});
export type Conversation = InferEntity<typeof ConversationSchema>;

/**
 * Someone in a room: the guest, a colleague (a row of `staff`, their name only there) or an
 * agent (Fixie). One row per time in the room: leaving sets `leftAt`, coming back adds a row. The
 * colleague who answers the guest is `answering` (at most one, and only while the AI does not).
 */
export const ConversationMemberSchema = defineEntity({
  name: "ConversationMember",
  indexes: [{ name: "conversation_member_conversation_index", properties: ["conversation"] }],
  properties: {
    id: p.string().primary(),
    conversation: () => p.manyToOne(ConversationSchema).deleteRule("cascade"),
    kind: p.string().$type<"guest" | "staff" | "agent">(),
    /** The colleague; their membership goes with their staff row. */
    staff: () => p.manyToOne(PersonSchema).nullable().eager().deleteRule("cascade"),
    /** An agent's id ("fixie"); null for the guest and colleagues. */
    agentId: p.string().nullable(),
    /** Why they are here, when it is said: "answers", "job", "asked"; free for now. */
    role: p.string().nullable(),
    answering: p.boolean().default(false),
    joinedAt: p.datetime().onCreate(() => new Date()),
    leftAt: p.datetime().nullable(),
  },
});
export type ConversationMember = InferEntity<typeof ConversationMemberSchema>;

export const MessageSchema = defineEntity({
  name: "Message",
  /**
   * a private exchange with Fixie (`privateTo`) is left out of every read by default, so no
   * reader (the guest's stream, room facts, the copilot, Ask Fixie, papers, the board, learning)
   * can see it by accident. Only `ConversationsService.messages(…, { viewer })` turns it off, and then
   * asks for that viewer's own private messages alone.
   */
  filters: { notPrivate: { name: "notPrivate", cond: { audience: { $ne: "private" } }, default: true } },
  // The board's waiting guests read a conversation's messages in order.
  indexes: [{ name: "message_conversation_created_index", properties: ["conversation", "createdAt"] }],
  properties: {
    id: p.string().primary(),
    conversation: () => p.manyToOne(ConversationSchema),
    role: p.string().$type<MessageRole>(),
    text: p.text(),
    /**
     * Who reads it: `everyone` (the group, the guest too), `team` (the team's own lines,
     * only in the Work drawer), `private` (a colleague's exchange with Fixie, read by `privateTo` alone).
     */
    audience: p.string().$type<MessageAudience>().default("everyone"),
    /** The colleague (a `staff` row) who alone reads it; its id, as the DTO carries it. */
    privateTo: () => p.manyToOne(PersonSchema).mapToPk().nullable().fieldName("private_to").deleteRule("cascade"),
    /** Where Fixie's answer came from in the apartment's files: [{ fileId, page }]. */
    sources: p.json<MessageSource[]>().nullable(),
    /** A plan card Fixie sent with it: `{ type: "plan", markerId }`. */
    parts: p.json<MessagePart[]>().nullable(),
    attachments: p.json<AttachmentRef[]>().nullable(),
    author: p.json<RoomMember>().nullable(),
    /** Quick replies under it: the times offered, the key's answers, "None of these work". */
    replies: p.json<QuickReply[]>().nullable(),
    /** "update": Fixie's message about a change in the work, the status line's sentence. */
    kind: p.string().$type<"update">().nullable(),
    /** The domain event that caused it: an update and the team's line of one event share it. */
    cause: p.string().nullable(),
    /**
     * The round, by its first message's id: on a guest message, the round that read it; on
     * Fixie's reply, the round that wrote it. A model's history puts each guest message right before the
     * reply that read it.
     */
    round: p.string().nullable(),
    /** On a guest message a round read: where it read it (the conversation's highest `seq` then). */
    roundAt: p.bigint<"number">().nullable(),
    /** The language of `text` when it is not English. */
    lang: p.string().nullable(),
    /** `text` in English, for colleagues. */
    textEn: p.text().nullable(),
    /** What the guest was shown when it is not `text`: a rule line translated when posted. */
    guestText: p.text().nullable(),
    /** A line the rules wrote for the guest: delivered in the guest's language. */
    ruleLine: p.boolean().default(false),
    /** To be read as written (safety instructions): never translated. */
    asWritten: p.boolean().default(false),
    /**
     * The values the system filled into this rule line: a name, the new address, a door code, a
     * Wi-Fi password, a time. Masked like numbers when it is translated, so the cached sentence carries
     * none of them and each comes back byte for byte.
     */
    filledValues: p.json<string[]>().nullable(),
    /** The quick reply the guest tapped. */
    chip: p.string().nullable(),
    /** Who sent it, as the channel manager names them: "Auto-reply", "Arbio (automatic message)" or a colleague. */
    sentBy: p.string().nullable(),
    /** Sent by an automation (the automatic replies, the booking confirmation, the check-in message). */
    isAutomation: p.boolean().default(false),
    externalId: p.string().nullable(),
    /** The channel it came or went through ("airbnb", "bookingcom", "email"), for an imported message. */
    communicationType: p.string().nullable(),
    /** The phone call it was said in (`communicationType` "phone"). */
    callId: p.string().nullable(),
    isIncoming: p.boolean().nullable(),
    sentViaChannelManager: p.boolean().nullable(),
    /** Attachments the channel manager describes without their bytes ("photo: black mould in bathroom ceiling corner"). */
    attachmentNotes: p.json<{ type: string; description: string | null }[]>().nullable(),
    /** The guest's message this one answers (Fixie's update after a tapped answer answers that message, and only it). */
    answersMessageId: p.string().nullable(),
    createdAt: p.datetime().onCreate(() => new Date()),
    /** Order of writing: two messages stored in the same millisecond keep the order they were stored in. */
    seq: p.bigint<"number">().autoincrement(),
  },
});
export type Message = InferEntity<typeof MessageSchema>;

/**
 * The one store of bytes: a guest's photo on a message, an apartment's file, a floor's underlay, a marker's photo.
 * `ownerKind` + `ownerId` say what it belongs to (and so who may read it, `http/access.ts`); `sha256`
 * names the bytes. Bytes live in Postgres (mock storage); moving them to S3/R2 changes only this table's
 * reads and writes.
 */
export const AttachmentSchema = defineEntity({
  name: "Attachment",
  indexes: [{ name: "attachment_owner_index", properties: ["ownerKind", "ownerId"] }],
  properties: {
    id: p.string().primary(),
    ownerKind: p.string().$type<AttachmentOwnerKind>(),
    ownerId: p.string(),
    sha256: p.string(),
    mediaType: p.string(),
    size: p.integer(),
    data: p.blob().lazy(),
    createdAt: p.datetime().onCreate(() => new Date()),
  },
});
export type Attachment = InferEntity<typeof AttachmentSchema>;

/**
 * A fixed sentence translated once, per language: only what the rules, the workflow or a
 * playbook say to guests (status lines, updates, confirm answers). Never a guest's or a colleague's
 * words (those are on their message), so no personal data; kept across a demo reset.
 */
export const TranslationSchema = defineEntity({
  name: "Translation",
  properties: {
    /** sha256 of `${CACHE_VERSION}\n${lang}\n${source.trim()}` (TranslationService.key). */
    id: p.string().primary(),
    lang: p.string(),
    source: p.text(),
    text: p.text(),
    /** The translator's answer was refused: the guest reads English, and it is not asked again. `text` is then the refused answer, never shown. */
    refused: p.boolean().default(false),
    /** A translation a person wrote (`pnpm translations set`): never overwritten, carried over when the cache version changes. */
    manual: p.boolean().default(false),
    /** The question a short answer answers, when it was translated with one (part of the key). */
    context: p.text().nullable(),
    createdAt: p.datetime().onCreate(() => new Date()),
  },
});
export type Translation = InferEntity<typeof TranslationSchema>;
