// Narration and the call's voices: node demo/video/tts/voice.mjs
//   .work/voice/<id>.wav + durations.json from narration.json; .work/mic.wav (the guest's side of the call);
//   after a story take, callFixie.wav from what Fixie said on that call.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { WORK, ROOT } from "../rec/lib.mjs";
import { speakAll } from "./gradium.mjs";

const lines = JSON.parse(fs.readFileSync(path.join(ROOT, "narration.json"), "utf8"));
const call = path.join(WORK, "takes", "story", "call.json");
if (fs.existsSync(call)) {
  const { answer } = JSON.parse(fs.readFileSync(call, "utf8"));
  // The first two sentences of Fixie's answer, without the "one moment" filler.
  const sentences = (answer ?? "").split(/(?<=[.?!])\s+/).filter((x) => x && !/^one moment/i.test(x));
  if (sentences.length) lines.callFixie = { voice: "fixie", text: sentences.slice(0, 2).join(" ") };
}
const out = path.join(WORK, "voice");
const { durations, spoken } = await speakAll(lines, out);
console.log(`voice: ${Object.keys(durations).length} lines (${spoken} new)`);

// The fake microphone: silence while Fixie greets, the guest's sentence, then silence (Chromium loops the file).
execFileSync("ffmpeg", ["-loglevel", "error", "-y",
  "-f", "lavfi", "-t", "9", "-i", "anullsrc=r=48000:cl=mono",
  "-i", path.join(out, "callGuest.wav"),
  "-f", "lavfi", "-t", "90", "-i", "anullsrc=r=48000:cl=mono",
  "-filter_complex", "[1]aresample=48000[g];[0][g][2]concat=n=3:v=0:a=1", "-c:a", "pcm_s16le", path.join(WORK, "mic.wav")]);
