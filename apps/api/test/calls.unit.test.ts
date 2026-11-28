import type { CallServerMessage } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";
import { CALL_BACK, CallHub, FILLER, GREETING, handoverLine, type Peer } from "../src/calls/call-hub.js";
import type { CallConcierge, RoundInput, RoundPiece } from "../src/calls/ports.js";
import { MemoryTranscript } from "../src/calls/stub-ports.js";
import { Phrases, Turns } from "../src/calls/turns.js";
import { FakeSpeech } from "./fake-speech.js";

class TestPeer implements Peer {
  readonly messages: CallServerMessage[] = [];
  readonly sounds: Buffer[] = [];
  send(m: CallServerMessage) {
    this.messages.push(m);
  }
  audio(pcm: Buffer) {
    this.sounds.push(pcm);
  }
  of<T extends CallServerMessage["type"]>(type: T) {
    return this.messages.filter((m): m is Extract<CallServerMessage, { type: T }> => m.type === type);
  }
  lastCall() {
    return this.of("call").at(-1)?.call ?? null;
  }
}

class StepConcierge implements CallConcierge {
  readonly rounds: { input: RoundInput; signal: AbortSignal }[] = [];
  private release: (() => void) | null = null;
  constructor(private readonly pieces: RoundPiece[], private readonly holdAfterBusy = false) {}
  async *round(input: RoundInput, signal: AbortSignal): AsyncIterable<RoundPiece> {
    this.rounds.push({ input, signal });
    for (const p of this.pieces) {
      yield p;
      if ("busy" in p && this.holdAfterBusy) await new Promise<void>((r) => (this.release = r));
    }
  }
  go() {
    this.release?.();
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(concierge: CallConcierge = new StepConcierge([{ text: "Does the display show F.28? " }, { text: "Thanks." }])) {
  const speech = new FakeSpeech();
  const transcript = new MemoryTranscript();
  let n = 0;
  const start = new Date("2026-11-28T15:00:00.000Z");
  const hub = new CallHub({ speech, transcript, concierge, now: () => start, newId: (p) => `${p}-${++n}` });
  const guest = new TestPeer();
  const handle = hub.connectGuest("conv-1", { speaker: "guest", id: "guest-anna", name: "Anna" }, guest);
  return { speech, transcript, hub, guest, handle, start };
}

describe("turns", () => {
  it("ends a turn after three quiet steps, once, and joins its segments", () => {
    const t = new Turns();
    expect(t.step([0.9, 0.9, 0.9, 0.9])).toBe(false);
    t.text("hi fixy the heating", 0);
    t.endText(3.2);
    t.text("is cold", 3.2);
    t.endText(3.8);
    expect([t.step([0, 0, 0.6, 0.6]), t.step([0, 0, 0.6, 0.6]), t.step([0, 0, 0.6, 0.6]), t.step([0, 0, 0.9, 0.9])]).toEqual([false, false, true, false]);
    const turn = t.take()!;
    expect(turn).toMatchObject({ text: "hi Fixie the heating is cold", stopS: 3.8 });
    expect(turn.startS).toBeCloseTo(2.4);
    expect(t.take()).toBeNull();
  });

  it("cuts streamed text into phrases at sentence ends and before 80 characters", () => {
    const p = new Phrases();
    expect(p.push("Hello the")).toEqual([]);
    expect(p.push("re. How are")).toEqual(["Hello there."]);
    expect(p.push(" you?")).toEqual([]);
    expect(p.end()).toBe("How are you?");
    const long = "word ".repeat(30);
    const parts = p.push(long);
    expect(parts.length).toBe(1);
    expect(parts[0]!.length).toBeLessThanOrEqual(80);
  });
});

describe("call hub", () => {
  it("greets the guest with the consent line and records it when spoken", () => {
    const { speech, guest, transcript } = setup();
    expect(guest.lastCall()).toMatchObject({ state: "agent", conversationId: "conv-1" });
    const greeting = speech.ttss[0]!;
    expect(greeting.said).toEqual([GREETING]);
    expect(greeting.finished).toBe(true);
    greeting.play();
    expect(guest.sounds).toHaveLength(1);
    greeting.done();
    const [u] = transcript.utterances.get(guest.lastCall()!.id)!;
    expect(u).toMatchObject({ speaker: "agent", speakerName: "Fixie", text: GREETING, interrupted: false });
    expect(speech.ttss).toHaveLength(2);
  });

  it("answers a finished guest turn on the warm voice, with a filler while Fixie is busy", async () => {
    const concierge = new StepConcierge([{ busy: "Looking at your stay" }, { text: "Does the display show F.28? " }, { text: "Thanks." }]);
    const { speech, guest, transcript, start } = setup(concierge);
    speech.ttss[0]!.done();
    const stt = speech.stts[0]!;
    stt.say("the heating is cold", 3, 4.5);
    const startedAt = new Date(start.getTime() + 3700).toISOString();
    expect(stt.flushes).toEqual([1]);
    await tick();
    const id = guest.lastCall()!.id;
    const guestTurn = transcript.utterances.get(id)![1]!;
    expect(guestTurn).toMatchObject({ speaker: "guest", text: "the heating is cold", startedAt });
    expect(concierge.rounds[0]!.input.utterance.text).toBe("the heating is cold");
    const reply = speech.ttss[1]!;
    expect(reply.said).toEqual([FILLER, "Does the display show F.28?", "Thanks."]);
    expect(reply.finished).toBe(true);
    reply.done();
    expect(transcript.utterances.get(id)!.at(-1)).toMatchObject({ speaker: "agent", text: `${FILLER} Does the display show F.28? Thanks.` });
  });

  it("stops Fixie when the guest talks over it: round aborted, playback cleared, the cut reply marked", async () => {
    const concierge = new StepConcierge([{ busy: "x" }, { text: "Never said." }], true);
    const { speech, guest, transcript } = setup(concierge);
    speech.ttss[0]!.done();
    speech.stts[0]!.say("my heating");
    await tick();
    const reply = speech.speaking()!;
    expect(reply.said).toEqual([FILLER]);
    speech.stts[0]!.h.onText("wait actually", 6);
    expect(concierge.rounds[0]!.signal.aborted).toBe(true);
    expect(reply.closed).toBe(true);
    expect(guest.of("clear")).toHaveLength(1);
    const last = transcript.utterances.get(guest.lastCall()!.id)!.at(-1)!;
    expect(last).toMatchObject({ speaker: "agent", text: FILLER, interrupted: true });
    concierge.go();
    await tick();
    expect(reply.said).toEqual([FILLER]);
  });

  it("stops what the guest still hears after Fixie's audio was all sent", () => {
    const speech = new FakeSpeech();
    let now = 0;
    const hub = new CallHub({ speech, transcript: new MemoryTranscript(), concierge: new StepConcierge([]), now: () => new Date(now) });
    const guest = new TestPeer();
    hub.connectGuest("conv-1", { speaker: "guest", id: "g", name: "Anna" }, guest);
    speech.ttss[0]!.play(Buffer.alloc(48_000 * 4));
    speech.ttss[0]!.done();
    now = 3_000;
    speech.stts[0]!.h.onText("sorry, one", 1);
    expect(guest.of("clear")).toHaveLength(1);
    now = 10_000;
    speech.stts[0]!.h.onText("more thing", 2);
    expect(guest.of("clear")).toHaveLength(1);
  });

  it("shows colleagues partial words but never the guest", () => {
    const { hub, speech, guest } = setup();
    const lena = new TestPeer();
    hub.watch("conv-1", { speaker: "staff", id: "lena", name: "Lena Meyer" }, lena);
    speech.stts[0]!.h.onText("hello", 1);
    expect(lena.of("partial")).toEqual([{ type: "partial", speaker: "guest", speakerName: "Anna", text: "hello" }]);
    expect(guest.of("partial")).toHaveLength(0);
  });

  it("hands over when a colleague joins: Fixie says who takes over, leaves, and the two talk on a bridged line", () => {
    const { hub, speech, guest, transcript, handle } = setup();
    speech.ttss[0]!.play();
    const lena = new TestPeer();
    const staff = hub.watch("conv-1", { speaker: "staff", id: "lena", name: "Lena Meyer" }, lena);
    expect(lena.lastCall()!.state).toBe("agent");
    staff.message({ type: "join" });
    expect(speech.ttss[0]!.closed).toBe(true);
    expect(guest.of("clear")).toHaveLength(1);
    expect(lena.lastCall()!.state).toBe("handing_over");
    const line = speech.speaking()!;
    expect(line.said).toEqual([handoverLine("Lena Meyer")]);
    handle.audio(Buffer.from([9]));
    expect(lena.sounds).toHaveLength(0);
    line.done();
    const call = lena.lastCall()!;
    expect(call.state).toBe("human");
    expect(call.participants.find((p) => p.speaker === "agent")!.leftAt).not.toBeNull();
    expect(call.participants.find((p) => p.speaker === "staff")).toMatchObject({ id: "lena", leftAt: null });
    handle.audio(Buffer.from([7]));
    expect(lena.sounds).toEqual([Buffer.from([7])]);
    expect(speech.stts[0]!.audio.at(-1)).toEqual(Buffer.from([7]));
    staff.audio(Buffer.from([8]));
    expect(guest.sounds.at(-1)).toEqual(Buffer.from([8]));
    const lenaStt = speech.stts[1]!;
    expect(lenaStt.audio).toEqual([Buffer.from([8])]);
    lenaStt.say("hi Anna, Lena here", 20, 21);
    speech.stts[0]!.say("hello");
    const said = transcript.utterances.get(call.id)!.map((u) => `${u.speaker}:${u.text}`);
    expect(said).toContain("staff:hi Anna, Lena here");
    expect(said).toContain("guest:hello");
    expect(speech.ttss.filter((t) => t.said.length)).toHaveLength(2);
  });

  it("lets only one colleague take over", () => {
    const { hub, speech } = setup();
    const a = hub.watch("conv-1", { speaker: "staff", id: "lena", name: "Lena" }, new TestPeer());
    const bPeer = new TestPeer();
    const b = hub.watch("conv-1", { speaker: "staff", id: "jonas", name: "Jonas" }, bPeer);
    a.message({ type: "join" });
    b.message({ type: "join" });
    expect(bPeer.lastCall()!.participants.filter((p) => p.speaker === "staff").map((p) => p.id)).toEqual(["lena"]);
    expect(speech.ttss.filter((t) => t.said.some((s) => s.includes("Jonas")))).toHaveLength(0);
    b.message({ type: "hang_up" });
    expect(bPeer.lastCall()!.state).toBe("handing_over");
  });

  it("ends when the guest hangs up: every stream closed, the transcript told", () => {
    const { speech, guest, transcript, handle, hub } = setup();
    handle.message({ type: "hang_up" });
    expect(guest.lastCall()).toMatchObject({ state: "ended", endReason: "hung_up" });
    expect(guest.lastCall()!.participants.every((p) => p.leftAt)).toBe(true);
    expect(speech.stts.every((s) => s.closed)).toBe(true);
    expect(speech.ttss.every((t) => t.closed)).toBe(true);
    expect(transcript.endedCalls).toHaveLength(1);
    expect(hub.current("conv-1")).toBeNull();
    handle.close();
    expect(transcript.endedCalls).toHaveLength(1);
  });

  it("tells the guest someone calls back when the colleague who took over drops, ends, and the watcher is told no call is on", () => {
    const { hub, speech, guest } = setup();
    const lena = new TestPeer();
    const staff = hub.watch("conv-1", { speaker: "staff", id: "lena", name: "Lena" }, lena);
    staff.message({ type: "join" });
    speech.speaking()!.done();
    staff.close();
    const line = speech.speaking()!;
    expect(line.said).toEqual([CALL_BACK]);
    line.done();
    expect(guest.lastCall()).toMatchObject({ state: "ended", endReason: "dropped" });
    const later = new TestPeer();
    hub.watch("conv-1", { speaker: "staff", id: "jonas", name: "Jonas" }, later);
    expect(later.messages).toEqual([{ type: "call", call: null }]);
  });

  it("ends the call when the voice service fails", () => {
    const { speech, guest } = setup();
    speech.stts[0]!.h.onError(new Error("boom"));
    expect(guest.of("error")).toHaveLength(1);
    expect(guest.lastCall()).toMatchObject({ state: "ended", endReason: "failed" });
  });
});
