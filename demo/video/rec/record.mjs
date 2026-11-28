// Records the takes against the video stack (stack.sh up): node demo/video/rec/record.mjs [context story operations]
import { storyReset } from "./lib.mjs";
import { TAKES, micFile } from "./takes.mjs";

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TAKES);
for (const name of names) {
  if (!TAKES[name]) throw new Error(`no take "${name}" (takes: ${Object.keys(TAKES).join(", ")})`);
  if (name === "story" || name === "raw") await storyReset();
  const started = Date.now();
  console.log(`take ${name}…`);
  await TAKES[name]({ mic: name === "story" || name === "raw" ? micFile() : undefined });
  console.log(`take ${name} done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
