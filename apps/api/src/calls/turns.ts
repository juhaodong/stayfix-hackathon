/** Silence probability on the longest VAD horizon above which a step counts as quiet. */
export const QUIET = 0.5;
/** Quiet steps in a row (80 ms each) that end a turn. */
export const QUIET_STEPS = 3;
/** Words of a speaker's unfinished turn that interrupt Fixie. */
export const BARGE_IN_WORDS = 2;

export type Segment = { text: string; startS: number; stopS: number | null };

/**
 * One speaker's turns from their STT stream: segments collect until the VAD says they have
 * stopped, then the caller flushes and, on `flushed`, takes the finished utterance.
 */
export class Turns {
  private segments: Segment[] = [];
  private quietSteps = 0;
  private flushing = false;

  text(text: string, startS: number) {
    if (!text.trim()) return;
    this.segments.push({ text: text.trim(), startS, stopS: null });
    this.quietSteps = 0;
  }

  endText(stopS: number) {
    const last = this.segments.at(-1);
    if (last && last.stopS === null) last.stopS = stopS;
  }

  /** True once per turn: the moment to send `flush`. */
  step(inactivity: number[]): boolean {
    const longest = inactivity.at(-1) ?? 0;
    this.quietSteps = longest > QUIET ? this.quietSteps + 1 : 0;
    if (this.flushing || this.quietSteps < QUIET_STEPS || !this.segments.length) return false;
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
    if (!done.length) return null;
    const last = done.at(-1)!;
    return { text: done.map((s) => s.text).join(" "), startS: done[0]!.startS, stopS: last.stopS ?? last.startS };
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
