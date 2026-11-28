// Standalone pieces for a hand-made edit: title card, closing card with QR codes, shot labels, the
// parallel-tests clip. node demo/video/assets.mjs [title closing labels tests] → demo/video/out/assets/
//   tests needs VIDEO_GRID (a simulator grid.mp4) and VIDEO_GRID_SUMMARY (its summary.json).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import qrcode from "qrcode-generator";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const PUBLIC = path.join(HERE, ".work", "assets-public");
const OUT = path.join(HERE, "out", "assets");
fs.mkdirSync(PUBLIC, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const KOWALCZYK = "b70fe5232d0d2703da973a5d";
export const CODES = [
  { label: "Guest app", url: "https://stayfix-guest.vercel.app", shown: "stayfix-guest.vercel.app" },
  { label: "Ops console", url: "https://stayfix-ops.vercel.app", shown: "stayfix-ops.vercel.app" },
  { label: "Owner portal", url: "https://stayfix-owner.vercel.app", shown: "stayfix-owner.vercel.app" },
  { label: "Field app", url: `https://stayfix-field.vercel.app/?staff=${KOWALCZYK}`, shown: "stayfix-field.vercel.app" },
];

export const LABELS = [
  ["02-context", "Context", "What StayFix knows about each apartment"],
  ["03-guest", "Guest app", "Fixie helps, then brings in a person"],
  ["04-console", "Ops console", "The team takes over"],
  ["05-live", "Live for everyone", "The guest sees every step"],
  ["06-operations", "Operations", "Board, map and playbooks"],
  ["07-tested", "Tested", "Every situation in the challenge pack"],
  ["08-live", "Live today", "Use it now"],
];

const browser = process.env.VIDEO_BROWSER || execFileSync("sh", ["-c", `ls -d "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell 2>/dev/null | sort | tail -1`]).toString().trim();
const common = ["--public-dir", PUBLIC, "--log=error", ...(browser ? [`--browser-executable=${browser}`] : [])];

function remotion(kind, id, out, props, extra = []) {
  const file = path.join(PUBLIC, `${path.basename(out)}.props.json`);
  fs.writeFileSync(file, JSON.stringify(props));
  execFileSync("pnpm", ["exec", "remotion", kind, "edit/index.ts", id, out, `--props=${file}`, ...common, ...extra], { cwd: HERE, stdio: ["ignore", "ignore", "inherit"] });
}
const video = (id, name, props) => remotion("render", id, path.join(OUT, `${name}.mp4`), props, ["--codec=h264", "--crf=16"]);
const still = (id, name, props, frame) => remotion("still", id, path.join(OUT, `${name}.png`), props, [`--frame=${frame}`]);

const steps = {
  title() {
    const props = { tagline: "From a guest's problem to fixed, and everyone knows what is happening.", seconds: 4 };
    video("TitleCard", "title-card", props);
    still("TitleCard", "title-card", props, 60);
  },
  closing() {
    const codes = CODES.map((c, i) => {
      const code = qrcode(0, "M");
      code.addData(c.url);
      code.make();
      const img = `qr-${i}.svg`;
      fs.writeFileSync(path.join(PUBLIC, img), code.createSvgTag({ cellSize: 10, margin: 1, scalable: true }));
      return { ...c, img };
    });
    const props = { codes, heading: "Use it now", seconds: 5 };
    video("ClosingCard", "closing-card", props);
    still("ClosingCard", "closing-card", props, 90);
  },
  labels() {
    fs.mkdirSync(path.join(OUT, "labels"), { recursive: true });
    for (const [name, eyebrow, title] of LABELS) {
      const props = { eyebrow, title, seconds: 4 };
      // ProRes 4444 keeps the transparent background; the PNG is the same label as a still.
      remotion("render", "LowerThird", path.join(OUT, "labels", `${name}.mov`), props, ["--codec=prores", "--prores-profile=4444", "--pixel-format=yuva444p10le", "--image-format=png"]);
      remotion("still", "LowerThird", path.join(OUT, "labels", `${name}.png`), props, ["--frame=60", "--image-format=png"]);
    }
  },
  tests() {
    const grid = process.env.VIDEO_GRID;
    const summary = process.env.VIDEO_GRID_SUMMARY;
    if (!grid || !summary) throw new Error("set VIDEO_GRID (grid.mp4) and VIDEO_GRID_SUMMARY (summary.json) from a simulator run");
    const runs = JSON.parse(fs.readFileSync(summary, "utf8"));
    const list = Array.isArray(runs) ? runs : runs.runs ?? runs.results ?? Object.values(runs);
    const verdictOf = (r) => String((typeof r.verdict === "object" ? r.verdict?.verdict : r.verdict) ?? "error").toLowerCase();
    const COLORS = { pass: "#7fd1a8", partial: "#f2c46d", fail: "#f08a7e", fallback: "#f08a7e", error: "#b9b9b9" };
    const tally = Object.entries(COLORS)
      .map(([label, color]) => ({ label, color, count: list.filter((r) => verdictOf(r) === label).length }))
      .filter((x) => x.count > 0);
    const runSeconds = 9;
    const HOLD = 2;
    const runDir = path.dirname(summary);
    const probe = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());
    // Each situation's own recording, without the simulator's banner (its verdict strip fills a tile): the
    // clip draws a small label and a small verdict badge of its own.
    const recordings = list.map((r) => ({ r, file: path.join(runDir, `${r.id}.webm`) }));
    const tiled = recordings.every((x) => /^S\d+$/.test(x.r.id) && fs.existsSync(x.file));
    const longest = tiled ? Math.max(...recordings.map((x) => probe(x.file))) : probe(grid);
    const speed = Math.max(1, Math.round(longest / runSeconds));
    const total = runSeconds + HOLD;
    let tiles = [];
    if (tiled) {
      tiles = recordings.map(({ r, file }) => {
        const name = `tile-${r.id}.mp4`;
        execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", file, "-vf", `crop=iw:ih-80:0:80,setpts=PTS/${speed},fps=30,tpad=stop_mode=clone:stop_duration=${total}`, "-t", String(total), "-an", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", path.join(PUBLIC, name)]);
        return { file: name, label: `${r.id} · ${r.title}`, verdict: verdictOf(r), endAt: Math.min(runSeconds, probe(file) / speed) };
      });
    } else {
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", grid, "-vf", `setpts=PTS/${speed},fps=30,scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x181818,tpad=stop_mode=clone:stop_duration=${HOLD}`, "-an", "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", path.join(PUBLIC, "tests.mp4")]);
    }
    // The tiles' badges already show every verdict; the tally card is only added on request.
    const withTally = process.env.VIDEO_TESTS_TALLY === "1";
    const props = { file: "tests.mp4", tiles, situations: list.length, speed, tally: withTally ? tally : [], tallyFrom: runSeconds, seconds: runSeconds + (withTally ? 4 : HOLD) };
    video("ParallelTests", "parallel-tests", props);
    still("ParallelTests", withTally ? "parallel-tests-tally" : "parallel-tests-end", props, (runSeconds + (withTally ? 3 : HOLD - 0.5)) * 30);
    still("ParallelTests", "parallel-tests-running", props, Math.round(runSeconds * 0.5 * 30));
  },
};

for (const name of process.argv.slice(2).length ? process.argv.slice(2) : ["title", "closing", "labels"]) {
  if (!steps[name]) throw new Error(`no asset "${name}" (assets: ${Object.keys(steps).join(", ")})`);
  steps[name]();
  console.log(`asset ${name} done`);
}
