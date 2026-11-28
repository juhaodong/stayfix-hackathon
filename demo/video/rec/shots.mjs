// The script's product shots as one continuous take each (demo/SCRIPT.md): nothing inside a shot is cut, the
// edit only speeds it up. Shots 3–5 chain the story's beats in one take; each shot starts from the database
// the shot before it left (stack.sh snapshot/restore), so one shot can be re-taken alone.
//   node demo/video/rec/shots.mjs              all shots, from a story reset
//   node demo/video/rec/shots.mjs s5           one shot, from its saved starting state
// → demo/video/out/shots/<shot>/<shot>.{guest,ops,field}.mp4 (+ marks.json, call-audio.webm for the call)
import fs from "node:fs";
import path from "node:path";
import { CAST, ROOT, URLS, WORK, sleep, startTake, storyReset } from "./lib.mjs";
import { BEATS, CHAT_URL, FIELD_URL, PHONE2X, stack } from "./beats.mjs";
import { GUEST_URL, LENA, LOFT, NO_DEMO_BAR, pace } from "./takes.mjs";

const OUT = path.join(ROOT, "out", "shots");
const beat = (id) => BEATS.find((b) => b.id.startsWith(id));

/** Shot 2: the platform's knowledge of Loft 31, clicked through in the console. */
async function context({ t, o }) {
  await sleep(1500);
  await t.click(o, o.page.getByRole("link", { name: "Apartments" }), "apartments");
  await o.page.getByText("LST-7304", { exact: true }).first().waitFor();
  await sleep(1500);
  await t.click(o, o.page.getByText("LST-7304", { exact: true }).first(), "loft 31");
  await o.page.getByRole("tab", { name: "Access" }).waitFor();
  await sleep(2500);
  for (const tab of ["Access", "Plan", "Files"]) {
    t.mark(o, `#tab-${tab.toLowerCase()}`);
    await t.click(o, o.page.getByRole("tab", { name: tab, exact: true }), tab);
    await sleep(700);
    await o.page.mouse.wheel(0, 650);
    await sleep(3500);
    await o.page.mouse.wheel(0, -1300);
    await sleep(600);
  }
  t.mark(o, "#booking");
  await t.moveTo(o, 700, 330);
  await sleep(3000);
}

/** Shot 6, on the live console (it has the real map): the board, the map, a case's group, playbooks learned from cases. */
const LIVE_OPS = process.env.VIDEO_LIVE_OPS || "https://stayfix-ops.vercel.app";

/** Resetting the live demo drops whatever anyone is doing there, so it only happens when asked (VIDEO_LIVE_RESET=1). */
async function liveDemoData({ o }) {
  if (await o.page.getByRole("button", { name: / · C-\d+/ }).first().isVisible().catch(() => false)) return;
  if (process.env.VIDEO_LIVE_RESET !== "1") {
    throw new Error("the live demo shows no cases: run Demo → Reset with demo situations there, or set VIDEO_LIVE_RESET=1");
  }
  await o.page.getByRole("button", { name: /^Demo/ }).first().click();
  await o.page.getByRole("menuitem", { name: "Reset with demo situations" }).click();
  await o.page.getByRole("button", { name: "Reset and add situations" }).click({ timeout: 10_000 });
  await o.page.getByRole("button", { name: / · C-\d+/ }).first().waitFor({ timeout: 120_000 });
  await sleep(3000);
}

async function design({ t, o }) {
  await sleep(1500);
  await t.click(o, o.page.getByRole("link", { name: "Board" }), "board");
  await sleep(2500);
  await t.click(o, o.page.getByText("Lanes", { exact: true }).first(), "lanes");
  await sleep(3500);
  t.mark(o, "#map");
  await t.click(o, o.page.getByText("Map", { exact: true }).first(), "map");
  await sleep(6000);
  t.mark(o, "#group");
  await t.click(o, o.page.getByRole("link", { name: "Cases" }), "cases");
  await sleep(1500);
  await t.click(o, o.page.getByRole("button", { name: / · C-\d+/ }).first(), "a case's group");
  await sleep(2500);
  for (let i = 0; i < 3; i++) {
    await o.page.mouse.move(1050, 500);
    await o.page.mouse.wheel(0, -900);
    await sleep(900);
  }
  await sleep(1500);
  t.mark(o, "#playbooks");
  await t.click(o, o.page.getByRole("link", { name: "Playbooks" }), "playbooks");
  await sleep(3000);
  await t.click(o, o.page.getByText(/suggested change|\d+ suggestions?/).first(), "suggestions");
  await sleep(5000);
}

/** Each shot: which beats (or which steps) it films, and where the guest app starts. */
export const SHOTS = [
  { id: "s2-context", steps: [context] },
  { id: "s3-guest", beats: ["01", "02", "03", "04"], guest: GUEST_URL, mic: true },
  { id: "s4-ops", beats: ["05", "06"] },
  { id: "s5-updates", beats: ["07", "08"] },
  { id: "s6-design", steps: [design], live: true, prepare: liveDemoData },
];

async function record(shot, mic) {
  const t = await startTake(shot.id, { micFile: shot.mic ? mic : undefined });
  await t.run(async () => {
    const o = await t.screen("ops", { url: `${shot.live ? LIVE_OPS : URLS.ops}/cases`, storage: LENA, screencast: true });
    const g = await t.screen("guest", { ...PHONE2X, url: shot.guest ?? CHAT_URL, css: NO_DEMO_BAR });
    const f = await t.screen("field", { ...PHONE2X, url: FIELD_URL, geolocation: LOFT });
    await o.page.getByRole("link", { name: "Cases" }).waitFor({ timeout: 30_000 });
    await sleep(1500);
    await g.page.waitForLoadState("networkidle").catch(() => {});
    await sleep(2000);
    await shot.prepare?.({ t, g, o, f });
    t.begin();
    const screens = { t, g, o, f };
    for (const step of shot.steps ?? []) await step(screens);
    for (const id of shot.beats ?? []) {
      const b = beat(id);
      for (const s of [g, o, f]) t.mark(s, `#beat-${b.id}`);
      await b.prepare?.(screens);
      await b.run(screens);
    }
    for (const s of [g, o, f]) t.mark(s, "#end");
  });
  const dir = path.join(OUT, shot.id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const app of ["guest", "ops", "field"]) fs.copyFileSync(path.join(t.dir, "video", `${app}.mp4`), path.join(dir, `${shot.id}.${app}.mp4`));
  for (const extra of ["marks.json", "call-audio.webm"]) if (fs.existsSync(path.join(t.dir, extra))) fs.copyFileSync(path.join(t.dir, extra), path.join(dir, extra));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const asked = process.argv.slice(2);
  const chosen = asked.length ? SHOTS.filter((s) => asked.some((a) => s.id.startsWith(a))) : SHOTS;
  if (!chosen.length) throw new Error(`no shot matches ${asked.join(" ")} (shots: ${SHOTS.map((s) => s.id).join(", ")})`);
  const mic = path.join(WORK, "mic.wav");
  if (chosen.some((s) => s.mic) && !fs.existsSync(mic)) throw new Error("no microphone audio: run node demo/video/tts/voice.mjs first");
  Object.assign(pace, { type: 75, read: 2500 });
  // Shot 2 reads the apartment before the story starts; shots 3–6 continue the story in order.
  const startOf = { "s2-context": null, "s3-guest": "shot-s2", "s4-ops": "shot-s3", "s5-updates": "shot-s4", "s6-design": "shot-s5" };
  let previous = null;
  for (const shot of chosen) {
    const start = startOf[shot.id];
    if (shot.live) { /* the live console has its own data */ }
    else if (start === null) await storyReset();
    else if (previous !== start) stack("restore", start);
    const started = Date.now();
    console.log(`shot ${shot.id}…`);
    await record(shot, mic);
    previous = `shot-${shot.id.slice(0, 2)}`;
    stack("snapshot", previous);
    console.log(`shot ${shot.id} done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
}
