/** Silence probability on the turn's VAD horizon above which a step counts as quiet. */
export const QUIET = 0.5;
/** The VAD horizon that ends a turn: Gradium sends 0.5 s, 1 s, 2 s and 3 s; 2 s does not wait for the slowest. */
export const TURN_HORIZON = 2;
/** Quiet steps in a row (80 ms each) that end a turn. */
export const QUIET_STEPS = 3;
/** Steps without a new word (80 ms each) that end a turn whatever the VAD says. */
export const WORDLESS_STEPS = 20;
/** Words of a speaker's unfinished turn that interrupt Fixie. */
export const BARGE_IN_WORDS = 2;

/** Fixie's name as speech recognition writes it ("fixie", "Fixi", "fixy"). */
const FIXIE = /\bfix(?:ie|i|y)\b/gi;

/**
 * A segment's `start_s` is where the word before it stopped, so a turn's first word after a pause
 * "starts" at the end of the previous turn: its start is estimated back from its stop instead.
 */
function firstWordStart(s: Segment): number {
  if (s.stopS === null) return s.startS;
  const spoken = Math.min(0.8, Math.max(0.2, s.text.length * 0.08));
  return Math.max(s.startS, s.stopS - spoken);
}

export type Segment = { text: string; startS: number; stopS: number | null };

/**
 * One speaker's turns from their STT stream: segments collect until the VAD says they have
 * stopped, then the caller flushes and, on `flushed`, takes the finished utterance.
 */
export class Turns {
  private segments: Segment[] = [];
  private quietSteps = 0;
  private wordless = 0;
  private flushing = false;

  text(text: string, startS: number) {
    if (!text.trim()) return;
    this.segments.push({ text: text.trim(), startS, stopS: null });
    this.quietSteps = 0;
    this.wordless = 0;
  }

  endText(stopS: number) {
    const last = this.segments.at(-1);
    if (last && last.stopS === null) last.stopS = stopS;
  }

  /** True once per turn: the moment to send `flush`. */
  step(inactivity: number[]): boolean {
    const quiet = inactivity[TURN_HORIZON] ?? inactivity.at(-1) ?? 0;
    this.quietSteps = quiet > QUIET ? this.quietSteps + 1 : 0;
    this.wordless += 1;
    if (this.flushing || !this.segments.length) return false;
    if (this.quietSteps < QUIET_STEPS && this.wordless < WORDLESS_STEPS) return false;
    this.flushing = true;
    return true;
  }

  /** The unfinished turn's words so far. */
  peek(): string {
    return this.segments.map((s) => s.text).join(" ");
  }

  words(): number {
    return this.segments.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0);
  }

  /** The finished utterance, or null when nothing was said; the next turn starts empty. */
  take(): { text: string; startS: number; stopS: number } | null {
    const done = this.segments;
    this.segments = [];
    this.flushing = false;
    this.quietSteps = 0;
    this.wordless = 0;
    if (!done.length) return null;
    const last = done.at(-1)!;
    const text = done.map((s) => s.text).join(" ").replace(FIXIE, "Fixie");
    return { text, startS: firstWordStart(done[0]!), stopS: last.stopS ?? last.startS };
  }
}

const SENTENCE_END = /[.!?…](?=\s|$)/;

/** Cuts a reply streamed in arbitrary pieces into phrases TTS can say with natural prosody. */
export class Phrases {
  private buffer = "";

  push(piece: string): string[] {
    this.buffer += piece;
    const out: string[] = [];
    for (;;) {
      const cut = this.cut();
      if (cut === null) return out;
      const phrase = this.buffer.slice(0, cut).trim();
      this.buffer = this.buffer.slice(cut);
      if (phrase) out.push(phrase);
    }
  }

  end(): string | null {
    const rest = this.buffer.trim();
    this.buffer = "";
    return rest || null;
  }

  private cut(): number | null {
    const end = SENTENCE_END.exec(this.buffer);
    if (end && end.index + 1 < this.buffer.length) return end.index + 1;
    if (this.buffer.length <= 80) return null;
    const space = this.buffer.lastIndexOf(" ", 80);
    return space > 0 ? space + 1 : null;
  }
}
