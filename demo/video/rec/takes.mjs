// The recorded takes, one per part of the story. Marks named "#…" are what the edit (edit/timeline.mjs) cuts on.
import fs from "node:fs";
import path from "node:path";
import { CAST, PHONE, URLS, api, sleep, startTake, storyReset, until, WORK } from "./lib.mjs";

export const LENA = { "stayfix-ops-persona": CAST.lena.id };
/** The guest app's demo switcher is a stand-in for signing in; it is not part of what the video shows. */
export const NO_DEMO_BAR = "div:has(> label > select),div:has(> span.font-mono.uppercase + span.truncate){display:none!important}";
export const GUEST_URL = `${URLS.guest}/?r=${CAST.anna.reservationId}`;
export const LOFT = { latitude: 52.5352, longitude: 13.4085 };

/** Fixie has answered when a new reply of Fixie's appeared, nothing is in progress and the reply stood still for a moment. */
export async function waitReply(page, { timeout = 150_000, quiet = 2500 } = {}) {
  const labels = page.getByText("Fixie · assistant", { exact: true });
  const before = await labels.count();
  const start = Date.now();
  let last = "";
  let since = Date.now();
  while (Date.now() - start < timeout) {
    await sleep(400);
    const count = await labels.count();
    if (count <= before) continue;
    const now = await labels.last().locator("xpath=..").innerText().catch(() => "");
    if (now !== last) { last = now; since = Date.now(); continue; }
    const busy = await page.locator("[data-slot=shimmer]").count().catch(() => 0);
    if (!busy && Date.now() - since > quiet) return (Date.now() - start) / 1000;
  }
  throw new Error("no reply from Fixie");
}

/** How fast a person types, and how long they read a reply before going on (the raw takes go at reading speed). */
export const pace = { type: 32, read: 0 };
/** A reader's pause after a reply; marked so the edit plays it at reading speed. */
export const read = async (t, s) => {
  t?.mark(s, "#read");
  await sleep(pace.read);
  t?.mark(s, "#read-end");
};

/** The next Monday after today, as the date input wants it. */
export function nextMonday(now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return d.toISOString().slice(0, 10);
}

export async function send(t, s, text) {
  const box = s.page.getByRole("textbox").first();
  await t.type(s, box, text, { label: text.slice(0, 24), delay: pace.type });
  await sleep(400);
  t.mark(s, "#sent");
  await s.page.keyboard.press("Enter");
}

/** Shot 2: what the platform knows about Loft 31, before anything happened. */
export async function context() {
  await storyReset();
  const t = await startTake("context");
  await t.run(async () => {
    const o = await t.screen("ops", { url: `${URLS.ops}/apartments`, storage: LENA });
    await o.page.getByText("LST-7304", { exact: true }).first().waitFor();
    await sleep(1200);
    t.mark(o, "#list");
    await t.click(o, o.page.getByText("LST-7304", { exact: true }).first(), "loft 31");
    await o.page.getByRole("tab", { name: "Access" }).waitFor();
    await sleep(1500);
    t.mark(o, "#apartment");
    await sleep(2500);
    for (const [tab, label] of [["Access", "#access"], ["Plan", "#plan"], ["Files", "#files"]]) {
      await t.click(o, o.page.getByRole("tab", { name: tab, exact: true }), tab);
      await sleep(600);
      await o.page.mouse.wheel(0, 700);
      await sleep(900);
      t.mark(o, label);
      await t.shot(o, label.slice(1));
      await sleep(3200);
      await o.page.mouse.wheel(0, -1400);
      await sleep(500);
    }
    t.mark(o, "#end");
  });
}

/** Shots 3–5: Anna's evening, from the guest app, the console and the technician's phone at once. */
/**
 * `raw`: one continuous take per app for a hand-made edit: all three screens from the start, device-pixel
 * screencasts (phones at 390×844 ×2), reading-speed pace, and the board and playbooks at the end.
 */
export async function story({ mic, raw = false }) {
  Object.assign(pace, raw ? { type: 75, read: 2500 } : { type: 32, read: 0 });
  const phone = raw ? { viewport: { width: 390, height: 844 }, scale: 2, screencast: true } : { viewport: PHONE };
  const t = await startTake(raw ? "raw" : "story", { micFile: mic });
  await t.run(async () => {
    const o = await t.screen("ops", { url: `${URLS.ops}/cases`, storage: LENA, screencast: raw });
    const g = await t.screen("guest", { ...phone, touch: true, url: GUEST_URL, css: NO_DEMO_BAR });
    const early = raw ? await t.screen("field", { ...phone, touch: true, url: `${URLS.field}/?staff=${CAST.kowalczyk.id}`, geolocation: LOFT }) : null;
    await g.page.getByRole("button", { name: "See how to get in" }).waitFor();
    await sleep(1500);

    // Arrival: the check-in guide, then a question from the courtyard.
    t.mark(g, "#home");
    await sleep(1500);
    await t.click(g, g.page.getByRole("button", { name: "See how to get in" }), "how to get in");
    await sleep(700);
    await t.moveTo(g, 380, 860);
    t.mark(g, "#guide");
    await sleep(3500);
    await t.click(g, g.page.getByRole("button", { name: /close/i }).first(), "close guide");
    await t.click(g, g.page.getByRole("link", { name: "Messages" }).or(g.page.getByRole("button", { name: "Messages" })).first(), "messages");
    await g.page.getByRole("textbox").first().waitFor();
    await sleep(1200);
    t.mark(g, "#chat");
    await send(t, g, "I'm in the courtyard. Which one is the back building door?");
    await waitReply(g.page);
    await read();
    t.mark(g, "#door-answer");
    await sleep(2500);

    // Inside: no hot water. Fixie knows the boiler and shows it on the plan.
    await send(t, g, "We're in! But there's no hot water. Where is the boiler? Its display says F.28.");
    await waitReply(g.page);
    await read();
    await g.page.getByText("Gas boiler").first().waitFor({ timeout: 60_000 }).catch(() => {});
    await sleep(1500);
    t.mark(g, "#boiler-answer");
    await sleep(4000);

    // The console opens Anna's group, so the call shows up live there.
    await t.click(o, o.page.getByRole("button", { name: /^Lindenhof Loft 31 · C-/ }), "anna's group");
    await sleep(2000);

    // A call to Fixie: the guest's voice comes from the fake microphone (Gradium transcribes it).
    await t.click(g, g.page.getByRole("button", { name: /call/i }).first(), "call fixie");
    t.mark(g, "#call");
    await until(async () => (await g.page.getByText(/held the flame/i).count()) > 0, { timeout: 60_000, what: "the guest's words in the call" });
    t.mark(g, "#call-heard");
    t.mark(o, "#call-heard");
    await until(async () => (await g.page.getByText(/technician/i).count()) > 0, { timeout: 60_000, what: "Fixie's answer on the call" });
    t.mark(g, "#call-answer");
    await until(async () => (await g.page.getByText("Fixie is listening").count()) > 0, { timeout: 60_000, what: "Fixie to finish speaking" });
    t.mark(g, "#call-done");
    t.mark(o, "#call-done");
    const screenText = await g.page.locator("body").innerText();
    const said = screenText.split("\n").map((l) => l.trim()).filter(Boolean);
    const heard = said.findIndex((l) => /held the flame/i.test(l));
    const answer = said.slice(heard + 1, said.indexOf("Mute", heard)).join(" ");
    fs.writeFileSync(path.join(t.dir, "call.json"), JSON.stringify({ heard: said[heard], answer }, null, 1));
    await sleep(1500);
    await t.click(g, g.page.getByRole("button", { name: "End call" }), "end call");
    await sleep(1500);
    await t.click(g, g.page.getByRole("button", { name: "Back to chat" }), "back to chat", { timeout: 10_000 }).catch(() => {});
    await sleep(1500);

    // Still cold: Anna asks for a person; the console raises it.
    await t.click(o, o.page.getByRole("link", { name: "Cases" }), "cases list", { timeout: 5000 }).catch(() => {});
    await sleep(800);
    const person = g.page.getByRole("button", { name: "I'd like a person" });
    await person.waitFor({ timeout: 30_000 });
    await t.click(g, person, "a person");
    t.mark(g, "#person");
    await waitReply(g.page);
    await read();
    t.mark(g, "#handed-over");
    const open = o.page.getByRole("button", { name: "Open", exact: true });
    await open.waitFor({ timeout: 30_000 });
    t.mark(o, "#alert");
    await sleep(2500);
    await t.click(o, open, "open alert");
    await o.page.getByText("No hot water", { exact: true }).first().waitFor();
    await sleep(1500);
    t.mark(o, "#group");
    await sleep(4000);

    // Lena books the technician.
    await t.click(o, o.page.getByRole("button", { name: /^No hot water at Lindenhof Loft 31 SF-/ }).last(), "the job");
    await sleep(1500);
    t.mark(o, "#job");
    const row = o.page.getByText("Haustechnik Kowalczyk", { exact: true }).locator("xpath=ancestor::*[.//button[normalize-space()='Assign']][1]");
    await t.click(o, row.getByRole("button", { name: "Assign" }).first(), "assign kowalczyk");
    t.mark(o, "#assigned");
    await sleep(3000);

    // The technician's phone.
    const f = early ?? (await t.screen("field", { ...phone, touch: true, url: `${URLS.field}/?staff=${CAST.kowalczyk.id}`, geolocation: LOFT }));
    await f.page.getByText("No hot water at Lindenhof Loft 31").first().waitFor();
    await sleep(1500);
    t.mark(f, "#jobs");
    await t.click(f, f.page.getByText("No hot water at Lindenhof Loft 31").first(), "job");
    await f.page.getByRole("button", { name: "On my way" }).waitFor();
    await sleep(1500);
    t.mark(f, "#job");
    await t.click(f, f.page.getByRole("button", { name: "On my way" }), "on my way");
    await sleep(600);
    await t.click(f, f.page.locator("button", { hasText: "30 min" }), "30 min");
    await sleep(500);
    t.mark(f, "#omw-confirm");
    t.mark(g, "#omw-confirm");
    await t.click(f, f.page.getByRole("button", { name: "On my way", exact: true }).last(), "confirm");
    await until(async () => (await g.page.getByText(/is on the way/).count()) > 0, { what: "the guest's on-the-way card" });
    t.mark(g, "#omw");
    t.mark(f, "#omw");
    await sleep(4000);

    // On site: the part is missing.
    await t.click(f, f.page.getByRole("button", { name: "I'm there, start work" }), "start work");
    await sleep(1500);
    t.mark(f, "#onsite");
    t.mark(g, "#onsite");
    await t.click(f, f.page.getByRole("button", { name: "On hold", exact: true }), "on hold");
    await sleep(600);
    await t.click(f, f.page.getByRole("radio", { name: "A part" }), "a part");
    await t.type(f, f.page.getByPlaceholder("Ignition electrode"), "Ignition electrode", { delay: pace.type, label: "the part" });
    await sleep(400);
    await t.click(f, f.page.locator("input[type=date]"), "arrives on");
    await f.page.locator("input[type=date]").fill(nextMonday());
    await sleep(900);
    await t.click(f, f.page.getByRole("button", { name: "Put on hold" }), "put on hold");
    t.mark(f, "#held");
    t.mark(g, "#held");
    await until(async () => (await g.page.getByText(/swimming|pool/i).count()) > 0, { timeout: 120_000, what: "Fixie's shower offer" });
    await sleep(1500);
    t.mark(g, "#shower");
    t.mark(f, "#shower");
    await sleep(4500);

    // Money back: Fixie suggests an amount within Lena's limit, Lena approves.
    await send(t, g, "Thanks. Can we get some money back for the nights without hot water?");
    await waitReply(g.page);
    await read();
    t.mark(g, "#refund-asked");
    const suggest = o.page.getByRole("button", { name: "Suggest an amount" });
    if (!(await suggest.isVisible().catch(() => false))) await t.click(o, o.page.getByRole("button", { name: "Jobs", exact: true }), "work overview").catch(() => {});
    await suggest.waitFor({ timeout: 60_000 });
    await sleep(1000);
    t.mark(o, "#refund-card");
    await t.click(o, suggest, "suggest an amount");
    const approve = o.page.getByRole("button", { name: /^Approve/ });
    await approve.waitFor({ timeout: 120_000 });
    await sleep(1200);
    t.mark(o, "#refund-suggested");
    await sleep(3000);
    await t.click(o, approve, "approve");
    t.mark(o, "#approved");
    await until(async () => (await g.page.getByText("Your refund").count()) > 0, { timeout: 60_000, what: "the refund paper in the guest's chat" });
    await sleep(1500);
    t.mark(g, "#refund");
    t.mark(o, "#refund");
    await sleep(4000);
    if (raw) {
      await t.click(o, o.page.getByRole("link", { name: "Board" }), "board");
      await sleep(3500);
      const map = o.page.getByRole("radio", { name: "Map" }).or(o.page.getByRole("tab", { name: "Map" })).or(o.page.getByRole("button", { name: "Map", exact: true })).first();
      await t.click(o, map, "map");
      t.mark(o, "#map");
      await sleep(6000);
      await t.click(o, o.page.getByRole("link", { name: "Playbooks" }), "playbooks");
      await sleep(4000);
      await t.click(o, o.page.getByText(/\d+ suggestions?/).first(), "suggestions");
      t.mark(o, "#suggestion");
      await sleep(7000);
    }
    t.mark(g, "#end");
  });
}

/** Shot 6: how the operations side is built: the board, the map, playbooks learned from closed cases. */
export async function operations() {
  const t = await startTake("operations");
  await t.run(async () => {
    const o = await t.screen("ops", { url: `${URLS.ops}/board`, storage: LENA });
    const map = o.page.getByRole("radio", { name: "Map" }).or(o.page.getByRole("tab", { name: "Map" })).or(o.page.getByRole("button", { name: "Map", exact: true })).first();
    await map.waitFor();
    await sleep(2000);
    t.mark(o, "#lanes");
    await sleep(3500);
    await t.click(o, map, "map");
    await sleep(4000);
    t.mark(o, "#map");
    await sleep(4000);
    await t.click(o, o.page.getByRole("link", { name: "Playbooks" }), "playbooks");
    await sleep(2500);
    t.mark(o, "#playbooks");
    await sleep(3000);
    await t.click(o, o.page.getByText(/\d+ suggestions?/).first(), "suggestions");
    await sleep(2500);
    t.mark(o, "#suggestion");
    await sleep(5000);
    t.mark(o, "#end");
  });
}

export const TAKES = { context, story, operations, raw: (o) => story({ ...o, raw: true }) };

export function micFile() {
  const f = path.join(WORK, "mic.wav");
  if (!fs.existsSync(f)) throw new Error("no microphone audio yet: run the narration step first (it writes .work/mic.wav)");
  return f;
}

export { api };
