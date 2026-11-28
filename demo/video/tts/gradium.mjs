// Speaks lines with Gradium TTS into 24 kHz mono WAV files, cached by voice + text.
//   node demo/video/tts/gradium.mjs <lines.json> <out dir>
// lines.json: { "<id>": { "voice": "<voice uid>", "text": "..." } | "text" (narrator voice) }
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { within } from "../rec/lib.mjs";

export const VOICES = {
  narrator: process.env.VIDEO_NARRATOR_VOICE || "POBHtemksfWQbng0", // Garrett, en-us
  fixie: process.env.GRADIUM_VOICE_ID || "vjFyp2BcCyTlUmYb", // Everly, the voice Fixie has on calls
  guest: "MsHBgVs7A2gIyIaY", // Tamsin, en-gb
};

const RATE = 24_000;
const host = process.env.GRADIUM_HOST || "api.gradium.ai";

function keyFromEnv() {
  if (process.env.GRADIUM_API_KEY) return process.env.GRADIUM_API_KEY;
  throw new Error("GRADIUM_API_KEY is not set (stack.sh and render.sh load it from the repo's .env)");
}

export function wav(pcm, rate = RATE) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export function speak(text, voiceId, apiKey = keyFromEnv()) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://${host}/api/speech/tts`, { headers: { "x-api-key": apiKey } });
    const chunks = [];
    const timer = setTimeout(() => { ws.close(); reject(new Error("gradium: no answer in 60 s")); }, 60_000);
    ws.onopen = () => ws.send(JSON.stringify({ type: "setup", model_name: "default", voice_id: voiceId, output_format: "pcm_24000" }));
    ws.onerror = (e) => { clearTimeout(timer); reject(new Error(`gradium: ${e.message ?? "socket error"}`)); };
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === "ready") {
        ws.send(JSON.stringify({ type: "text", text }));
        ws.send(JSON.stringify({ type: "end_of_stream" }));
      } else if (m.type === "audio") chunks.push(Buffer.from(m.audio, "base64"));
      else if (m.type === "error") { clearTimeout(timer); ws.close(); reject(new Error(`gradium: ${m.message}`)); }
      else if (m.type === "end_of_stream") { clearTimeout(timer); ws.close(); resolve(Buffer.concat(chunks)); }
    };
  });
}

/** Trims leading and trailing near-silence (16-bit PCM) so lines can be placed exactly. */
function trim(pcm, threshold = 400) {
  const n = pcm.length / 2;
  let a = 0, b = n - 1;
  while (a < n && Math.abs(pcm.readInt16LE(a * 2)) < threshold) a++;
  while (b > a && Math.abs(pcm.readInt16LE(b * 2)) < threshold) b--;
  const pad = Math.round(RATE * 0.03);
  return pcm.subarray(Math.max(0, a - pad) * 2, Math.min(n, b + pad) * 2);
}

export async function speakAll(lines, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const cacheDir = path.join(outDir, ".cache");
  fs.mkdirSync(cacheDir, { recursive: true });
  const durations = {};
  const todo = Object.entries(lines);
  let spoken = 0;
  await Promise.all(Array.from({ length: 2 }, async () => {
    for (let item = todo.shift(); item; item = todo.shift()) {
      const [id, line] = item;
      const { text, voice } = typeof line === "string" ? { text: line, voice: VOICES.narrator } : { voice: VOICES.narrator, ...line };
      const voiceId = VOICES[voice] ?? voice;
      const hash = createHash("sha256").update(`${voiceId}\n${text}`).digest("hex").slice(0, 16);
      const cached = within(cacheDir, `${hash}.pcm`);
      if (!fs.existsSync(cached)) {
        let pcm;
        for (let attempt = 1; ; attempt++) {
          try { pcm = await speak(text, voiceId); break; } catch (e) { if (attempt >= 3) throw e; await new Promise((r) => setTimeout(r, 1500 * attempt)); }
        }
        fs.writeFileSync(cached, trim(pcm));
        spoken++;
      }
      const pcm = fs.readFileSync(cached);
      fs.writeFileSync(within(outDir, `${id}.wav`), wav(pcm));
      durations[id] = +(pcm.length / 2 / RATE).toFixed(3);
    }
  }));
  const sorted = Object.fromEntries(Object.keys(lines).map((k) => [k, durations[k]]));
  fs.writeFileSync(path.join(outDir, "durations.json"), JSON.stringify(sorted, null, 1));
  return { durations: sorted, spoken };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, out] = process.argv.slice(2);
  const lines = JSON.parse(fs.readFileSync(file, "utf8"));
  const { durations, spoken } = await speakAll(lines, out);
  const total = Object.values(durations).reduce((a, b) => a + b, 0);
  console.log(`${Object.keys(durations).length} lines (${spoken} new), ${total.toFixed(1)} s of speech`);
}
