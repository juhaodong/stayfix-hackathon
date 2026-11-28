// The "using the product" cut: each script shot is one continuous take, only sped up, never cut.
//   node demo/video/edit/live.mjs   → .work/live-public/* and .work/live-plan.json (render: render-live.sh)
// A take starts just before its first action and ends just after its last (where a take begins is a choice;
// nothing inside is removed). The call plays at 1×; attention moments (clicks, typing, reading) and waits
// share what is left, waits at most 3× faster than attention and never above MAX_SPEED.
// A virtual camera follows whichever screen is being used and pulls back to show the screens in sync.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import qrcode from "qrcode-generator";
import { ROOT, WORK, within } from "../rec/lib.mjs";

const FPS = 30;
const MAX_SPEED = 8;
const SHOTS_DIR = path.join(ROOT, "out", "shots");
const PUBLIC = path.join(WORK, "live-public");
fs.mkdirSync(PUBLIC, { recursive: true });
const voice = JSON.parse(fs.readFileSync(path.join(WORK, "voice-live", "durations.json"), "utf8"));
const probe = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());
const size = (f) => execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", f]).toString().trim().split(",").map(Number);

const KOWALCZYK = "b70fe5232d0d2703da973a5d";
const CODES = [
  { label: "Guest app", url: "https://stayfix-guest.vercel.app", shown: "stayfix-guest.vercel.app" },
  { label: "Ops console", url: "https://stayfix-ops.vercel.app", shown: "stayfix-ops.vercel.app" },
  { label: "Owner portal", url: "https://stayfix-owner.vercel.app", shown: "stayfix-owner.vercel.app" },
  { label: "Field app", url: `https://stayfix-field.vercel.app/?staff=${KOWALCZYK}`, shown: "stayfix-field.vercel.app" },
];

/** Where each screen sits on the 1920×1080 frame, per layout: [screen, x, y (0: centred), width]. */
const LAYOUTS = {
  desk: [["ops", 48, 27, 1824]],
  "phone+desk": [["guest", 64, 84, 444], ["ops", 548, 0, 1308]],
  "desk+phone": [["ops", 56, 0, 1308], ["field", 1412, 84, 444]],
  three: [["guest", 40, 108, 412], ["ops", 488, 0, 944], ["field", 1468, 108, 412]],
};

/**
 * The film, shot by shot (demo/SCRIPT.md). Product shots name their take, the length on screen, and the
 * narration lines with the mark each one starts at (or ends just before, for the call).
 */
const FILM = [
  { kind: "title", seconds: 5.9, words: ["Transparency.", "Clarity.", "Context."], say: [{ id: "title", at: 0 }] },
  { kind: "product", take: "s2-context", seconds: 11, layout: "desk", say: [{ id: "context", mark: "#start", offset: 0.3 }] },
  { kind: "product", take: "s3-guest", seconds: 42, layout: "phone+desk", say: [
    { id: "arrive", mark: "#start", offset: 0.2 },
    { id: "call", before: "#call-start" },
    { id: "boiler", mark: "#beat-03-boiler", offset: 0.2 },
    { id: "handover", mark: "#beat-04-handover", offset: 0.2 },
  ] },
  { kind: "product", take: "s4-ops", seconds: 10.5, layout: "desk+phone", say: [
    { id: "ops", mark: "#start", offset: 0.2 },
    { id: "accept", mark: "#beat-06-accept", offset: 0.4 },
  ] },
  { kind: "product", take: "s5-updates", seconds: 24.1, layout: "three", say: [
    { id: "updates", mark: "#start", offset: 0.2 },
    { id: "hold", mark: "[click] on hold", offset: 0.2 },
    { id: "refund", mark: "#beat-08-refund", offset: 0.4 },
  ] },
  { kind: "product", take: "s6-design", seconds: 10, layout: "desk", say: [
    { id: "design", mark: "#start", offset: 0.2 },
    { id: "playbooks", mark: "#playbooks", offset: 0.3 },
  ] },
  { kind: "clip", file: path.join(ROOT, "out", "assets", "parallel-tests.mp4"), say: [{ id: "tests", at: 0.3 }] },
  { kind: "qr", seconds: 5.5, say: [{ id: "now", at: 0.3 }] },
];

const LABELS = { guest: "Guest app", ops: "Ops console", field: "Field app" };
const marksOf = (take) => JSON.parse(fs.readFileSync(within(SHOTS_DIR, take, "marks.json"), "utf8"));
const isAction = (m) => m.label.startsWith("[click]") || m.label.startsWith("[type start]") || m.label === "#read";

/** The part of the take the shot plays: from just before the first action to just after the last thing marked. */
function windowOf(marks, length) {
  const actions = marks.filter(isAction);
  const last = marks.filter((m) => m.label !== "#end").at(-1);
  return { from: Math.max(0, (actions[0]?.wall ?? 0) - 1.2), to: Math.min(length, Math.max(last?.wall ?? length, actions.at(-1)?.wall ?? 0) + 2.5) };
}

/** Speeds over the window: pieces {from, to, speed}. */
function speedMap(marks, win, seconds) {
  const fixed = [];
  const call = { from: marks.find((m) => m.label === "#call-start")?.wall, to: marks.find((m) => m.label === "#call-end")?.wall };
  const audio = marks.find((m) => m.label === "#call-audio");
  if (call.from !== undefined) fixed.push([Math.min(call.from, audio?.at ?? call.from) - 0.3, call.to + 0.6, "call"]);
  for (const s of marks.filter((m) => m.label.startsWith("[type start]"))) {
    const e = marks.find((m) => m.screen === s.screen && m.label.startsWith("[type end]") && m.wall >= s.wall);
    if (e) fixed.push([s.wall, e.wall, "look"]);
  }
  for (const c of marks.filter((m) => m.label.startsWith("[click]"))) fixed.push([c.wall - 0.6, c.wall + 1.0, "look"]);
  for (const r of marks.filter((m) => m.label === "#read")) {
    const e = marks.find((m) => m.label === "#read-end" && m.wall >= r.wall);
    if (e) fixed.push([r.wall, e.wall, "look"]);
  }
  const cuts = [...new Set([win.from, win.to, ...fixed.flatMap(([a, b]) => [a, b]).filter((x) => x > win.from && x < win.to)])].sort((x, y) => x - y);
  let pieces = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    if (b - a < 1e-3) continue;
    const mid = (a + b) / 2;
    const kinds = fixed.filter(([x, y]) => mid >= x && mid <= y).map(([, , k]) => k);
    pieces.push({ from: a, to: b, kind: kinds.includes("call") ? "call" : kinds.length ? "look" : "wait" });
  }
  // Short stretches take their neighbour's pace, so the speed doesn't flicker.
  const joined = [];
  for (const p of pieces) {
    const last = joined.at(-1);
    if (last && (last.kind === p.kind || (p.kind !== "call" && last.kind !== "call" && p.to - p.from < 1.5))) last.to = p.to;
    else joined.push({ ...p });
  }
  pieces = joined;
  const len = (k) => pieces.filter((p) => p.kind === k).reduce((n, p) => n + p.to - p.from, 0);
  const room = Math.max(1, seconds - len("call"));
  // Waits at 3A but never above MAX_SPEED; A itself at most MAX_SPEED (the shot then runs longer than asked).
  let a = (len("look") + len("wait") / 3) / room;
  if (3 * a > MAX_SPEED) a = len("look") / Math.max(0.5, room - len("wait") / MAX_SPEED);
  a = Math.min(MAX_SPEED, Math.max(1, a));
  const speedOf = (k) => (k === "call" ? 1 : k === "look" ? a : Math.min(MAX_SPEED, Math.max(a, 3 * a)));
  const merged = [];
  for (const p of pieces) {
    const sp = speedOf(p.kind);
    const last = merged.at(-1);
    if (last && last.speed === sp) last.to = p.to;
    else merged.push({ from: p.from, to: p.to, speed: sp });
  }
  return merged;
}

/** Camera targets over source time: the screen being used; the whole layout at the start, at each beat and on the call. */
function cameraPlan(marks, win, screens) {
  const keys = [{ at: win.from, target: "all" }];
  const push = (at, target) => {
    const last = keys.at(-1);
    if (last.target === target) return;
    if (at - last.at < 3) {
      if (target !== "all" && last.target !== "all" && keys.length > 1) last.target = target;
      return;
    }
    keys.push({ at, target });
  };
  const events = marks.filter((m) => (isAction(m) || m.label.startsWith("#beat-") || m.label === "#call-start") && m.wall >= win.from && m.wall <= win.to);
  for (const m of events) {
    if (m.label.startsWith("#beat-")) push(m.wall, "all");
    else if (m.label === "#call-start") push(m.wall + 4, "all");
    else if (screens.includes(m.screen)) push(Math.max(win.from + 1.5, m.wall - 0.8), m.screen);
  }
  return keys;
}

const shots = [];
const audio = [];
let cursor = 0;
for (const spec of FILM) {
  let frames;
  let shot;
  let toOut = () => 0;
  if (spec.kind === "product") {
    const marks = marksOf(spec.take);
    const layout = LAYOUTS[spec.layout];
    const screens = layout.map(([s]) => s);
    const files = Object.fromEntries(screens.map((s) => [s, `${spec.take}.${s}.mp4`]));
    for (const s of screens) fs.copyFileSync(within(SHOTS_DIR, spec.take, files[s]), path.join(PUBLIC, files[s]));
    const length = probe(path.join(PUBLIC, files[screens[0]]));
    const win = windowOf(marks, length);
    const map = speedMap(marks, win, spec.seconds);
    let out = 0;
    const segments = map.map((p) => {
      const f = Math.max(1, Math.round(((p.to - p.from) / p.speed) * FPS));
      const seg = { srcStart: p.from, srcEnd: p.to, outStart: out, frames: f, speed: p.speed };
      out += f;
      return seg;
    });
    frames = out;
    toOut = (src) => {
      const s = segments.find((x) => src < x.srcEnd) ?? segments.at(-1);
      return s.outStart / FPS + (Math.max(src, s.srcStart) - s.srcStart) / s.speed;
    };
    const panes = layout.map(([s, x, y0, w]) => {
      const [sw, sh] = size(path.join(PUBLIC, files[s]));
      const h = Math.round((w / sw) * sh);
      const y = y0 || Math.round((1080 - h) / 2) + (layout.length > 1 ? 18 : 0);
      return { screen: s, file: files[s], kind: sw < 1000 ? "phone" : "desk", srcW: sw, srcH: sh, x, y, w, h, label: layout.length > 1 ? LABELS[s] : undefined };
    });
    const camera = layout.length > 1
      ? cameraPlan(marks, win, screens).map((k) => {
          const at = Math.round(toOut(k.at) * FPS);
          if (k.target === "all") return { at, cx: 960, cy: 540, zoom: 1 };
          const p = panes.find((x) => x.screen === k.target);
          const zoom = Math.min(2.4, 1020 / (p.h + 30), 1860 / (p.w + 30));
          return { at, cx: p.x + p.w / 2, cy: p.y + p.h / 2 - 12, zoom };
        })
      : [];
    // The whole layout shows the screens in sync; after two seconds the camera moves on to the next screen in use.
    for (let i = 0; i < camera.length - 1; i++) {
      const [k, next] = [camera[i], camera[i + 1]];
      const target = camera.slice(i + 1).find((c) => c.zoom !== 1);
      if (k.zoom === 1 && next.at - k.at > 2 * FPS && target) camera.splice(i + 1, 0, { ...target, at: k.at + 2 * FPS });
    }
    shot = { kind: "product", panes, segments, camera };
    const callAudio = marks.find((m) => m.label === "#call-audio");
    if (callAudio && fs.existsSync(within(SHOTS_DIR, spec.take, "call-audio.webm"))) {
      const wav = `${spec.take}.call.wav`;
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", within(SHOTS_DIR, spec.take, "call-audio.webm"), "-ar", "48000", "-ac", "1", path.join(PUBLIC, wav)]);
      audio.push({ file: wav, start: Math.round((cursor + toOut(callAudio.at)) * FPS), frames: Math.ceil(probe(path.join(PUBLIC, wav)) * FPS), volume: 1 });
    }
    spec.marks = marks;
    spec.speeds = segments.map((s) => s.speed);
  } else if (spec.kind === "clip") {
    const name = path.basename(spec.file);
    fs.copyFileSync(spec.file, path.join(PUBLIC, name));
    frames = Math.round(probe(spec.file) * FPS);
    shot = { kind: "clip", file: name };
  } else if (spec.kind === "qr") {
    frames = Math.round(spec.seconds * FPS);
    const codes = CODES.map((c, i) => {
      const code = qrcode(0, "M");
      code.addData(c.url);
      code.make();
      const img = `qr-${i}.svg`;
      fs.writeFileSync(path.join(PUBLIC, img), code.createSvgTag({ cellSize: 10, margin: 1, scalable: true }));
      return { ...c, img };
    });
    shot = { kind: "qr", codes };
  } else {
    frames = Math.round(spec.seconds * FPS);
    shot = { kind: "title", words: spec.words };
  }
  const start = Math.round(cursor * FPS);
  shots.push({ ...shot, start, frames });
  for (const line of spec.say ?? []) {
    const len = voice[line.id];
    let at = line.at ?? 0;
    if (line.mark) at = toOut(spec.marks.find((m) => m.label === line.mark).wall) + (line.offset ?? 0);
    if (line.before) at = toOut(spec.marks.find((m) => m.label === line.before).wall) - len - 0.3;
    audio.push({ file: `voice/${line.id}.wav`, start: start + Math.round(Math.max(0, at) * FPS), frames: Math.ceil(len * FPS) + 2 });
  }
  cursor += frames / FPS;
  console.log(`${spec.kind.padEnd(8)} ${(start / FPS).toFixed(1).padStart(6)} s  ${(frames / FPS).toFixed(1).padStart(5)} s${spec.speeds ? `  speeds ${spec.speeds.map((x) => x.toFixed(1)).join(" ")}` : ""}`);
}

fs.rmSync(path.join(PUBLIC, "voice"), { recursive: true, force: true });
fs.cpSync(path.join(WORK, "voice-live"), path.join(PUBLIC, "voice"), { recursive: true, filter: (s) => !s.includes(".cache") });
const plan = { fps: FPS, total: Math.round(cursor * FPS), shots, audio };
fs.writeFileSync(path.join(WORK, "live-plan.json"), JSON.stringify({ live: plan }, null, 1));

// What a viewer hears, in order: narration overlapping narration or the call is a mistake in the film above.
const heard = audio.map((a) => ({ file: a.file, from: a.start / FPS, to: (a.start + a.frames) / FPS })).sort((x, y) => x.from - y.from);
for (let i = 1; i < heard.length; i++) if (heard[i].from < heard[i - 1].to - 0.1) console.log(`overlap: ${heard[i - 1].file} until ${heard[i - 1].to.toFixed(1)} s, ${heard[i].file} from ${heard[i].from.toFixed(1)} s`);
console.log(`total ${cursor.toFixed(1)} s`);
