// The hero story as beats, each its own continuous take of all three apps, so one beat can be re-recorded
// alone. Every beat starts from the database snapshot the beat before it left (stack.sh snapshot/restore).
//   node demo/video/rec/beats.mjs              all beats, from a story reset
//   node demo/video/rec/beats.mjs 03 07        just those beats, each from its saved starting state
// → demo/video/out/beats/<beat>/<beat>.{guest,ops,field}.mp4 (+ marks.json)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CAST, ROOT, URLS, WORK, sleep, startTake, storyReset, until } from "./lib.mjs";
import { GUEST_URL, LENA, LOFT, NO_DEMO_BAR, nextMonday, pace, read, send, waitReply } from "./takes.mjs";

export const PHONE2X = { viewport: { width: 390, height: 844 }, scale: 2, screencast: true, touch: true };
export const CHAT_URL = `${URLS.guest}/chat?r=${CAST.anna.reservationId}`;
export const FIELD_URL = `${URLS.field}/?staff=${CAST.kowalczyk.id}`;
const OUT = path.join(ROOT, "out", "beats");
export const stack = (...args) => execFileSync("bash", [path.join(ROOT, "stack.sh"), ...args], { stdio: ["ignore", "ignore", "inherit"] });

/** Anna's group in the Cases list: under her name until a case opens, then under the apartment and the case. */
const ANNA_ROW = /^(Anna Zieli\S+ · Lindenhof Loft 31|Lindenhof Loft 31 · C-)/;
const openGroup = async (t, o) => {
  const row = o.page.getByRole("button", { name: ANNA_ROW }).first();
  if (!(await row.isVisible().catch(() => false))) {
    await t.type(o, o.page.getByPlaceholder(/Search/), "Anna", { delay: pace.type, label: "search" });
    await sleep(1500);
  }
  await t.click(o, o.page.getByRole("button", { name: ANNA_ROW }).first(), "anna's group");
  await o.page.getByText("No hot water", { exact: true }).first().waitFor({ timeout: 15_000 }).catch(() => {});
  await sleep(1500);
};
/** The call as the guest's page heard it (see CALL_AUDIO in lib.mjs): Fixie's voice and the guest's microphone. */
async function saveCallAudio(t, g) {
  const got = await g.page.evaluate(async () => {
    const r = window.__callAudio;
    if (!r) return null;
    await new Promise((done) => { r.recorder.onstop = done; r.recorder.stop(); });
    const blob = new Blob(r.chunks, { type: "audio/webm" });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { started: r.started, data: btoa(bin) };
  });
  if (!got) return t.log("no call audio was captured");
  fs.writeFileSync(path.join(t.dir, "call-audio.webm"), Buffer.from(got.data, "base64"));
  t.mark(g, "#call-audio", { at: t.elapsed(got.started) });
}

const chip = (g, name) => g.page.getByRole("button", { name, exact: true });

/** Each beat: where every app stands when the clip starts (`prepare`, not filmed) and what happens in it. */
export const BEATS = [
  {
    id: "01-arrival",
    guest: GUEST_URL,
    async run({ t, g }) {
      await sleep(2500);
      await t.click(g, g.page.getByRole("link", { name: "Messages" }).or(g.page.getByRole("button", { name: "Messages" })).first(), "messages");
      await g.page.getByRole("textbox").first().waitFor();
      await sleep(1500);
      await send(t, g, "Hi! Sorry, we're arriving late. We're outside Lindenhofer Straße 38 now. How do we get in?");
      await waitReply(g.page);
      await read(t, g);
      await sleep(1500);
      await t.click(g, g.page.getByRole("link", { name: "Reservation" }).or(g.page.getByRole("button", { name: "Reservation" })).first(), "reservation");
      await sleep(1500);
      await t.click(g, g.page.getByRole("button", { name: "See how to get in" }), "how to get in");
      await sleep(800);
      await t.moveTo(g, 340, 790);
      await sleep(5000);
      await t.click(g, g.page.getByRole("button", { name: /close/i }).first(), "close guide");
      await sleep(1500);
    },
  },
  {
    id: "02-call",
    mic: true,
    async prepare({ t, o }) {
      await openGroup(t, o);
    },
    async run({ t, g, o }) {
      await sleep(1500);
      const messages = g.page.getByRole("link", { name: "Messages" }).or(g.page.getByRole("button", { name: "Messages" })).first();
      if (!(await g.page.getByRole("button", { name: /call/i }).first().isVisible().catch(() => false))) {
        await t.click(g, messages, "messages");
        await sleep(1500);
      }
      await t.click(g, g.page.getByRole("button", { name: /call/i }).first(), "call fixie");
      t.mark(g, "#call-start");
      await until(async () => (await g.page.getByText(/through the gate/i).count()) > 0, { timeout: 60_000, what: "the guest's words in the call" });
      t.mark(g, "#call-heard");
      await sleep(3000);
      await until(async () => (await g.page.getByText("Fixie is listening").count()) > 0, { timeout: 90_000, what: "Fixie to finish speaking" });
      await sleep(2500);
      t.mark(g, "#call-end");
      await saveCallAudio(t, g);
      await t.click(g, g.page.getByRole("button", { name: "End call" }), "end call");
      await sleep(1500);
      await t.click(g, g.page.getByRole("button", { name: "Back to chat" }), "back to chat", { timeout: 10_000 }).catch(() => {});
      await sleep(2500);
    },
  },
  {
    id: "03-boiler",
    async prepare({ t, o }) {
      await openGroup(t, o);
    },
    async run({ t, g }) {
      await sleep(1500);
      await send(t, g, "We're in, thanks! But there's no hot water. Where is the boiler? Its display says F.28.");
      await waitReply(g.page);
      await g.page.getByText("Gas boiler").first().waitFor({ timeout: 20_000 }).catch(() => {});
      await read(t, g);
      await sleep(2000);
      const still = chip(g, "Still not working");
      if (await still.isVisible().catch(() => false)) await t.click(g, still, "still not working");
      else await send(t, g, "I held the flame button, but it still shows F.28.");
      await waitReply(g.page);
      await read(t, g);
    },
  },
  {
    id: "04-handover",
    async run({ t, g, o }) {
      await sleep(1500);
      const person = chip(g, "I'd like a person");
      if (await person.isVisible().catch(() => false)) await t.click(g, person, "a person");
      else await send(t, g, "I'd like to talk to a person, please.");
      await waitReply(g.page);
      await o.page.getByRole("button", { name: "Open", exact: true }).waitFor({ timeout: 30_000 }).catch(() => {});
      await read(t, g);
      await sleep(1500);
    },
  },
  {
    id: "05-booking",
    async run({ t, o }) {
      await sleep(1500);
      await openGroup(t, o);
      await sleep(2500);
      // The job waits in Work's to-do; Assign lists who can take it.
      await t.click(o, o.page.getByRole("tabpanel").getByRole("button", { name: "Assign", exact: true }).first(), "assign");
      await sleep(1200);
      await t.click(o, o.page.getByRole("menuitem", { name: /^Haustechnik Kowalczyk/ }), "kowalczyk");
      await sleep(4500);
    },
  },
  {
    id: "06-accept",
    async prepare({ t, o }) {
      await openGroup(t, o);
    },
    async run({ t, g, f }) {
      await sleep(1500);
      await t.click(f, f.page.getByText("No hot water at Lindenhof Loft 31").first(), "job");
      await f.page.getByRole("button", { name: "On my way" }).waitFor();
      await sleep(2000);
      await t.click(f, f.page.getByRole("button", { name: "On my way" }), "on my way");
      await sleep(800);
      await t.click(f, f.page.locator("button", { hasText: "30 min" }), "30 min");
      await sleep(800);
      await t.click(f, f.page.getByRole("button", { name: "On my way", exact: true }).last(), "confirm");
      await until(async () => (await g.page.getByText(/is on the way/).count()) > 0, { what: "the guest's on-the-way card" });
      await sleep(5000);
    },
  },
  {
    id: "07-hold",
    async prepare({ t, o, f }) {
      await openGroup(t, o);
      await f.page.getByText("No hot water at Lindenhof Loft 31").first().click();
      await f.page.getByRole("button", { name: "I'm there, start work" }).waitFor();
    },
    async run({ t, g, f }) {
      await sleep(1500);
      await t.click(f, f.page.getByRole("button", { name: "I'm there, start work" }), "start work");
      await sleep(2500);
      await t.click(f, f.page.getByRole("button", { name: "On hold", exact: true }), "on hold");
      await sleep(600);
      await t.click(f, f.page.getByRole("radio", { name: "A part" }), "a part");
      await t.type(f, f.page.getByPlaceholder("Ignition electrode"), "Ignition electrode", { delay: pace.type, label: "the part" });
      await sleep(400);
      await t.click(f, f.page.locator("input[type=date]"), "arrives on");
      await f.page.locator("input[type=date]").fill(nextMonday());
      await sleep(1200);
      await t.click(f, f.page.getByRole("button", { name: "Put on hold" }), "put on hold");
      await until(async () => (await g.page.getByText(/swimming|pool/i).count()) > 0, { timeout: 120_000, what: "Fixie's shower offer" });
      await read(t, g);
      // The technician leaves until the part comes.
      const leave = f.page.getByRole("button", { name: "Leave for now" });
      await t.click(f, leave, "leave for now");
      await leave.waitFor({ state: "hidden", timeout: 15_000 });
      await sleep(3000);
    },
  },
  {
    id: "08-refund",
    async prepare({ t, o, f }) {
      await openGroup(t, o);
      await f.page.getByText("No hot water at Lindenhof Loft 31").first().click();
    },
    async run({ t, g, o }) {
      await sleep(2500);
      // Lena asks Fixie in the group, only between her and Fixie, to decide a refund.
      await t.click(o, o.page.getByRole("button", { name: "Everyone", exact: true }), "audience");
      await sleep(600);
      await t.click(o, o.page.getByRole("menuitemradio", { name: /Only you/ }), "only you and fixie");
      await sleep(600);
      await t.type(o, o.page.getByPlaceholder(/^(Ask Fixie|Write to everyone)/).first(), "@Fixie Anna has no hot water until the part comes on Monday. Please decide a refund for her stay.", { delay: pace.type, label: "ask fixie" });
      await sleep(800);
      await t.click(o, o.page.getByRole("button", { name: /Ask Fixie privately|Send/ }).last(), "ask fixie");
      // Fixie's proposal waits for a person's OK: Approve on its card (in Work, or in Stay's refunds).
      await o.page.getByText(/proposed a €?\d+/i).first().waitFor({ timeout: 150_000 });
      await read(t, g);
      const approve = o.page.getByRole("button", { name: /^Approve/ }).first();
      if (!(await approve.isVisible())) {
        const line = o.page.getByRole("tabpanel").getByRole("button", { name: /refund/i }).first();
        if (await line.isVisible()) await t.click(o, line, "the refund");
        else await t.click(o, o.page.getByRole("tab", { name: "Stay" }), "stay");
      }
      await approve.waitFor({ timeout: 15_000 });
      await approve.scrollIntoViewIfNeeded();
      await sleep(2000);
      const told = g.page.getByText(/refund/i);
      const before = await told.count();
      await t.click(o, approve, "approve");
      // Fixie's line to the guest follows its earlier one, so it carries no new "Fixie" label.
      await until(async () => (await told.count()) > before, { timeout: 60_000, what: "the guest being told about the refund" });
      await read(t, g);
      await sleep(3000);
    },
  },
];

async function record(beat, mic) {
  const t = await startTake(beat.id, { micFile: beat.mic ? mic : undefined });
  await t.run(async () => {
    const o = await t.screen("ops", { url: `${URLS.ops}/cases`, storage: LENA, screencast: true });
    const g = await t.screen("guest", { ...PHONE2X, url: beat.guest ?? CHAT_URL, css: NO_DEMO_BAR });
    const f = await t.screen("field", { ...PHONE2X, url: FIELD_URL, geolocation: LOFT });
    await o.page.getByPlaceholder(/Search/).or(o.page.getByText("No cases yet")).first().waitFor({ timeout: 30_000 });
    await g.page.waitForLoadState("networkidle").catch(() => {});
    await sleep(1500);
    await beat.prepare?.({ t, g, o, f });
    await sleep(1000);
    t.begin();
    await beat.run({ t, g, o, f });
  });
  const dir = path.join(OUT, beat.id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const app of ["guest", "ops", "field"]) fs.copyFileSync(path.join(t.dir, "video", `${app}.mp4`), path.join(dir, `${beat.id}.${app}.mp4`));
  fs.copyFileSync(path.join(t.dir, "marks.json"), path.join(dir, "marks.json"));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const asked = process.argv.slice(2);
  const chosen = asked.length ? BEATS.filter((b) => asked.some((a) => b.id.startsWith(a))) : BEATS;
  if (!chosen.length) throw new Error(`no beat matches ${asked.join(" ")} (beats: ${BEATS.map((b) => b.id).join(", ")})`);
  const mic = path.join(WORK, "mic.wav");
  if (chosen.some((b) => b.mic) && !fs.existsSync(mic)) throw new Error("no microphone audio: run node demo/video/tts/voice.mjs first");
  Object.assign(pace, { type: 75, read: 2500 });

  let previous = null;
  for (const beat of chosen) {
    const index = BEATS.indexOf(beat);
    const start = index === 0 ? "00-start" : BEATS[index - 1].id;
    if (index === 0) {
      await storyReset();
      stack("snapshot", "00-start");
    } else if (previous !== start) {
      stack("restore", start);
    }
    const started = Date.now();
    console.log(`beat ${beat.id}…`);
    await record(beat, mic);
    stack("snapshot", beat.id);
    previous = beat.id;
    console.log(`beat ${beat.id} done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
}
