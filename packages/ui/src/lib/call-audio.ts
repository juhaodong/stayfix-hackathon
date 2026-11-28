/**
 * The browser side of a call socket: the microphone goes out as 16-bit mono PCM at `rate`
 * (binary frames of 80 ms), binary frames coming in are played in order, text frames are handed
 * to `onText`. The page parses them; this module knows nothing of the protocol's messages.
 */

const CAPTURE_WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.rate = options.processorOptions.rate;
    this.frame = options.processorOptions.frame;
    this.step = sampleRate / this.rate;
    this.pos = 0;
    this.out = new Int16Array(this.frame);
    this.n = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    while (this.pos < input.length) {
      const i = Math.floor(this.pos);
      const f = this.pos - i;
      const a = input[i];
      const b = i + 1 < input.length ? input[i + 1] : a;
      const s = Math.max(-1, Math.min(1, a + (b - a) * f));
      this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.frame) {
        this.port.postMessage(this.out.buffer, [this.out.buffer]);
        this.out = new Int16Array(this.frame);
        this.n = 0;
      }
      this.pos += this.step;
    }
    this.pos -= input.length;
    return true;
  }
}
registerProcessor("stayfix-capture", Capture);
`;

export type CallLineOptions = {
  url: string;
  rate: number;
  onText: (text: string) => void;
  onClose: (code: number) => void;
  /** Start without the microphone (a colleague watching); `startMic()` turns it on. */
  listenOnly?: boolean;
};

export type MicProblem = "denied" | "unavailable";

export class CallLine {
  private ctx: AudioContext | null = null;
  private ws: WebSocket | null = null;
  private mic: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private nextAt = 0;
  private readonly playing = new Set<AudioBufferSourceNode>();
  private closed = false;

  /** Construct it in the click that starts the call: browsers let audio play only after a gesture. */
  constructor(private readonly options: CallLineOptions) {
    if (!options.listenOnly) this.audio();
  }

  /** Connects the socket (a guest after the microphone is on, so a refused microphone starts no call). */
  open() {
    if (this.ws || this.closed) return;
    const ws = new WebSocket(this.options.url);
    ws.binaryType = "arraybuffer";
    ws.onmessage = (e) => {
      if (typeof e.data === "string") this.options.onText(e.data);
      else this.play(e.data as ArrayBuffer);
    };
    ws.onclose = (e) => {
      this.stop();
      this.options.onClose(e.code);
    };
    this.ws = ws;
  }

  private audio(): AudioContext {
    this.ctx ??= new AudioContext();
    void this.ctx.resume();
    return this.ctx;
  }

  /** Opens the microphone and starts sending it; resolves with a problem instead of throwing. Call it from a click. */
  async startMic(): Promise<MicProblem | null> {
    if (this.mic || this.closed) return null;
    const ctx = this.audio();
    try {
      this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      return e instanceof DOMException && e.name === "NotAllowedError" ? "denied" : "unavailable";
    }
    if (this.closed) {
      this.mic.getTracks().forEach((t) => t.stop());
      return null;
    }
    const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: "text/javascript" }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    this.node = new AudioWorkletNode(ctx, "stayfix-capture", { processorOptions: { rate: this.options.rate, frame: (this.options.rate * 80) / 1000 } });
    this.node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(e.data);
    };
    ctx.createMediaStreamSource(this.mic).connect(this.node);
    return null;
  }

  /** Muted, the microphone sends silence: the other side still hears the pause. */
  setMuted(muted: boolean) {
    this.mic?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  }

  send(message: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  /** Drops every sound not yet heard. */
  clear() {
    for (const s of this.playing) s.stop();
    this.playing.clear();
    this.nextAt = 0;
  }

  close() {
    this.stop();
    if (this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) this.ws.close(1000);
  }

  private play(data: ArrayBuffer) {
    if (this.closed || data.byteLength < 2) return;
    const ctx = this.audio();
    const pcm = new Int16Array(data, 0, Math.floor(data.byteLength / 2));
    const buffer = ctx.createBuffer(1, pcm.length, this.options.rate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i]! / 0x8000;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.05, this.nextAt);
    source.start(at);
    this.nextAt = at + buffer.duration;
    this.playing.add(source);
    source.onended = () => this.playing.delete(source);
  }

  private stop() {
    if (this.closed) return;
    this.closed = true;
    this.clear();
    this.node?.disconnect();
    this.mic?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
  }
}

/** The socket URL for an api base (`http://…` → `ws://…`). */
export function callSocketUrl(apiUrl: string, path: string, query: Record<string, string>) {
  const url = new URL(path, apiUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return url.toString();
}
