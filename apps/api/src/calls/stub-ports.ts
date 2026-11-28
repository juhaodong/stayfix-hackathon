import type { CallInfo, CallUtterance } from "@stayfix/contracts";
import type { CallConcierge, CallGate, CallTranscript, Caller, RoundInput, RoundPiece } from "./ports.js";

export class MemoryTranscript implements CallTranscript {
  readonly utterances = new Map<string, CallUtterance[]>();
  readonly endedCalls: CallInfo[] = [];

  async utterance(call: CallInfo, utterance: CallUtterance) {
    const list = this.utterances.get(call.id) ?? [];
    list.push(utterance);
    this.utterances.set(call.id, list);
  }

  async ended(call: CallInfo) {
    this.endedCalls.push(call);
  }
}

const REPLIES: [RegExp, string][] = [
  [/\b(heat|heating|cold|radiator|boiler)\b/i, "I'm sorry it's cold. Does the boiler display show an error code, for example F.28?"],
  [/\b(water|leak|flood)\b/i, "Thanks for telling me. Is water still running right now?"],
  [/\b(wifi|wi-fi|internet)\b/i, "Let's get you online. Is the router's light green or red?"],
  [/\b(thank|thanks|bye)\b/i, "You're welcome. Call again any time."],
];

/** Until the concierge is wired: a few fixed answers, a short pause standing in for a tool. */
export class ScriptedConcierge implements CallConcierge {
  constructor(private readonly pauseMs = 600) {}

  async *round({ utterance }: RoundInput, signal: AbortSignal): AsyncIterable<RoundPiece> {
    yield { busy: "Looking at your stay" };
    await new Promise((r) => setTimeout(r, this.pauseMs));
    if (signal.aborted) return;
    const reply = REPLIES.find(([re]) => re.test(utterance.text))?.[1] ?? "I see. Could you tell me a little more about what's wrong?";
    for (const word of reply.split(/(?<= )/)) {
      if (signal.aborted) return;
      yield { text: word };
    }
  }
}

/** Until access is wired: anyone with the conversation's id is its guest; any staff id is a colleague. */
export class OpenGate implements CallGate {
  async guest(conversationId: string): Promise<Caller | null> {
    return conversationId ? { speaker: "guest", id: `guest:${conversationId}`, name: "Guest" } : null;
  }

  async staff(_conversationId: string, staffId: string): Promise<Caller | null> {
    return staffId ? { speaker: "staff", id: staffId, name: staffId.charAt(0).toUpperCase() + staffId.slice(1) } : null;
  }
}
