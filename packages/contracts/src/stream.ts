import { z } from "zod";
import { GuestMessage } from "./conversation.js";
import { DomainEvent } from "./events.js";
import { GuestCaseView, GuestOnTheWay } from "./workflow.js";

/**
 * What the guest app receives on its conversation stream. Deliberately small: no team names,
 * no ticket details, no internal notes — only messages the guest may see and the case's
 * guest-facing status line.
 */
export const GuestStreamEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), message: GuestMessage }),
  z.object({ type: z.literal("case"), case: GuestCaseView }),
  /** A person joined (or left) the conversation. */
  z.object({ type: z.literal("presence"), presence: z.lazy(() => GuestPresence) }),
  /** The demo data was reset: this conversation is gone, start a new session. */
  z.object({ type: z.literal("reset") }),
  /** The stay changed (moved to another apartment): reload it. */
  z.object({ type: z.literal("stay") }),
  /** The language the guest writes changed: the app's own words follow it. */
  z.object({ type: z.literal("language"), language: z.string() }),
  /** The person coming reported a new position, or is no longer on the way: replaces `case.onTheWay`. */
  z.object({ type: z.literal("on_the_way"), caseId: z.string(), onTheWay: GuestOnTheWay.nullable() }),
  /** Fixie is writing an answer the guest will read (asked in the group by a colleague), or has stopped. */
  z.object({ type: z.literal("fixie_typing"), typing: z.boolean() }),
]);
export type GuestStreamEvent = z.infer<typeof GuestStreamEvent>;

/**
 * What a domain event touches, for the console to refetch only that: the case, the job's key,
 * the apartment's code, and the colleague who acted. Each only when the event has it. Sent on
 * /stream/ops; the conversation's staff stream sends none.
 */
export const StreamRefs = z.object({ caseId: z.string().optional(), jobKey: z.string().optional(), unitCode: z.string().optional(), staffId: z.string().optional() });
export type StreamRefs = z.infer<typeof StreamRefs>;

/** Staff streams carry raw domain events; clients refetch what changed. */
export const StaffStreamEvent = z.object({ type: z.literal("event"), event: DomainEvent, refs: StreamRefs.optional() });
export type StaffStreamEvent = z.infer<typeof StaffStreamEvent>;

/**
 * Fixie is reading and writing an answer to a team-only "@Fixie" in a room. Transient: it
 * goes out on the staff stream as the SSE event `fixie` to everyone who may see that room, is never
 * stored and is not a domain event; the guest's stream never carries it.
 * - `thinking`: Fixie has the question (`messageId`) and is working on it;
 * - `answered`: its team-only answer is in the room (`answerId`: that message);
 * - `failed`: no answer will come for this question.
 */
export const FixieActivity = z.object({
  conversationId: z.string(),
  state: z.enum(["thinking", "answered", "failed"]),
  /** The team-only message that asked. */
  messageId: z.string(),
  /** With `answered`: the message that answers it, so a room knows which line replaces "Fixie is thinking…". */
  answerId: z.string().optional(),
  /** a private question: only this colleague (staff id) is told Fixie is working on it. */
  privateTo: z.string().optional(),
  /** Who reads the answer: the whole group (the guest too), the team, or the one who asked. */
  audience: z.enum(["group", "team", "private"]).optional(),
  at: z.string(),
});
export type FixieActivity = z.infer<typeof FixieActivity>;
/** The SSE event name the staff stream uses for `FixieActivity`. */
export const FIXIE_ACTIVITY_EVENT = "fixie";

/** Who is answering the guest: the concierge (staffName null) or a named colleague. */
export const GuestPresence = z.object({
  mode: z.enum(["agent", "human", "assisted"]),
  staffName: z.string().nullable(),
  /**
   * First names of the colleagues with the guest (never Fixie, never surnames): who has written to
   * the guest since they came in, or answers the guest (being asked is not being here).
   */
  people: z.array(z.string()).default([]),
  /** First names of colleagues asked to join who have not written to the guest yet. */
  asked: z.array(z.string()).optional(),
});
export type GuestPresence = z.infer<typeof GuestPresence>;

/** Everything the guest app needs when it (re)connects: then follow the stream. */
export const GuestSnapshot = z.object({
  conversationId: z.string(),
  messages: z.array(GuestMessage),
  case: GuestCaseView.nullable(),
  presence: GuestPresence,
  /** The conversation's language: the app's own words follow it. Absent from older servers. */
  language: z.string().optional(),
});
export type GuestSnapshot = z.infer<typeof GuestSnapshot>;
