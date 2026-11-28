import { randomBytes } from "node:crypto";
import type { CallClientMessage, CallEndReason, CallInfo, CallServerMessage, CallSpeaker, CallUtterance } from "@stayfix/contracts";
import type { CallConcierge, CallTranscript, Caller } from "./ports.js";
import { SAMPLE_RATE, type Speech, type SttStream, type TtsStream } from "./speech.js";
import { BARGE_IN_WORDS, Phrases, Turns } from "./turns.js";

export const AGENT_NAME = "Fixie";
export const GREETING = "Hi, this is Fixie, Arbio's digital assistant. This call is transcribed so our team can help you, and it isn't recorded. How can I help?";
export const FILLER = "One moment, let me check.";
export const CALL_BACK = "I'm sorry, the line to my colleague dropped. A colleague will call you back shortly. Goodbye.";
export const handoverLine = (name: string) => `I'm handing you over to my colleague ${name.split(" ")[0]}. One moment.`;

/** One open socket: a guest on the call, or a colleague's console watching or in the call. */
export interface Peer {
  send(message: CallServerMessage): void;
  audio(pcm: Buffer): void;
}

export interface CallHandle {
  audio(pcm: Buffer): void;
  message(message: CallClientMessage): void;
  close(): void;
}

export type HubDeps = {
  speech: Speech;
  transcript: CallTranscript;
  concierge: CallConcierge;
  now?: () => Date;
  newId?: (prefix: string) => string;
  onError?: (error: unknown) => void;
};

const hexId = (prefix: string) => `${prefix}-${randomBytes(6).toString("hex")}`;

type Listener = { stt: SttStream; turns: Turns; speaker: CallSpeaker; name: string; flushes: number };

type Reply = { tts: TtsStream; said: string[]; startedAt: Date; then: "listen" | "hand_over" | "leave" };

class Call {
  readonly info: CallInfo;
  guest: Peer | null;
  staff: { peer: Peer; caller: Caller } | null = null;
  listeners = new Map<CallSpeaker, Listener>();
  reply: Reply | null = null;
  warm: TtsStream | null = null;
  round: AbortController | null = null;
  /** When the guest's player runs out of Fixie's audio sent so far (ms since epoch). */
  playingUntil = 0;
  closed = false;

  constructor(info: CallInfo, guest: Peer) {
    this.info = info;
    this.guest = guest;
  }
}

/**
 * Every call in this api process: a guest's socket starts one for their conversation, colleagues'
 * consoles watch it, one colleague may join (Fixie hands over and leaves), and it ends when the
 * guest or the joined colleague hangs up or drops.
 */
export class CallHub {
  private readonly calls = new Map<string, Call>();
  private readonly watchers = new Map<string, Set<Peer>>();
  private readonly now: () => Date;
  private readonly newId: (prefix: string) => string;

  constructor(private readonly deps: HubDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? hexId;
  }

  current(conversationId: string): CallInfo | null {
    return this.calls.get(conversationId)?.info ?? null;
  }

  /** The guest's socket: starts the conversation's call (ending one this guest left open). */
  connectGuest(conversationId: string, caller: Caller, peer: Peer): CallHandle {
    const open = this.calls.get(conversationId);
    if (open) this.end(open, "dropped");
    const at = this.iso();
    const call = new Call(
      {
        id: this.newId("cal"),
        conversationId,
        state: "agent",
        startedAt: at,
        endedAt: null,
        endReason: null,
        participants: [
          { speaker: "guest", id: caller.id, name: caller.name, joinedAt: at, leftAt: null },
          { speaker: "agent", id: "fixie", name: AGENT_NAME, joinedAt: at, leftAt: null },
        ],
      },
      peer,
    );
    this.calls.set(conversationId, call);
    this.listen(call, "guest", caller.name);
    this.publish(call);
    this.speak(call, [GREETING], "listen");
    return {
      audio: (pcm) => {
        if (call.closed) return;
        call.listeners.get("guest")?.stt.send(pcm);
        if (call.info.state === "human") call.staff?.peer.audio(pcm);
      },
      message: (m) => {
        if (m.type === "hang_up") this.end(call, "hung_up");
      },
      close: () => {
        call.guest = null;
        this.end(call, "dropped");
      },
    };
  }

  /** A colleague's console on the conversation: sees the call and its transcript, may join and then talk. */
  watch(conversationId: string, caller: Caller, peer: Peer): CallHandle {
    const set = this.watchers.get(conversationId) ?? new Set<Peer>();
    set.add(peer);
    this.watchers.set(conversationId, set);
    peer.send({ type: "call", call: this.current(conversationId) });
    const joined = () => {
      const call = this.calls.get(conversationId);
      return call && call.staff?.peer === peer ? call : null;
    };
    return {
      audio: (pcm) => {
        const call = joined();
        if (!call || call.info.state !== "human") return;
        call.listeners.get("staff")?.stt.send(pcm);
        call.guest?.audio(pcm);
      },
      message: (m) => {
        const call = this.calls.get(conversationId);
        if (!call) return;
        if (m.type === "join") this.takeOver(call, caller, peer);
        else if (m.type === "hang_up" && joined()) this.end(call, "hung_up");
      },
      close: () => {
        set.delete(peer);
        if (!set.size) this.watchers.delete(conversationId);
        const call = joined();
        if (call) this.colleagueDropped(call);
      },
    };
  }

  closeAll() {
    for (const call of [...this.calls.values()]) this.end(call, "dropped");
  }

  private iso(at = this.now()) {
    return at.toISOString();
  }

  private at(call: Call, offsetS: number) {
    return this.iso(new Date(Date.parse(call.info.startedAt) + Math.round(offsetS * 1000)));
  }

  private publish(call: Call) {
    this.broadcast(call, { type: "call", call: call.info });
  }

  private broadcast(call: Call, message: CallServerMessage, { guest = true } = {}) {
    if (guest) call.guest?.send(message);
    for (const w of this.watchers.get(call.info.conversationId) ?? []) w.send(message);
  }

  private fail(call: Call, error: unknown) {
    this.deps.onError?.(error);
    if (call.closed) return;
    this.broadcast(call, { type: "error", message: "The call's voice service failed." });
    this.end(call, "failed");
  }

  private listen(call: Call, speaker: "guest" | "staff", name: string) {
    const turns = new Turns();
    const listener: Listener = { turns, speaker, name, flushes: 0, stt: null as unknown as SttStream };
    listener.stt = this.deps.speech.stt({
        onText: (text, startS) => {
          if (call.closed) return;
          turns.text(text, startS);
          this.broadcast(call, { type: "partial", speaker, speakerName: name, text: turns.peek() }, { guest: false });
          if (speaker === "guest" && this.agentAudible(call) && turns.words() >= BARGE_IN_WORDS) this.interrupt(call);
        },
        onEndText: (stopS) => turns.endText(stopS),
        onStep: (inactivity) => {
          if (!call.closed && turns.step(inactivity)) listener.stt.flush(++listener.flushes);
        },
        onFlushed: () => {
          const said = turns.take();
          if (!said || call.closed) return;
          const utterance = this.record(call, speaker, name, said.text, this.at(call, said.startS), this.at(call, said.stopS), false);
          if (speaker === "guest" && call.info.state === "agent") this.answer(call, utterance);
        },
        onError: (e) => this.fail(call, e),
    });
    call.listeners.set(speaker, listener);
  }

  private record(call: Call, speaker: CallSpeaker, speakerName: string, text: string, startedAt: string, endedAt: string, interrupted: boolean) {
    const utterance: CallUtterance = { id: this.newId("utt"), callId: call.info.id, speaker, speakerName, text, startedAt, endedAt, interrupted };
    this.broadcast(call, { type: "utterance", utterance });
    void this.deps.transcript.utterance(call.info, utterance).catch((e) => this.deps.onError?.(e));
    return utterance;
  }

  private tts(call: Call): TtsStream {
    const ready = call.warm;
    call.warm = null;
    return ready ?? this.openTts(call);
  }

  private openTts(call: Call): TtsStream {
    const stream: TtsStream = this.deps.speech.tts({
      onAudio: (pcm) => {
        if (call.reply?.tts !== stream) return;
        const now = this.now().getTime();
        call.playingUntil = Math.max(now, call.playingUntil) + (pcm.length / 2 / SAMPLE_RATE) * 1000;
        call.guest?.audio(pcm);
      },
      onDone: () => {
        if (call.reply?.tts === stream) this.replyDone(call, false);
      },
      onError: (e) => {
        if (call.reply?.tts === stream || call.warm === stream) this.fail(call, e);
      },
    });
    return stream;
  }

  private warmUp(call: Call) {
    if (!call.closed && !call.warm && call.info.state === "agent") call.warm = this.openTts(call);
  }

  private speak(call: Call, lines: string[], then: Reply["then"]) {
    const reply = this.begin(call, then);
    for (const line of lines) this.say(reply, line);
    reply.tts.finish();
  }

  private begin(call: Call, then: Reply["then"]): Reply {
    if (call.reply) this.replyDone(call, true);
    const reply: Reply = { tts: this.tts(call), said: [], startedAt: this.now(), then };
    call.reply = reply;
    this.broadcast(call, { type: "agent_speaking", speaking: true });
    return reply;
  }

  private say(reply: Reply, text: string) {
    reply.said.push(text);
    reply.tts.say(`${text} `);
  }

  private replyDone(call: Call, interrupted: boolean) {
    const reply = call.reply;
    if (!reply) return;
    call.reply = null;
    if (interrupted) reply.tts.close();
    this.broadcast(call, { type: "agent_speaking", speaking: false });
    if (reply.said.length) this.record(call, "agent", AGENT_NAME, reply.said.join(" "), this.iso(reply.startedAt), this.iso(), interrupted);
    if (interrupted) call.guest?.send({ type: "clear" });
    if (reply.then === "hand_over" && !interrupted) this.agentLeaves(call);
    else if (reply.then === "leave") this.end(call, "dropped");
    else this.warmUp(call);
  }

  /** Fixie is talking to the guest: a reply is being sent, or the guest still hears what was sent. */
  private agentAudible(call: Call) {
    if (call.info.state !== "agent") return false;
    return call.reply?.then === "listen" || this.now().getTime() < call.playingUntil;
  }

  private interrupt(call: Call) {
    call.round?.abort();
    call.round = null;
    call.playingUntil = 0;
    if (call.reply) this.replyDone(call, true);
    else call.guest?.send({ type: "clear" });
  }

  private answer(call: Call, utterance: CallUtterance) {
    call.round?.abort();
    const round = new AbortController();
    call.round = round;
    void (async () => {
      const spoken: { reply: Reply | null } = { reply: null };
      const phrases = new Phrases();
      const out = (text: string) => {
        spoken.reply ??= this.begin(call, "listen");
        this.say(spoken.reply, text);
      };
      for await (const piece of this.deps.concierge.round({ call: call.info, utterance }, round.signal)) {
        if (round.signal.aborted || call.closed) return;
        if ("busy" in piece) {
          if (!spoken.reply) out(FILLER);
          continue;
        }
        for (const phrase of phrases.push(piece.text)) out(phrase);
      }
      if (round.signal.aborted || call.closed) return;
      const rest = phrases.end();
      if (rest) out(rest);
      if (call.round === round) call.round = null;
      spoken.reply?.tts.finish();
    })().catch((e) => {
      if (!round.signal.aborted) this.fail(call, e);
    });
  }

  private takeOver(call: Call, caller: Caller, peer: Peer) {
    if (call.closed || call.info.state !== "agent") return;
    call.round?.abort();
    call.round = null;
    if (call.reply) this.replyDone(call, true);
    call.warm?.close();
    call.warm = null;
    call.staff = { peer, caller };
    call.info.state = "handing_over";
    call.info.participants.push({ speaker: "staff", id: caller.id, name: caller.name, joinedAt: this.iso(), leftAt: null });
    this.publish(call);
    this.speak(call, [handoverLine(caller.name)], "hand_over");
  }

  private agentLeaves(call: Call) {
    const staff = call.staff;
    if (call.closed || !staff) return;
    const agent = call.info.participants.find((p) => p.speaker === "agent" && !p.leftAt);
    if (agent) agent.leftAt = this.iso();
    call.info.state = "human";
    this.listen(call, "staff", staff.caller.name);
    this.publish(call);
  }

  /** The colleague who took over is gone: the guest hears that someone calls back, then the call ends. */
  private colleagueDropped(call: Call) {
    if (call.closed) return;
    call.staff = null;
    call.listeners.get("staff")?.stt.close();
    call.listeners.delete("staff");
    this.speak(call, [CALL_BACK], "leave");
  }

  private end(call: Call, reason: CallEndReason) {
    if (call.closed) return;
    call.closed = true;
    call.round?.abort();
    if (call.reply) this.replyDone(call, true);
    call.warm?.close();
    for (const l of call.listeners.values()) l.stt.close();
    const at = this.iso();
    call.info.state = "ended";
    call.info.endedAt = at;
    call.info.endReason = reason;
    for (const p of call.info.participants) p.leftAt ??= at;
    this.publish(call);
    if (this.calls.get(call.info.conversationId) === call) this.calls.delete(call.info.conversationId);
    void this.deps.transcript.ended(call.info).catch((e) => this.deps.onError?.(e));
  }
}
