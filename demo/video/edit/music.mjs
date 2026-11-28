// An original, quiet music bed with a pulse: soft kick, hats, moving bass, plucked arpeggio, pad.
//   node demo/video/edit/music.mjs <out.wav> <seconds> [bpm]
import fs from "node:fs";

const SR = 44100;
const [out, secondsArg, bpmArg] = process.argv.slice(2);
const duration = Number(secondsArg);
const bpm = Number(bpmArg || 100);
const n = Math.ceil(SR * duration);
const L = new Float32Array(n);
const R = new Float32Array(n);
const beat = 60 / bpm;
const bar = 4 * beat;
// vi – IV – I – V in C, one bar each: [bass root, chord tones]
const PROGRESSION = [[45, [57, 60, 64, 69]], [41, [57, 60, 65, 69]], [36, [55, 60, 64, 67]], [43, [55, 59, 62, 67]]];
const INTRO_BARS = 2;

let seed = 11;
const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const gauss = () => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

function place(sig, start, pan = 0.5, gain = 1) {
  const i0 = Math.floor(start * SR);
  const gl = Math.cos((pan * Math.PI) / 2) * gain;
  const gr = Math.sin((pan * Math.PI) / 2) * gain;
  for (let i = 0; i < sig.length && i0 + i < n; i++) { L[i0 + i] += sig[i] * gl; R[i0 + i] += sig[i] * gr; }
}

function tone(freq, length, partials, attack, decay) {
  const len = Math.floor(length * SR);
  const s = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    let v = 0;
    for (const [k, a] of partials) if (freq * k < SR / 2) v += a * Math.sin(2 * Math.PI * freq * k * t);
    s[i] = v * Math.min(1, t / attack) * Math.exp(-t / decay) * Math.min(1, (length - t) / 0.03);
  }
  return s;
}

function kick() {
  const len = Math.floor(0.4 * SR);
  const s = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (46 + 60 * Math.exp(-t / 0.03))) / SR;
    s[i] = Math.sin(phase) * Math.exp(-t / 0.14) + 0.15 * gauss() * Math.exp(-t / 0.003);
  }
  return s;
}

function noiseHit(length, decay, cutoff) {
  const len = Math.floor(length * SR);
  const s = new Float32Array(len);
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / SR);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const x = gauss();
    lp += a * (x - lp);
    s[i] = (x - lp) * Math.exp(-i / SR / decay);
  }
  return s;
}

const KICK = kick();
const HAT = noiseHit(0.07, 0.016, 7000);
const SHAKER = noiseHit(0.12, 0.04, 5000);
const pump = new Float32Array(n).fill(1);

const bars = Math.ceil(duration / bar);
for (let b = 0; b < bars; b++) {
  const t0 = b * bar;
  const [root, chord] = PROGRESSION[b % PROGRESSION.length];
  const full = b >= INTRO_BARS;
  for (const note of chord) place(tone(hz(note), bar + 0.5, [[1, 1], [2, 0.15], [3, 0.05]], 0.4, 3.5), t0, 0.3 + 0.4 * random(), 0.03);
  const arp = [0, 1, 2, 3, 2, 1, 2, 3].map((i) => chord[i] + 12);
  arp.forEach((note, s) => place(tone(hz(note), 0.45, [[1, 1], [2, 0.3], [3, 0.1]], 0.004, 0.14), t0 + (s * beat) / 2, s % 2 ? 0.35 : 0.65, 0.04 * (s % 2 ? 0.7 : 1)));
  if (!full) continue;
  [0, 0, 12, 0, 7, 0, 12, 7].forEach((step, s) => place(tone(hz(root - 12 + step), beat / 2, [[1, 1], [2, 0.45], [3, 0.2]], 0.006, 0.16), t0 + (s * beat) / 2, 0.5, 0.1));
  for (let q = 0; q < 4; q++) {
    const tq = t0 + q * beat;
    place(KICK, tq, 0.5, 0.32);
    const i0 = Math.floor(tq * SR);
    for (let i = 0; i < 0.28 * SR && i0 + i < n; i++) pump[i0 + i] = Math.min(pump[i0 + i], 1 - 0.35 * Math.exp(-i / SR / 0.09));
    place(HAT, tq + beat / 2, 0.62, 0.05);
    if (q % 2 === 1) place(SHAKER, tq, 0.45, 0.05);
  }
}

let peak = 0;
const fadeIn = SR * 1.0;
const fadeOut = SR * 4.0;
for (let i = 0; i < n; i++) {
  const env = Math.min(1, i / fadeIn, (n - i) / fadeOut);
  L[i] = (Math.tanh(L[i] * pump[i] * 1.5) / 1.5) * env;
  R[i] = (Math.tanh(R[i] * pump[i] * 1.5) / 1.5) * env;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const pcm = Buffer.alloc(n * 4);
for (let i = 0; i < n; i++) {
  pcm.writeInt16LE(Math.round((L[i] / peak) * 0.8 * 32767), i * 4);
  pcm.writeInt16LE(Math.round((R[i] / peak) * 0.8 * 32767), i * 4 + 2);
}
const h = Buffer.alloc(44);
h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(SR, 24);
h.writeUInt32LE(SR * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
fs.writeFileSync(out, Buffer.concat([h, pcm]));
