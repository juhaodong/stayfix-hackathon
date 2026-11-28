import { z } from "zod";

/**
 * A phone call with Fixie over one WebSocket per participant at `CALL_SOCKET_PATH`
 * (`?conversation=<id>&role=guest&gt=<urlToken from POST /guest/session, valid two minutes>`, or `&role=staff&staff=<id>` for a colleague). Binary frames
 * both ways are call audio: 16-bit signed little-endian mono PCM at `CALL_SAMPLE_RATE`; text frames
 * are the JSON messages below.
 */
export const CALL_SOCKET_PATH = "/calls/socket";
export const CALL_SAMPLE_RATE = 24_000;

export const CallSpeaker = z.enum(["guest", "agent", "staff"]);
export type CallSpeaker = z.infer<typeof CallSpeaker>;

/** `agent`: Fixie answers; `handing_over`: Fixie says who takes over; `human`: a colleague talks with the guest. */
export const CallState = z.enum(["agent", "handing_over", "human", "ended"]);
export type CallState = z.infer<typeof CallState>;

export const CallEndReason = z.enum(["hung_up", "dropped", "failed"]);
export type CallEndReason = z.infer<typeof CallEndReason>;

export const CallParticipant = z.object({
  speaker: CallSpeaker,
  id: z.string(),
  name: z.string(),
  joinedAt: z.iso.datetime(),
  leftAt: z.iso.datetime().nullable(),
});
export type CallParticipant = z.infer<typeof CallParticipant>;

export const CallInfo = z.object({
  id: z.string(),
  conversationId: z.string(),
  state: CallState,
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  endReason: CallEndReason.nullable(),
  participants: z.array(CallParticipant),
});
export type CallInfo = z.infer<typeof CallInfo>;

/** One finished turn of one speaker. `interrupted`: Fixie was cut off and `text` is what it said until then. */
export const CallUtterance = z.object({
  id: z.string(),
  callId: z.string(),
  speaker: CallSpeaker,
  speakerName: z.string(),
  text: z.string(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  interrupted: z.boolean(),
});
export type CallUtterance = z.infer<typeof CallUtterance>;

export const CallClientMessage = z.discriminatedUnion("type", [
  /** A colleague takes the call over from Fixie. */
  z.object({ type: z.literal("join") }),
  z.object({ type: z.literal("hang_up") }),
]);
export type CallClientMessage = z.infer<typeof CallClientMessage>;

export type CallServerMessage =
  /** The conversation's call now (null: none); sent on connect and on every change. */
  | { type: "call"; call: CallInfo | null }
  /** Words of a turn still being spoken; replaced by the next partial or the utterance. */
  | { type: "partial"; speaker: CallSpeaker; speakerName: string; text: string }
  | { type: "utterance"; utterance: CallUtterance }
  /** A phrase Fixie is saying now, as it goes to the voice; the next utterance of Fixie's replaces them. */
  | { type: "agent_phrase"; text: string }
  /** Fixie starts or stops sending audio. */
  | { type: "agent_speaking"; speaking: boolean }
  /** Drop every queued sound now (Fixie was interrupted or left). */
  | { type: "clear" }
  | { type: "error"; message: string };
