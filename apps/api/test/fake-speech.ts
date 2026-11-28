import type { Speech, SttHandlers, SttOptions, SttStream, TtsHandlers, TtsStream } from "../src/calls/speech.js";

export class FakeStt implements SttStream {
  readonly audio: Buffer[] = [];
  readonly flushes: number[] = [];
  closed = false;
  constructor(
    readonly h: SttHandlers,
    readonly options: SttOptions,
  ) {}
  send(pcm: Buffer) {
    this.audio.push(pcm);
  }
  flush(id: number) {
    this.flushes.push(id);
  }
  close() {
    this.closed = true;
  }
  /** The speaker says `text` and stops: segments, quiet VAD steps, then the server's `flushed`. */
  say(text: string, startS = 0, stopS = startS + 1) {
    this.h.onText(text, startS);
    this.h.onEndText(stopS);
    for (let i = 0; i < 3; i++) this.h.onStep([0.9, 0.9, 0.9, 0.9]);
    this.h.onFlushed(this.flushes.at(-1) ?? 0);
  }
}

export class FakeTts implements TtsStream {
  readonly said: string[] = [];
  finished = false;
  closed = false;
  constructor(readonly h: TtsHandlers) {}
  say(text: string) {
    this.said.push(text.trim());
  }
  finish() {
    this.finished = true;
  }
  close() {
    this.closed = true;
  }
  play(pcm = Buffer.from([1, 2, 3, 4])) {
    this.h.onAudio(pcm);
  }
  done() {
    this.h.onDone();
  }
}

export class FakeSpeech implements Speech {
  readonly stts: FakeStt[] = [];
  readonly ttss: FakeTts[] = [];
  stt(h: SttHandlers, options: SttOptions = {}) {
    const s = new FakeStt(h, options);
    this.stts.push(s);
    return s;
  }
  tts(h: TtsHandlers) {
    const t = new FakeTts(h);
    this.ttss.push(t);
    return t;
  }
  /** The TTS stream Fixie is speaking on now: the last one given text and not closed. */
  speaking(): FakeTts | undefined {
    return [...this.ttss].reverse().find((t) => t.said.length && !t.closed);
  }
}
