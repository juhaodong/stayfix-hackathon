/**
 * Hold to talk in the guest chat: press and hold the microphone, speak, let go, and the words
 * are in the box for the guest to read, change and send. Recognition runs in the browser (the Web
 * Speech API); no audio is sent to our api and nothing is kept but the text the guest sends.
 *
 * This file is the state machine only, without React or the DOM, so it can be tested with a fake
 * recognition (`test/hold-to-talk.test.ts`). `use-hold-to-talk.ts` wires it to the page.
 *
 * - press → listening; the words come in as they are heard (`text`, the unconfirmed tail in `interim`).
 * - release after a hold → finishing: recognition stops, the last words arrive, then `onDone(text)`.
 * - release after a short tap → cancelled, with the one-line hint "Hold to talk".
 * - cancel (sliding away, Escape, losing focus) → nothing is put in the box.
 * - the microphone refused → the line how to allow it; the button stays.
 * - an error after words were heard → the words still go in the box.
 */

/** The part of `SpeechRecognition` used here; the browser's object fits it. */
export type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

export type Phase = "idle" | "listening" | "finishing";
/** The one line under the composer after a hold: how to hold, how to allow the microphone, nothing heard, not working. */
export type Notice = "hint" | "denied" | "nothing" | "failed" | null;

export type TalkState = {
  phase: Phase;
  /** Everything heard in this hold, the confirmed words and the tail still being recognised. */
  text: string;
  /** The tail still being recognised (it may still change). */
  interim: string;
  /** Someone is speaking now (the calm level indicator moves). */
  speaking: boolean;
  notice: Notice;
};

export type TalkOptions = {
  create: () => RecognitionLike;
  lang: () => string;
  onDone: (text: string) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
};

/** A press shorter than this is a tap: it shows the hint instead of listening. */
export const TAP_MS = 350;
/** After letting go, how long to wait for the last words before using what is there. */
export const FINISH_MS = 1500;
/** How often a hold starts recognition again after the browser ended it on its own. */
export const MAX_RESTARTS = 3;

const IDLE: TalkState = { phase: "idle", text: "", interim: "", speaking: false, notice: null };

const join = (a: string, b: string) => [a.trim(), b.trim()].filter(Boolean).join(" ");

export class HoldToTalk {
  state: TalkState = IDLE;
  private rec: RecognitionLike | null = null;
  private pressedAt = 0;
  private started = false;
  /** Recognitions started again in this hold after the browser ended one. */
  private restarts = 0;
  /** Words confirmed by earlier recognitions in this hold (a browser may end one while the guest still holds). */
  private earlier = "";
  private finals = "";
  private finishTimer: unknown = null;
  private listeners = new Set<() => void>();
  private readonly o: Required<TalkOptions>;

  constructor(options: TalkOptions) {
    this.o = {
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
      ...options,
    };
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private set(next: Partial<TalkState>) {
    this.state = { ...this.state, ...next };
    for (const l of this.listeners) l();
  }

  /** The finger (or the mouse, or Space) goes down on the microphone. */
  press() {
    // Pressed again while the last words were still coming: those words go in the box now, then it listens again.
    if (this.state.phase === "finishing") this.finish();
    if (this.state.phase !== "idle") return;
    this.pressedAt = this.o.now();
    this.started = false;
    this.restarts = 0;
    this.earlier = "";
    this.finals = "";
    this.set({ phase: "listening", text: "", interim: "", speaking: false, notice: null });
    this.listen();
  }

  /** The finger lets go: a hold puts the words in the box, a tap shows how. */
  release() {
    if (this.state.phase !== "listening") return;
    const held = this.o.now() - this.pressedAt;
    if (held < TAP_MS) {
      this.drop();
      this.set({ ...IDLE, notice: "hint" });
      return;
    }
    if (!this.started) {
      // Held, but the microphone never opened (the browser was asking for it): nothing to say.
      this.drop();
      this.set(IDLE);
      return;
    }
    this.set({ phase: "finishing", speaking: false });
    // The browser already stopped listening (it ended more often than we start again): use what was heard.
    if (!this.rec) return this.finish();
    try {
      this.rec.stop();
    } catch {
      this.finish();
      return;
    }
    this.finishTimer = this.o.setTimer(() => this.finish(), FINISH_MS);
  }

  /** Sliding away, Escape, the page losing focus: nothing goes in the box. */
  cancel() {
    if (this.state.phase === "idle") return;
    this.drop();
    this.set(IDLE);
  }

  /** A click or Enter without holding: say how, without opening the microphone. */
  hint() {
    if (this.state.phase === "idle") this.set({ notice: "hint" });
  }

  /** The line under the composer goes when the guest does something else. */
  clearNotice() {
    if (this.state.notice) this.set({ notice: null });
  }

  private listen() {
    let rec: RecognitionLike;
    try {
      rec = this.o.create();
    } catch {
      this.fail("failed");
      return;
    }
    this.rec = rec;
    rec.lang = this.o.lang();
    rec.continuous = true;
    rec.interimResults = true;
    /** This recognition (not only an earlier one in the hold) opened the microphone. */
    let opened = false;
    rec.onstart = () => {
      if (this.rec !== rec) return;
      opened = true;
      this.started = true;
    };
    rec.onspeechstart = () => this.rec === rec && this.set({ speaking: true });
    rec.onspeechend = () => this.rec === rec && this.set({ speaking: false });
    rec.onresult = (e) => {
      if (this.rec !== rec) return;
      opened = true;
      this.started = true;
      let finals = "";
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) finals = join(finals, r[0].transcript);
        else interim = join(interim, r[0].transcript);
      }
      this.finals = finals;
      this.set({ text: join(join(this.earlier, finals), interim), interim });
    };
    rec.onerror = (e) => {
      if (this.rec !== rec) return;
      if (e.error === "no-speech" || e.error === "aborted") return;
      // A refusal on a restart is the browser (no fresh tap), not the guest's settings: not "allow the microphone".
      const refused = (e.error === "not-allowed" || e.error === "service-not-allowed") && this.restarts === 0;
      this.fail(refused ? "denied" : "failed");
    };
    rec.onend = () => {
      if (this.rec !== rec) return;
      if (this.state.phase === "finishing") return this.finish();
      if (this.state.phase !== "listening") return;
      // The browser stopped on its own (a pause, a time limit) while the guest still holds: keep the words.
      this.earlier = join(this.earlier, join(this.finals, this.state.interim));
      this.finals = "";
      this.set({ interim: "", text: this.earlier, speaking: false });
      // Start again, a few times at most and only after a recognition that really listened; else wait for the release.
      if (opened && this.restarts < MAX_RESTARTS) {
        this.restarts++;
        this.listen();
      } else {
        this.rec = null;
      }
    };
    try {
      rec.start();
    } catch {
      this.fail("failed");
    }
  }

  /** Something went wrong: words already heard still go in the box; the line says what failed when it matters. */
  private fail(notice: "denied" | "failed") {
    const text = this.state.text.trim();
    const finishing = this.state.phase === "finishing";
    this.drop();
    if (!text) return this.set({ ...IDLE, notice });
    this.set({ ...IDLE, notice: finishing ? null : "failed" });
    this.o.onDone(text);
  }

  private finish() {
    if (this.state.phase !== "finishing") return;
    const text = this.state.text.trim();
    this.drop();
    this.set({ ...IDLE, notice: text ? null : "nothing" });
    if (text) this.o.onDone(text);
  }

  /** Let go of the recognition without listening to it any more. */
  private drop() {
    if (this.finishTimer !== null) this.o.clearTimer(this.finishTimer);
    this.finishTimer = null;
    const rec = this.rec;
    this.rec = null;
    if (!rec) return;
    try {
      rec.abort();
    } catch {
      /* already ended */
    }
  }
}

/** How far the finger may move from where it went down before the hold counts as cancelled. */
export const SLIDE_AWAY_PX = 64;

/**
 * One finger's hold on the microphone (touch or mouse). Distances are measured from where the finger
 * went down, not from the button: the bar may move while the guest holds (a phone keyboard closing).
 * A second finger is ignored; only the finger that started the hold can end or cancel it.
 */
export class TalkGesture {
  private readonly m: HoldToTalk;
  private id: number | null = null;
  private x = 0;
  private y = 0;

  constructor(machine: HoldToTalk) {
    this.m = machine;
  }

  /** Returns whether this finger now holds the microphone. */
  down(id: number, x: number, y: number): boolean {
    if (this.id !== null) return false;
    this.id = id;
    this.x = x;
    this.y = y;
    this.m.press();
    return true;
  }

  move(id: number, x: number, y: number) {
    if (id !== this.id || this.m.state.phase !== "listening") return;
    if (Math.hypot(x - this.x, y - this.y) > SLIDE_AWAY_PX) {
      this.id = null;
      this.m.cancel();
    }
  }

  up(id: number) {
    if (id !== this.id) return;
    this.id = null;
    this.m.release();
  }

  /** The browser took the finger away (a scroll, a system gesture). */
  interrupted(id: number) {
    if (id !== this.id) return;
    this.id = null;
    if (this.m.state.phase === "listening") this.m.cancel();
  }
}

/** The browser's recognition, where it has one (Chrome, Edge, Safari); none in Firefox. */
export function browserRecognition(): (() => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? () => new Ctor() : null;
}
