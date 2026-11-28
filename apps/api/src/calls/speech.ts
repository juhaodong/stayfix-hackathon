/** Call audio everywhere: 16-bit signed little-endian mono PCM at 24 kHz. */
export const SAMPLE_RATE = 24_000;
/** 80 ms of call audio, the frame size Gradium works in. */
export const FRAME_SAMPLES = 1920;
export const FRAME_BYTES = FRAME_SAMPLES * 2;

export type SttHandlers = {
  /** A transcribed segment starting `startS` seconds into the stream. */
  onText(text: string, startS: number): void;
  /** The segment before ends `stopS` seconds into the stream. */
  onEndText(stopS: number): void;
  /** Semantic VAD every 80 ms: the probability of silence over each horizon, shortest first. */
  onStep(inactivity: number[]): void;
  onFlushed(flushId: number): void;
  onError(error: Error): void;
};

export interface SttStream {
  send(pcm: Buffer): void;
  flush(flushId: number): void;
  close(): void;
}

export type TtsHandlers = {
  onAudio(pcm: Buffer): void;
  /** Everything said so far has been synthesised (after `finish`). */
  onDone(): void;
  onError(error: Error): void;
};

export interface TtsStream {
  say(text: string): void;
  /** No more text: the stream ends once the audio for it has been sent. */
  finish(): void;
  close(): void;
}

export type SttOptions = { keywords?: string[] };

export interface Speech {
  stt(handlers: SttHandlers, options?: SttOptions): SttStream;
  tts(handlers: TtsHandlers): TtsStream;
}
