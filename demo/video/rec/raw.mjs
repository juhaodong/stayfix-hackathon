// The raw take's three screens as footage: demo/video/out/raw/{guest,ops,field}.mp4, a side-by-side
// composite of the same timeline, and a short sped-up preview. Run after `record.mjs raw`.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, WORK } from "./lib.mjs";

const SRC = path.join(WORK, "takes", "raw", "video");
const OUT = path.join(ROOT, "out", "raw");
fs.mkdirSync(OUT, { recursive: true });
const ff = (...args) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { stdio: "inherit" });

for (const name of ["guest", "ops", "field"]) fs.copyFileSync(path.join(SRC, `${name}.mp4`), path.join(OUT, `${name}.mp4`));
fs.copyFileSync(path.join(WORK, "takes", "raw", "marks.json"), path.join(OUT, "marks.json"));

// guest | ops | field at 1080 high: the phones are scaled down from their ×2 frames, the console stays 1:1.
const join = "[0:v]scale=-2:1080[g];[2:v]scale=-2:1080[f];[g][1:v][f]hstack=inputs=3,format=yuv420p[v]";
ff("-i", path.join(OUT, "guest.mp4"), "-i", path.join(OUT, "ops.mp4"), "-i", path.join(OUT, "field.mp4"),
  "-filter_complex", join, "-map", "[v]", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-movflags", "+faststart", path.join(OUT, "side-by-side.mp4"));

const speed = Number(process.env.RAW_PREVIEW_SPEED || 6);
ff("-i", path.join(OUT, "side-by-side.mp4"), "-vf", `setpts=PTS/${speed},fps=30,scale=1600:-2`, "-an", "-c:v", "libx264", "-preset", "slow", "-b:v", "1500k", "-maxrate", "2500k", "-bufsize", "5000k", "-movflags", "+faststart", path.join(OUT, `preview-${speed}x.mp4`));

for (const f of fs.readdirSync(OUT).filter((x) => x.endsWith(".mp4"))) {
  const info = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "csv=p=0", path.join(OUT, f)]).toString().trim().replace(/\n/g, " ");
  console.log(`${f}: ${info}`);
}
