import type { CallInfo, CallUtterance } from "@stayfix/contracts";
import type { CallConcierge, CallTranscript, RoundInput, RoundPiece } from "./ports.js";

const KEPT_CALLS = 20;

/** The last few calls' transcripts, in memory only. */
export class MemoryTranscript implements CallTranscript {
  readonly utterances = new Map<string, CallUtterance[]>();
  readonly endedCalls: CallInfo[] = [];

  async started() {}

  async joined() {}

  async utterance(call: CallInfo, utterance: CallUtterance) {
    const list = this.utterances.get(call.id) ?? [];
    list.push(utterance);
    this.utterances.set(call.id, list);
    while (this.utterances.size > KEPT_CALLS) this.utterances.delete(this.utterances.keys().next().value!);
  }

  async ended(call: CallInfo) {
    this.endedCalls.push(call);
    if (this.endedCalls.length > KEPT_CALLS) this.endedCalls.shift();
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
