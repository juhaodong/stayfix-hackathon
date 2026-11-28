// Hold to talk's state machine with a fake recognition. Run: pnpm --filter @stayfix/guest test
import assert from "node:assert/strict";
import { test } from "node:test";
import { FINISH_MS, HoldToTalk, MAX_RESTARTS, SLIDE_AWAY_PX, TalkGesture, TAP_MS, type RecognitionLike } from "../src/lib/hold-to-talk.ts";

class FakeRecognition implements RecognitionLike {
  lang = "";
  continuous = false;
  interimResults = false;
  onstart: RecognitionLike["onstart"] = null;
  onspeechstart: RecognitionLike["onspeechstart"] = null;
  onspeechend: RecognitionLike["onspeechend"] = null;
  onresult: RecognitionLike["onresult"] = null;
  onerror: RecognitionLike["onerror"] = null;
  onend: RecognitionLike["onend"] = null;
  started = 0;
  stopped = 0;
  aborted = 0;
  start() {
    this.started++;
  }
  stop() {
    this.stopped++;
  }
  abort() {
    this.aborted++;
  }
  /** The results so far, `[text, final]` each. */
  hear(...results: [string, boolean][]) {
    this.onresult?.({ resultIndex: 0, results: results.map(([text, isFinal]) => ({ isFinal, 0: { transcript: text } })) });
  }
}

function setup(lang = "de-DE") {
  let clock = 0;
  const timers: { fn: () => void; at: number }[] = [];
  const recs: FakeRecognition[] = [];
  const done: string[] = [];
  const m = new HoldToTalk({
    create: () => {
      const r = new FakeRecognition();
      recs.push(r);
      return r;
    },
    lang: () => lang,
    onDone: (text) => done.push(text),
    now: () => clock,
    setTimer: (fn, ms) => {
      const t = { fn, at: clock + ms };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => timers.splice(timers.indexOf(t as (typeof timers)[number]), 1),
  });
  const advance = (ms: number) => {
    clock += ms;
    for (const t of [...timers]) if (t.at <= clock) {
      timers.splice(timers.indexOf(t), 1);
      t.fn();
    }
  };
  return { m, recs, done, advance, timers };
}

test("press listens in the guest's language with live words; release after a hold puts them in the box", () => {
  const { m, recs, done, advance } = setup("de-DE");
  m.press();
  assert.equal(m.state.phase, "listening");
  const r = recs[0]!;
  assert.equal(r.lang, "de-DE");
  assert.equal(r.interimResults, true);
  assert.equal(r.continuous, true);
  assert.equal(r.started, 1);
  r.onstart?.();
  r.onspeechstart?.();
  assert.equal(m.state.speaking, true);
  r.hear(["Die Dusche", false]);
  assert.equal(m.state.text, "Die Dusche");
  assert.equal(m.state.interim, "Die Dusche");
  r.hear(["Die Dusche ist kalt", true], ["seit heute", false]);
  assert.equal(m.state.text, "Die Dusche ist kalt seit heute");
  assert.equal(m.state.interim, "seit heute");
  advance(2000);
  m.release();
  assert.equal(m.state.phase, "finishing");
  assert.equal(r.stopped, 1);
  assert.deepEqual(done, [], "nothing goes in the box before the last words are in");
  r.hear(["Die Dusche ist kalt", true], ["seit heute Morgen", true]);
  r.onend?.();
  assert.deepEqual(done, ["Die Dusche ist kalt seit heute Morgen"]);
  assert.equal(m.state.phase, "idle");
  assert.equal(m.state.notice, null);
});

test("if the last words never come, the box gets what was heard after a short wait", () => {
  const { m, recs, done, advance } = setup();
  m.press();
  recs[0]!.onstart?.();
  recs[0]!.hear(["no hot water", false]);
  advance(1000);
  m.release();
  advance(FINISH_MS - 1);
  assert.deepEqual(done, []);
  advance(1);
  assert.deepEqual(done, ["no hot water"]);
  assert.equal(recs[0]!.aborted, 1);
  assert.equal(m.state.phase, "idle");
});

test("a short tap cancels and shows the hint; nothing goes in the box", () => {
  const { m, recs, done, advance } = setup();
  m.press();
  recs[0]!.onstart?.();
  advance(TAP_MS - 50);
  m.release();
  assert.equal(m.state.phase, "idle");
  assert.equal(m.state.notice, "hint");
  assert.equal(recs[0]!.aborted, 1);
  assert.deepEqual(done, []);
  // The next press clears the line.
  m.press();
  assert.equal(m.state.notice, null);
});

test("sliding away cancels: the words heard are dropped and late results are ignored", () => {
  const { m, recs, done, advance } = setup();
  m.press();
  const r = recs[0]!;
  r.onstart?.();
  r.hear(["the door", false]);
  advance(1500);
  m.cancel();
  assert.equal(m.state.phase, "idle");
  assert.equal(m.state.text, "");
  assert.equal(r.aborted, 1);
  r.hear(["the door is locked", true]);
  r.onend?.();
  assert.equal(m.state.text, "");
  assert.deepEqual(done, []);
  // A release after the cancel does nothing.
  m.release();
  assert.deepEqual(done, []);
  assert.equal(m.state.notice, null);
});

test("the microphone refused: the line how to allow it, and the button can be pressed again", () => {
  const { m, recs } = setup();
  m.press();
  recs[0]!.onerror?.({ error: "not-allowed" });
  assert.equal(m.state.phase, "idle");
  assert.equal(m.state.notice, "denied");
  m.press();
  assert.equal(m.state.phase, "listening");
  assert.equal(recs.length, 2);
});

test("held but the microphone never opened (a permission prompt): letting go says nothing", () => {
  const { m, done, advance } = setup();
  m.press();
  advance(2000);
  m.release();
  assert.equal(m.state.phase, "idle");
  assert.equal(m.state.notice, null);
  assert.deepEqual(done, []);
});

test("nothing heard in a hold says so; a network error says it is not working", () => {
  const a = setup();
  a.m.press();
  a.recs[0]!.onstart?.();
  a.advance(1000);
  a.m.release();
  a.recs[0]!.onend?.();
  assert.equal(a.m.state.notice, "nothing");
  assert.deepEqual(a.done, []);

  const b = setup();
  b.m.press();
  b.recs[0]!.onerror?.({ error: "no-speech" });
  assert.equal(b.m.state.phase, "listening", "a silence is not an error");
  b.recs[0]!.onerror?.({ error: "network" });
  assert.equal(b.m.state.notice, "failed");
  assert.equal(b.m.state.phase, "idle");
});

test("the browser ending while the guest still holds starts again and keeps the words", () => {
  const { m, recs, done, advance } = setup();
  m.press();
  recs[0]!.onstart?.();
  recs[0]!.hear(["the heating", true]);
  recs[0]!.onend?.();
  assert.equal(recs.length, 2);
  assert.equal(m.state.phase, "listening");
  recs[1]!.onstart?.();
  recs[1]!.hear(["is off", false]);
  assert.equal(m.state.text, "the heating is off");
  advance(3000);
  m.release();
  recs[1]!.hear(["is off", true]);
  recs[1]!.onend?.();
  assert.deepEqual(done, ["the heating is off"]);
});

test("a second press while listening and a recognition that throws on start are handled", () => {
  const { m, recs } = setup();
  m.press();
  m.press();
  assert.equal(recs.length, 1);
  m.cancel();

  const broken = new HoldToTalk({
    create: () => {
      const r = new FakeRecognition();
      r.start = () => {
        throw new Error("InvalidStateError");
      };
      return r;
    },
    lang: () => "en-GB",
    onDone: () => {},
  });
  broken.press();
  assert.equal(broken.state.phase, "idle");
  assert.equal(broken.state.notice, "failed");
});

test("restarts while held are capped; after the cap the words wait for the release", () => {
  const { m, recs, done, advance } = setup();
  m.press();
  for (let i = 0; i <= MAX_RESTARTS; i++) {
    recs[i]!.onstart?.();
    recs[i]!.hear([`word${i}`, true]);
    recs[i]!.onend?.();
  }
  assert.equal(recs.length, MAX_RESTARTS + 1, "no new recognition after the cap");
  assert.equal(m.state.phase, "listening");
  advance(2000);
  m.release();
  assert.deepEqual(done, ["word0 word1 word2 word3"]);
  assert.equal(m.state.phase, "idle");
});

test("a restarted recognition that ends without opening is not started again (no start/end loop)", () => {
  const { m, recs } = setup();
  m.press();
  recs[0]!.onstart?.();
  recs[0]!.hear(["the lock", true]);
  recs[0]!.onend?.();
  assert.equal(recs.length, 2);
  recs[1]!.onend?.(); // never started
  assert.equal(recs.length, 2);
  assert.equal(m.state.text, "the lock");
});

test("a refusal on a restart is not called a refused microphone, and the words heard go in the box", () => {
  const { m, recs, done } = setup();
  m.press();
  recs[0]!.onstart?.();
  recs[0]!.hear(["the door is locked", true]);
  recs[0]!.onend?.();
  recs[1]!.onerror?.({ error: "not-allowed" });
  assert.equal(m.state.notice, "failed");
  assert.deepEqual(done, ["the door is locked"]);
});

test("an error while the last words come still puts the words heard in the box", () => {
  const { m, recs, done, advance } = setup();
  m.press();
  recs[0]!.onstart?.();
  recs[0]!.hear(["no hot water", false]);
  advance(1000);
  m.release();
  recs[0]!.onerror?.({ error: "network" });
  assert.deepEqual(done, ["no hot water"]);
  assert.equal(m.state.phase, "idle");
  assert.equal(m.state.notice, null);
});

test("an error while held after words were heard keeps them and says it stopped working", () => {
  const { m, recs, done } = setup();
  m.press();
  recs[0]!.onstart?.();
  recs[0]!.hear(["the heating", false]);
  recs[0]!.onerror?.({ error: "network" });
  assert.deepEqual(done, ["the heating"]);
  assert.equal(m.state.notice, "failed");
});

test("pressing again while the last words come puts them in the box at once and listens again", () => {
  const { m, recs, done, advance } = setup();
  m.press();
  recs[0]!.onstart?.();
  recs[0]!.hear(["first part", false]);
  advance(1000);
  m.release();
  assert.equal(m.state.phase, "finishing");
  m.press();
  assert.deepEqual(done, ["first part"]);
  assert.equal(m.state.phase, "listening");
  assert.equal(recs.length, 2);
});

test("the gesture: a second finger is ignored and the first finger's release still counts", () => {
  const { m, recs, done, advance } = setup();
  const g = new TalkGesture(m);
  assert.equal(g.down(1, 100, 700), true);
  recs[0]!.onstart?.();
  recs[0]!.hear(["cold shower", false]);
  assert.equal(g.down(2, 140, 700), false, "a second finger does not take the hold");
  g.interrupted(2); // the second finger's lost capture
  g.up(2);
  assert.equal(m.state.phase, "listening");
  advance(1000);
  g.up(1);
  assert.equal(m.state.phase, "finishing");
  recs[0]!.onend?.();
  assert.deepEqual(done, ["cold shower"]);
});

test("the gesture: distance counts from where the finger went down, so a moving bar does not cancel", () => {
  const { m, recs } = setup();
  const g = new TalkGesture(m);
  g.down(1, 100, 700);
  recs[0]!.onstart?.();
  // The bar jumps 300 px down (a keyboard closing); the finger barely moves.
  g.move(1, 104, 706);
  assert.equal(m.state.phase, "listening");
  g.move(1, 100, 700 - SLIDE_AWAY_PX - 1);
  assert.equal(m.state.phase, "idle", "sliding away cancels");
  assert.equal(m.state.notice, null);
});

test("the gesture: the system taking the finger cancels; the finger lifted after it does nothing", () => {
  const { m, recs, done } = setup();
  const g = new TalkGesture(m);
  g.down(7, 0, 0);
  recs[0]!.onstart?.();
  recs[0]!.hear(["words", false]);
  g.interrupted(7);
  assert.equal(m.state.phase, "idle");
  g.up(7);
  assert.deepEqual(done, []);
  // A new hold works.
  assert.equal(g.down(8, 0, 0), true);
  assert.equal(m.state.phase, "listening");
});
