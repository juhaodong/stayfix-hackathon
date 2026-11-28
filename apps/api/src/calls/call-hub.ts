import { randomBytes } from "node:crypto";
import type { CallClientMessage, CallEndReason, CallInfo, CallServerMessage, CallSpeaker, CallUtterance } from "@stayfix/contracts";
import type { CallConcierge, CallTranscript, Caller, RoundPiece } from "./ports.js";
import { SAMPLE_RATE, type Speech, type SttStream, type TtsStream } from "./speech.js";
import { BARGE_IN_WORDS, Phrases, Turns } from "./turns.js";

export const AGENT_NAME = "Fixie";
export const GREETING = "Hi, this is Fixie, Arbio's digital assistant. This call is transcribed so our team can help you, and it isn't recorded. How can I help?";
/** What Fixie says while it looks something up, in turn so it never sounds like a loop. */
export const FILLERS = ["Let me check that for you.", "Just a second, I'm looking it up.", "Okay, let me see what I can do.", "One moment while I check."];
/** Said once when the answer is still not there a while after the filler. */
export const PROGRESS = ["Still checking, one more moment.", "Almost there, thanks for waiting."];
export const PROGRESS_AFTER_MS = 4000;
export const FILLER = FILLERS[0]!;
/** Silence after the guest's turn before Fixie says a filler without having started a lookup. */
export const FILLER_AFTER_MS = 3500;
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
  /** "words" feeds the voice each word as it arrives; "phrases" a whole sentence at a time. */
  ttsFeed?: "words" | "phrases";
  /** Start a round on the guest's words once they stand still, before the turn ends. */
  speculate?: boolean;
};

/** List bullets read as a pause, not a word. */
const spokenForm = (text: string) => text.replace(/\s*•\s*/g, " ");

/** Starts reading at once and keeps what arrives until it is asked for. */
function prefetch<T>(source: AsyncIterable<T>, signal: AbortSignal): AsyncIterable<T> {
  const buffer: T[] = [];
  let finished = false;
  let failure: unknown = null;
  const waiting: { wake: (() => void) | null } = { wake: null };
  void (async () => {
    try {
      for await (const item of source) {
        buffer.push(item);
        waiting.wake?.();
        if (signal.aborted) break;
      }
    } catch (e) {
      failure = e;
    } finally {
      finished = true;
      waiting.wake?.();
    }
  })();
  return {
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (buffer.length) {
          yield buffer.shift()!;
          continue;
        }
        if (failure) throw failure;
        if (finished) return;
        await new Promise<void>((r) => (waiting.wake = r));
        waiting.wake = null;
      }
    },
  };
}

const hexId = (prefix: string) => `${prefix}-${randomBytes(6).toString("hex")}`;

type Listener = { stt: SttStream; turns: Turns; speaker: CallSpeaker; name: string; flushes: number; settledAt: ReturnType<typeof setTimeout> | null; quiet: number };

/** A round started on the guest's words before their turn ended; spoken only if the turn ends with those words. */
type Ahead = { text: string; round: AbortController; pieces: AsyncIterable<RoundPiece> };

/** How long the guest's words stand still before a round may start on them. */
export const AHEAD_AFTER_MS = 300;
const sameWords = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** `fromRound`: a concierge round's reply, which the round stores itself. */
type Reply = { tts: TtsStream; said: string[]; startedAt: Date; then: "listen" | "hand_over" | "leave"; fromRound: boolean };

class Call {
  readonly info: CallInfo;
  guest: Peer | null;
  staff: { peer: Peer; caller: Caller } | null = null;
  listeners = new Map<CallSpeaker, Listener>();
  reply: Reply | null = null;
  warm: TtsStream | null = null;
  round: AbortController | null = null;
  ahead: Ahead | null = null;
  /** Fixie's answers, spoken one after another in the order the guest's turns ended. */
  speaking: Promise<void> = Promise.resolve();
  /** Fillers said so far (the next one is the following line), and whether the last round had one. */
  fillers = 0;
  filledLastRound = false;
  /** Waiting for the current reply to be sent completely. */
  idle: (() => void)[] = [];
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
    void this.deps.transcript.started(call.info).catch((e) => this.deps.onError?.(e));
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
    const listener: Listener = { turns, speaker, name, flushes: 0, settledAt: null, quiet: 0, stt: null as unknown as SttStream };
    listener.stt = this.deps.speech.stt({
        onText: (text, startS) => {
          if (call.closed) return;
          turns.text(text, startS);
          this.broadcast(call, { type: "partial", speaker, speakerName: name, text: turns.peek() });
          if (speaker === "guest" && this.agentAudible(call) && turns.words() >= BARGE_IN_WORDS) this.interrupt(call);
          if (speaker === "guest" && this.deps.speculate) {
            if (listener.settledAt) clearTimeout(listener.settledAt);
            listener.settledAt = setTimeout(() => this.startAhead(call, listener), AHEAD_AFTER_MS);
          }
        },
        onEndText: (stopS) => turns.endText(stopS),
        onStep: (inactivity) => {
          listener.quiet = inactivity[0] ?? 0;
          if (!call.closed && turns.step(inactivity)) listener.stt.flush(++listener.flushes);
        },
        onFlushed: () => {
          const said = turns.take();
          if (!said || call.closed) return;
          if (listener.settledAt) clearTimeout(listener.settledAt);
          const answered = speaker === "guest" && call.info.state === "agent";
          const ahead = call.ahead;
          call.ahead = null;
          const kept = answered && ahead && sameWords(ahead.text, said.text) ? ahead : null;
          if (ahead && !kept) ahead.round.abort();
          const utterance = this.record(call, speaker, name, kept ? ahead!.text : said.text, this.at(call, said.startS), this.at(call, said.stopS), false, answered);
          if (answered) this.answer(call, utterance, kept);
        },
        onError: (e) => this.fail(call, e),
    });
    call.listeners.set(speaker, listener);
  }

  private record(call: Call, speaker: CallSpeaker, speakerName: string, text: string, startedAt: string, endedAt: string, interrupted: boolean, stored = false) {
    const utterance: CallUtterance = { id: this.newId("utt"), callId: call.info.id, speaker, speakerName, text, startedAt, endedAt, interrupted };
    this.broadcast(call, { type: "utterance", utterance });
    void this.deps.transcript.utterance(call.info, utterance, stored).catch((e) => this.deps.onError?.(e));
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
    for (const line of lines) this.say(call, reply, line);
    reply.tts.finish();
  }

  private begin(call: Call, then: Reply["then"], fromRound = false): Reply {
    if (call.reply) this.replyDone(call, true);
    const reply: Reply = { tts: this.tts(call), said: [], startedAt: this.now(), then, fromRound };
    call.reply = reply;
    this.broadcast(call, { type: "agent_speaking", speaking: true });
    return reply;
  }

  /** `flush`: the text is complete, so Gradium speaks it now instead of waiting for more. */
  private say(call: Call, reply: Reply, text: string, flush = true) {
    const spoken = spokenForm(text);
    if (!spoken.trim()) return;
    const piece = flush || /\s$/.test(spoken) ? spoken.replace(/\s*$/, " ") : spoken;
    reply.said.push(piece);
    this.broadcast(call, { type: "agent_phrase", text: piece });
    reply.tts.say(flush ? `${piece}<flush>` : piece);
  }

  private replyDone(call: Call, interrupted: boolean) {
    const reply = call.reply;
    if (!reply) return;
    call.reply = null;
    for (const wake of call.idle.splice(0)) wake();
    if (interrupted) reply.tts.close();
    this.broadcast(call, { type: "agent_speaking", speaking: false });
    if (reply.said.length) this.record(call, "agent", AGENT_NAME, reply.said.join("").replace(/\s+/g, " ").trim(), this.iso(reply.startedAt), this.iso(), interrupted, reply.fromRound);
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

  /**
   * The concierge starts on the turn at once (a turn that ends while an answer is still coming is
   * read with it or in the next round); what it says waits until Fixie has finished the answer before.
   */
  /**
   * The guest's words stood still and the VAD hears silence: the round starts on them now and is
   * kept if the turn ends with the same words (nothing is said until then).
   */
  private startAhead(call: Call, listener: Listener) {
    const text = listener.turns.peek();
    if (call.closed || call.info.state !== "agent" || !text || listener.quiet <= 0.5) return;
    if (call.ahead && sameWords(call.ahead.text, text)) return;
    call.ahead?.round.abort();
    const at = this.iso();
    const utterance: CallUtterance = { id: this.newId("utt"), callId: call.info.id, speaker: "guest", speakerName: listener.name, text, startedAt: at, endedAt: at, interrupted: false };
    const round = new AbortController();
    call.ahead = { text, round, pieces: prefetch(this.deps.concierge.round({ call: call.info, utterance }, round.signal), round.signal) };
  }

  private answer(call: Call, utterance: CallUtterance, ahead: Ahead | null = null) {
    const round = ahead?.round ?? new AbortController();
    const pieces = ahead?.pieces ?? prefetch(this.deps.concierge.round({ call: call.info, utterance }, round.signal), round.signal);
    call.speaking = call.speaking.then(() => this.speakRound(call, round, pieces)).catch((e) => {
      if (!round.signal.aborted) this.fail(call, e);
    });
  }

  private async speakRound(call: Call, round: AbortController, pieces: AsyncIterable<RoundPiece>) {
    if (call.reply) await new Promise<void>((wake) => call.idle.push(wake));
    if (round.signal.aborted || call.closed || call.info.state !== "agent") return round.abort();
    call.round = round;
    const spoken: { reply: Reply | null } = { reply: null };
    const phrases = new Phrases();
    const out = (text: string, flush = true) => {
      spoken.reply ??= this.begin(call, "listen", true);
      this.say(call, spoken.reply, text, flush);
    };
    const byWord = this.deps.ttsFeed !== "phrases";
    let words = "";
    // A filler only while Fixie looks something up or keeps the guest waiting: once a round, never two rounds running.
    let filled = false;
    let answered = false;
    let progress: ReturnType<typeof setTimeout> | undefined;
    const fill = () => {
      if (filled || call.filledLastRound || spoken.reply || round.signal.aborted || call.closed) return;
      filled = true;
      out(FILLERS[call.fillers++ % FILLERS.length]!);
      progress = setTimeout(() => {
        if (!answered && !round.signal.aborted && !call.closed) out(PROGRESS[call.fillers % PROGRESS.length]!);
      }, PROGRESS_AFTER_MS);
    };
    const filler = setTimeout(fill, FILLER_AFTER_MS);
    const answer = (text: string, flush = true) => {
      if (text.trim()) {
        answered = true;
        clearTimeout(progress);
      }
      out(text, flush);
    };
    try {
      for await (const piece of pieces) {
        if (round.signal.aborted || call.closed) return;
        if ("busy" in piece) {
          fill();
          continue;
        }
        if (byWord) {
          words += piece.text;
          const cut = words.search(/\s\S*$/);
          if (cut > 0) {
            answer(words.slice(0, cut + 1), false);
            words = words.slice(cut + 1);
          }
        } else for (const phrase of phrases.push(piece.text)) answer(phrase);
      }
    } finally {
      clearTimeout(filler);
      clearTimeout(progress);
      call.filledLastRound = filled;
    }
    if (round.signal.aborted || call.closed) return;
    const rest = byWord ? words.trim() : phrases.end();
    if (rest) out(rest);
    else if (byWord && spoken.reply) spoken.reply.tts.say("<flush>");
    if (call.round === round) call.round = null;
    if (!spoken.reply) return;
    spoken.reply.tts.finish();
    if (call.reply === spoken.reply) await new Promise<void>((wake) => call.idle.push(wake));
  }

  private takeOver(call: Call, caller: Caller, peer: Peer) {
    if (call.closed || call.info.state !== "agent") return;
    call.round?.abort();
    call.round = null;
    // The round stores no reply once a person takes over: what the guest heard of it is kept here.
    if (call.reply) call.reply.fromRound = false;
    if (call.reply) this.replyDone(call, true);
    call.warm?.close();
    call.warm = null;
    call.staff = { peer, caller };
    call.info.state = "handing_over";
    call.info.participants.push({ speaker: "staff", id: caller.id, name: caller.name, joinedAt: this.iso(), leftAt: null });
    this.publish(call);
    void this.deps.transcript.joined(call.info, caller).catch((e) => this.deps.onError?.(e));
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
    call.ahead?.round.abort();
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
