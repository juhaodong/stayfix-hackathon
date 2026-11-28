// Turns the timeline, the takes' marks and the narration's lengths into the edit's plan, and prepares its files.
//   node demo/video/edit/plan.mjs   → .work/public/* and .work/plan.json
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import qrcode from "qrcode-generator";
import { WORK, within } from "../rec/lib.mjs";
import { at } from "./marks.mjs";
import { timeline, GRID, QR_CODES } from "./timeline.mjs";

const FPS = 30;
const SAY_LEAD = 0.3;
const SAY_TAIL = 0.35;
const PUBLIC = path.join(WORK, "public");
fs.mkdirSync(PUBLIC, { recursive: true });

const voice = JSON.parse(fs.readFileSync(path.join(WORK, "voice", "durations.json"), "utf8"));
const probe = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
const ff = (...args) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { stdio: "inherit" });
const fresh = (out, src) => fs.existsSync(out) && fs.statSync(out).mtimeMs > fs.statSync(src).mtimeMs;

/** Playwright's webm has a variable frame rate: make each used screen a constant 30 fps H.264 file once. */
const videoInfo = new Map();
function video(take, screen) {
  const key = `${take}/${screen}`;
  if (videoInfo.has(key)) return videoInfo.get(key);
  const src = within(path.join(WORK, "takes"), take, "video", `${screen}.webm`);
  const name = `${take}-${screen}.mp4`;
  const out = path.join(PUBLIC, name);
  if (!fresh(out, src)) ff("-i", src, "-vf", "fps=30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-pix_fmt", "yuv420p", "-an", out);
  const [w, h] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", out]).toString().trim().split(",").map(Number);
  const info = { file: name, duration: probe(out), w, h };
  videoInfo.set(key, info);
  return info;
}

function gridClip() {
  const out = path.join(PUBLIC, "grid.mp4");
  if (!GRID.file || !fs.existsSync(GRID.file)) throw new Error("no simulator grid: set VIDEO_GRID to a grid.mp4 from `pnpm simulate all` (apps/simulator/runs/<time>/grid.mp4)");
  if (!fresh(out, GRID.file)) {
    const speed = GRID.speed;
    ff("-ss", String(GRID.from), "-t", String(GRID.seconds * speed), "-i", GRID.file,
      "-vf", `setpts=PTS/${speed},fps=30,scale=-2:1080,pad=1920:1080:(ow-iw)/2:0:color=0x181818`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-an", out);
  }
  return { file: "grid.mp4", duration: probe(out), w: 1920, h: 1080 };
}

const items = [];
const audio = [];
let cursor = 0;
const only = process.env.VIDEO_ONLY?.split(",");
for (const spec of timeline().filter((x) => !only || only.includes(x.say))) {
  const sayLen = spec.say ? voice[spec.say] : 0;
  if (spec.say && sayLen === undefined) throw new Error(`no narration line "${spec.say}"`);
  const extra = (spec.audio ?? []).reduce((end, a) => Math.max(end, a.at + (voice[a.id] ?? 0)), 0);
  const dur = Math.max(spec.min ?? 0, spec.say ? SAY_LEAD + sayLen + SAY_TAIL : 0, extra + SAY_TAIL);
  const frames = Math.round(dur * FPS);
  const panes = (spec.panes ?? []).map((p) => {
    const v = p.grid ? gridClip() : video(...p.src.split("/"));
    const from = Math.max(0, (p.at ? at(p.at) : 0) + (p.offset ?? 0));
    return { kind: p.kind ?? (v.w < 800 ? "phone" : "desk"), file: v.file, from, footage: Math.max(0.1, Math.min(v.duration - from, p.until ? at(p.until) - from : Infinity)), srcW: v.w, srcH: v.h, cam: p.cam ?? [], label: p.label };
  });
  const item = { layout: spec.layout, panes, cap: spec.cap, tag: spec.tag, side: spec.side, words: spec.words };
  if (spec.layout === "qr") {
    item.codes = [];
    for (const [i, c] of QR_CODES.entries()) {
      const img = `qr-${i}.svg`;
      const code = qrcode(0, "M");
      code.addData(c.url);
      code.make();
      fs.writeFileSync(path.join(PUBLIC, img), code.createSvgTag({ cellSize: 10, margin: 1, scalable: true }));
      item.codes.push({ ...c, img });
    }
  }
  const start = Math.round(cursor * FPS);
  items.push({ item, start, frames });
  if (spec.say) audio.push({ file: `voice/${spec.say}.wav`, start: start + Math.round(SAY_LEAD * FPS), frames: Math.ceil(sayLen * FPS) + 2 });
  for (const a of spec.audio ?? []) if (voice[a.id]) audio.push({ file: `voice/${a.id}.wav`, start: start + Math.round(a.at * FPS), frames: Math.ceil(voice[a.id] * FPS) + 2, volume: a.volume });
  cursor += dur;
}

fs.rmSync(path.join(PUBLIC, "voice"), { recursive: true, force: true });
fs.cpSync(path.join(WORK, "voice"), path.join(PUBLIC, "voice"), { recursive: true, filter: (s) => !s.includes(".cache") });
const plan = { fps: FPS, total: Math.round(cursor * FPS), items, audio };
fs.writeFileSync(path.join(WORK, "plan.json"), JSON.stringify({ plan }, null, 1));
console.log(`plan: ${items.length} items, ${cursor.toFixed(1)} s`);
