import { writeFileSync } from "node:fs";
import type { Browser, BrowserContext, Page } from "playwright";
import type { Options } from "./config.js";
import { fire, isGuestBeat, type FiredEvent } from "./events.js";
import { emptyUsage, type Usage } from "./llm.js";
import { historyOf, reservationOf, type Pack, type Situation } from "./pack.js";
import { nextGuestTurn, type Line, type Persona } from "./persona.js";
import type { Api, GuestMessage, GuestSnapshot, Job } from "./stack.js";
import { BANNER_SCRIPT, banner, placeWindow, type Rect } from "./windows.js";

export type RunResult = {
  id: string;
  title: string;
  reservationCode: string | null;
  standIn: boolean;
  language: string;
  conversationId: string | null;
  turns: number;
  seconds: number;
  replySeconds: number[];
  noReply: number;
  lines: Line[];
  events: FiredEvent[];
  caseView: GuestSnapshot["case"];
  presence: GuestSnapshot["presence"] | null;
  jobs: Job[];
  teamLines: string[];
  stay: Record<string, unknown> | null;
  persona: Usage;
  error?: string;
};

export type LiveRun = { result: RunResult; page: Page | null; context: BrowserContext | null; title: string };

/** Title bar and toolbar of a headed Chromium window, above the page. */
const WINDOW_CHROME = 87;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function toLine(m: GuestMessage): Line {
  if (m.role === "guest") return { who: "guest", text: m.text };
  if (m.role === "agent") return { who: "fixie", text: m.text };
  if (m.role === "staff") return { who: "staff", name: m.author?.name ?? "colleague", text: m.text };
  return { who: "system", text: m.text };
}

const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export async function runSituation(args: {
  browser: Browser | null;
  rect: Rect | null;
  opts: Options;
  api: Api;
  pack: Pack;
  situation: Situation;
  dir: string;
}): Promise<LiveRun> {
  const { browser, rect, opts, api, pack, situation: s, dir } = args;
  const started = Date.now();
  const title = `${s.id} · ${s.title}`;
  const result: RunResult = {
    id: s.id,
    title: s.title,
    reservationCode: null,
    standIn: false,
    language: "en",
    conversationId: null,
    turns: 0,
    seconds: 0,
    replySeconds: [],
    noReply: 0,
    lines: [],
    events: [],
    caseView: null,
    presence: null,
    jobs: [],
    teamLines: [],
    stay: null,
    persona: emptyUsage(),
  };
  let page: Page | null = null;
  let context: BrowserContext | null = null;
  try {
    const stay = await api.stayFor(s);
    if (!stay) throw new Error("no stay in the seed plays this situation");
    const conversationId = stay.session.conversationId;
    const packRes = reservationOf(pack, s);
    result.reservationCode = stay.code;
    result.standIn = stay.standIn;
    result.conversationId = conversationId;
    result.language = packRes?.guest?.preferredLanguage?.slice(0, 2) || stay.session.stay.reservation.language || "en";
    result.stay = { reservation: stay.session.stay.reservation, unit: stay.session.stay.unit };
    const persona: Persona = {
      situation: s,
      guestName: stay.session.stay.reservation.guestName,
      language: result.language,
      ...(packRes ? { reservation: packRes } : {}),
      history: stay.standIn ? [] : historyOf(pack, s),
      standIn: stay.standIn,
    };

    if (browser) {
      const viewport = rect ? { width: rect.width, height: Math.max(300, rect.height - WINDOW_CHROME) } : { width: 420, height: 860 };
      context = await browser.newContext({ viewport, ...(opts.video ? { recordVideo: { dir, size: viewport } } : {}) });
      await context.addInitScript(BANNER_SCRIPT);
      page = await context.newPage();
      if (rect) await placeWindow(page, rect).catch(() => undefined);
      await page.goto(`${opts.guestUrl}/chat?r=${encodeURIComponent(stay.code)}`);
      await page.locator("form textarea").waitFor({ timeout: 30_000 });
    }
    const say = (line: string, tone: Parameters<typeof banner>[3] = "run") => (page ? banner(page, title, line, tone) : Promise.resolve());
    await say(`${persona.guestName} · ${stay.code}${stay.standIn ? " (stand-in stay)" : ""} · starting`);

    const events = [...s.whatCanStillHappen].sort((a, b) => a.at.localeCompare(b.at));
    let cursor = 0;
    let stuck = 0;
    const beatsLeft = () => events.slice(cursor).filter(isGuestBeat).length;

    const thread = async () => (await api.snapshot(conversationId)).messages.filter((m) => !m.internal).map(toLine);

    for (let turn = 0; turn < opts.maxTurns; turn++) {
      while (cursor < events.length && !isGuestBeat(events[cursor]!)) {
        const ev = events[cursor++]!;
        const fired = await fire({ api, conversationId, reservationCode: stay.code, situationId: s.id }, ev);
        result.events.push(fired);
        await say(`${ev.at.slice(11, 16)} ${ev.kind.replace(/_/g, " ")} · ${ev.by}: ${fired.outcome === "fired" ? fired.note : "not wired yet"}`, "event");
        await sleep(1200);
      }
      const beat = cursor < events.length ? events[cursor]! : null;
      const lines = await thread();
      await say(`turn ${turn + 1} · guest is typing…`);
      const next = await nextGuestTurn(persona, lines, beat, beatsLeft(), turn, opts.maxTurns, result.persona);
      if (beat && (next.usedBeat || next.skipBeat || stuck >= 3)) {
        if (next.skipBeat) result.events.push({ at: beat.at, kind: beat.kind, by: beat.by, text: beat.text, outcome: "skipped", note: "its condition did not come true" });
        cursor++;
        stuck = 0;
      } else if (beat) stuck++;
      if (!next.message) break;

      const before = (await api.snapshot(conversationId)).messages.length;
      const sentAt = Date.now();
      if (page) {
        const box = page.locator("form textarea");
        await box.click();
        if (opts.typingDelayMs) await box.pressSequentially(next.message, { delay: opts.typingDelayMs });
        else await box.fill(next.message);
        await page.locator("form button[type=submit]").click();
      } else {
        throw new Error("--headless runs need a browser page to send through the guest app");
      }
      result.turns++;
      await say(`turn ${turn + 1} · Fixie is answering…`);
      const replied = await waitForReply(api, conversationId, before, opts);
      if (replied) result.replySeconds.push(Math.round((replied - sentAt) / 100) / 10);
      else result.noReply++;
      if (next.done) break;
    }

    const snap = await api.snapshot(conversationId);
    result.lines = snap.messages.filter((m) => !m.internal).map(toLine);
    result.caseView = snap.case;
    result.presence = snap.presence;
    if (snap.case) result.jobs = await api.jobsOfCase(snap.case.caseId).catch(() => []);
    result.teamLines = (await api.teamLines(conversationId).catch(() => [])).map((m) => `${m.author?.name ?? m.role}: ${m.text}`);
    await say(`done · ${result.turns} turns · judging…`);
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
    if (page) await banner(page, title, `error: ${short(result.error, 120)}`, "fail");
  }
  result.seconds = Math.round((Date.now() - started) / 1000);
  writeFileSync(`${dir}/${s.id}.json`, JSON.stringify(result, null, 2));
  writeFileSync(`${dir}/${s.id}.md`, transcript(result));
  return { result, page, context, title };
}

/** When the first answer after the guest's message came, once the thread has been quiet a moment; null if none came. */
async function waitForReply(api: Api, conversationId: string, before: number, opts: Options): Promise<number | null> {
  const deadline = Date.now() + opts.replyTimeoutMs;
  let firstAt: number | null = null;
  let count = -1;
  let quietSince = Date.now();
  let humanSince: number | null = null;
  while (Date.now() < deadline) {
    await sleep(1500);
    const snap = await api.snapshot(conversationId).catch(() => null);
    if (!snap) continue;
    const msgs = snap.messages;
    const answered = msgs.slice(before).some((m) => m.role !== "guest");
    if (answered && firstAt === null) firstAt = Date.now();
    if (msgs.length !== count) {
      count = msgs.length;
      quietSince = Date.now();
    }
    if (answered && msgs.at(-1)?.role !== "guest" && Date.now() - quietSince >= opts.quietMs) return firstAt;
    if (snap.presence.mode !== "agent") {
      humanSince ??= Date.now();
      if (Date.now() - humanSince > 45_000) return firstAt;
    }
  }
  return firstAt;
}

export function transcript(r: RunResult): string {
  const out = [`# ${r.id} · ${r.title}`, ``, `stay ${r.reservationCode}${r.standIn ? " (stand-in)" : ""} · ${r.turns} turns · ${r.seconds}s`, ``];
  for (const l of r.lines) out.push(`**${l.who === "staff" ? (l.name ?? "staff") : l.who}:** ${l.text}`, ``);
  if (r.events.length) {
    out.push(`## Events`, ``);
    for (const e of r.events) out.push(`- ${e.at} ${e.kind} (${e.by}): ${e.outcome}, ${e.note}`);
    out.push(``);
  }
  out.push(`## Case`, ``, "```json", JSON.stringify({ case: r.caseView, presence: r.presence, jobs: r.jobs }, null, 2), "```", ``);
  if (r.teamLines.length) out.push(`## Team lines`, ``, ...r.teamLines.map((t) => `- ${t}`), ``);
  if (r.error) out.push(`## Error`, ``, r.error, ``);
  return out.join("\n");
}
