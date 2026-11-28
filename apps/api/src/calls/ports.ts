import type { CallInfo, CallUtterance } from "@stayfix/contracts";

/**
 * Where a call goes on record: the conversation's messages and events. `stored`: the concierge's
 * round already stored this turn (the guest's words it answers, its own reply).
 */
export interface CallTranscript {
  started(call: CallInfo): Promise<void>;
  joined(call: CallInfo, colleague: Caller): Promise<void>;
  utterance(call: CallInfo, utterance: CallUtterance, stored: boolean): Promise<void>;
  ended(call: CallInfo): Promise<void>;
}

/** A piece of Fixie's spoken reply, or a sign that Fixie is busy (a tool runs) and says nothing yet. */
export type RoundPiece = { text: string } | { busy: string };

export type RoundInput = { call: CallInfo; utterance: CallUtterance };

/** Fixie's brain for the call: one round per finished guest turn, with the conversation's own scope. */
export interface CallConcierge {
  round(input: RoundInput, signal: AbortSignal): AsyncIterable<RoundPiece>;
  /** A whole phrase about to be spoken, with anything that must never be said aloud taken out. */
  unsaid?(phrase: string): string;
}

export type Caller = { speaker: "guest"; id: string; name: string } | { speaker: "staff"; id: string; name: string };

/** Who may open a call socket for a conversation: the guest of its stay, or a colleague who may answer that guest. */
export interface CallGate {
  /** `token`: the guest-session token, which must be this conversation's. */
  guest(conversationId: string, token: string): Promise<Caller | null>;
  staff(conversationId: string, staffId: string): Promise<Caller | null>;
}

export const CALL_TRANSCRIPT = Symbol("CallTranscript");
export const CALL_CONCIERGE = Symbol("CallConcierge");
export const CALL_GATE = Symbol("CallGate");
export const CALL_SPEECH = Symbol("Speech");
