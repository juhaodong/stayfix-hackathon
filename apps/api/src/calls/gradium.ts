import WebSocket from "ws";
import type { Speech, SttHandlers, SttStream, TtsHandlers, TtsStream } from "./speech.js";

export type GradiumConfig = { apiKey: string; host: string; voiceId: string; language: string; delayInFrames: number };

type ServerMessage = { type: string; [k: string]: unknown };

/** A session that is not ready by then has failed: the call ends instead of waiting in silence. */
const READY_WITHIN_MS = 10_000;

/** One Gradium WebSocket: messages sent before `ready` wait for it, as the protocol requires. */
class Session {
  private readonly ws: WebSocket;
  private readonly pending: string[] = [];
  private ready = false;
  private closed = false;
  private readonly readyTimer: ReturnType<typeof setTimeout>;

  constructor(
    url: string,
    apiKey: string,
    setup: object,
    private readonly onMessage: (m: ServerMessage) => void,
    private readonly onError: (e: Error) => void,
  ) {
    this.ws = new WebSocket(url, { headers: { "x-api-key": apiKey } });
    this.readyTimer = setTimeout(() => this.fail(new Error("gradium: not ready in time")), READY_WITHIN_MS);
    this.ws.on("open", () => this.ws.send(JSON.stringify({ type: "setup", ...setup })));
    this.ws.on("message", (data) => this.receive(data.toString()));
    this.ws.on("error", (e) => this.fail(e instanceof Error ? e : new Error(String(e))));
    this.ws.on("close", (code, reason) => {
      if (!this.closed && code !== 1000) this.fail(new Error(`gradium closed ${code} ${reason.toString()}`));
      this.closed = true;
    });
  }

  private receive(raw: string) {
    let m: ServerMessage;
    try {
      m = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    if (m.type === "ready") {
      this.ready = true;
      clearTimeout(this.readyTimer);
      for (const p of this.pending.splice(0)) this.ws.send(p);
      return;
    }
    if (m.type === "error") return this.fail(new Error(`gradium: ${String(m.message ?? "error")}`));
    this.onMessage(m);
  }

  private fail(e: Error) {
    if (this.closed) return;
    this.close();
    this.onError(e);
  }

  send(message: object) {
    if (this.closed) return;
    const raw = JSON.stringify(message);
    if (this.ready && this.ws.readyState === WebSocket.OPEN) this.ws.send(raw);
    else this.pending.push(raw);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.readyTimer);
    if (this.ws.readyState === WebSocket.CONNECTING) this.ws.once("open", () => this.ws.close(1000));
    else this.ws.close(1000);
  }
}

export class GradiumSpeech implements Speech {
  constructor(private readonly config: GradiumConfig) {}

  private url(path: string) {
    return `wss://${this.config.host}/api/speech/${path}`;
  }

  stt(h: SttHandlers): SttStream {
    const { language, delayInFrames } = this.config;
    const session = new Session(
      this.url("asr"),
      this.config.apiKey,
      { model_name: "default", input_format: "pcm_24000", json_config: { language, delay_in_frames: delayInFrames } },
      (m) => {
        if (m.type === "text") h.onText(String(m.text ?? ""), Number(m.start_s ?? 0));
        else if (m.type === "end_text") h.onEndText(Number(m.stop_s ?? 0));
        else if (m.type === "step") h.onStep(((m.vad as { inactivity_prob: number }[] | undefined) ?? []).map((v) => v.inactivity_prob));
        else if (m.type === "flushed") h.onFlushed(Number(m.flush_id ?? 0));
      },
      h.onError,
    );
    return {
      send: (pcm) => session.send({ type: "audio", audio: pcm.toString("base64") }),
      flush: (flushId) => session.send({ type: "flush", flush_id: flushId }),
      close: () => session.close(),
    };
  }

  tts(h: TtsHandlers): TtsStream {
    const session = new Session(
      this.url("tts"),
      this.config.apiKey,
      { model_name: "default", voice_id: this.config.voiceId, output_format: "pcm_24000" },
      (m) => {
        if (m.type === "audio") h.onAudio(Buffer.from(String(m.audio ?? ""), "base64"));
        else if (m.type === "end_of_stream") {
          session.close();
          h.onDone();
        }
      },
      h.onError,
    );
    return {
      say: (text) => session.send({ type: "text", text }),
      finish: () => session.send({ type: "end_of_stream" }),
      close: () => session.close(),
    };
  }
}
