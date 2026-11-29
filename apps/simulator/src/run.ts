import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Options } from "./config.js";
import { TakenOver, type GuestDriver, type Tone } from "./drivers/driver.js";
import { fire, isGuestBeat, type FiredEvent } from "./events.js";
import { emptyUsage, type Usage } from "./llm.js";
import { historyOf, reservationOf, type Pack, type Situation } from "./pack.js";
import { nextGuestTurn, type Line, type Persona } from "./persona.js";
import type { Api, GuestMessage, GuestSnapshot, Job } from "./stack.js";

export type RunResult = {
  id: string;
  title: string;
  reservationCode: string | null;
  language: string;
  conversationId: string | null;
  startedAt: string;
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
  /** Turns where the model failed and the playbook's rules answered instead. */
  fallbacks: string[];
  stay: Record<string, unknown> | null;
  persona: Usage;
  video: string | null;
  error?: string;
};

const FALLBACK_NOTE = /^Fixie could not answer: /;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function toLine(m: GuestMessage, startedAt: string): Line {
  const base = m.createdAt < startedAt ? { history: true } : {};
  if (m.role === "guest") return { ...base, who: "guest", text: m.text };
  const name = m.author?.name;
  if (m.role === "agent" && (!name || name === "Fixie")) return { ...base, who: "fixie", text: m.text };
  if (m.role === "agent") return { ...base, who: "host", name, text: m.text };
  if (m.role === "staff") return { ...base, who: "staff", name: name ?? "colleague", text: m.text };
  return { ...base, who: "system", text: m.text };
}

const visible = (m: GuestMessage) => !m.internal && (!m.audience || m.audience === "everyone");

export async function runSituation(args: { driver: GuestDriver; opts: Options; api: Api; pack: Pack; situation: Situation; dir: string }): Promise<RunResult> {
  const { driver, opts, api, pack, situation: s, dir } = args;
  const started = Date.now();
  const startedAt = new Date(await api.serverNow()).toISOString();
  const result: RunResult = {
    id: s.id,
    title: s.title,
    reservationCode: null,
    language: "en",
    conversationId: null,
    startedAt,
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
    fallbacks: [],
    stay: null,
    persona: emptyUsage(),
    video: null,
  };
  const say = (line: string, tone: Tone = "run") => driver.status(line, tone);
  try {
    const packRes = reservationOf(pack, s);
    const stay = await api.stayFor(s, packRes);
    if (!stay) throw new Error("the api has no stay for this situation's booking");
    const conversationId = stay.session.conversationId;
    result.reservationCode = stay.code;
    result.conversationId = conversationId;
    result.language = packRes?.guest?.preferredLanguage?.slice(0, 2) || stay.session.stay.reservation.language || "en";
    result.stay = { reservation: stay.session.stay.reservation, unit: stay.session.stay.unit };
    const persona: Persona = {
      situation: s,
      guestName: stay.session.stay.reservation.guestName,
      language: result.language,
      ...(packRes ? { reservation: packRes } : {}),
      history: historyOf(pack, s),
    };

    const held = (await api.snapshot(conversationId)).presence;
    if (held.mode !== "agent" && !opts.keepColleague) {
      const ok = await api.handBack(conversationId);
      result.events.push({ at: startedAt, kind: "setup", by: "simulator", text: `${held.staffName ?? "A colleague"} held the chat (${held.mode})`, outcome: ok ? "fired" : "skipped", note: ok ? "handed back to Fixie" : "could not hand it back" });
    }

    await driver.open({ code: stay.code, reservationId: stay.reservationId, conversationId, token: stay.session.token, title: `${s.id} · ${s.title}` });
    await say(`${persona.guestName} · booking ${stay.code} · starting`);

    const events = [...s.whatCanStillHappen].sort((a, b) => a.at.localeCompare(b.at));
    let cursor = 0;
    let stuck = 0;
    const beatsLeft = () => events.slice(cursor).filter(isGuestBeat).length;
    const thread = async () => (await api.snapshot(conversationId)).messages.filter(visible).map((m) => toLine(m, startedAt));

    for (let turn = 0; turn < opts.maxTurns; turn++) {
      while (cursor < events.length && !isGuestBeat(events[cursor]!)) {
        const ev = events[cursor++]!;
        const fired = await fire({ api, conversationId, reservationCode: stay.code, situationId: s.id }, ev);
        result.events.push(fired);
        await say(`${ev.at.slice(11, 16)} ${ev.kind.replace(/_/g, " ")} · ${ev.by}: ${fired.outcome === "fired" ? fired.note : "not wired yet"}`, "event");
        await sleep(1200);
      }
      const beat = cursor < events.length ? events[cursor]! : null;
      await say(`turn ${turn + 1} · guest is typing…`);
      const next = await nextGuestTurn(persona, await thread(), beat, beatsLeft(), turn, opts.maxTurns, result.persona, stuck >= 2);
      if (beat && (next.usedBeat || next.skipBeat || stuck >= 2)) {
        const ev = { at: beat.at, kind: beat.kind, by: beat.by, text: beat.text };
        if (next.skipBeat) result.events.push({ ...ev, outcome: "skipped", note: "its condition did not come true" });
        else if (!next.usedBeat && next.message) result.events.push({ ...ev, outcome: "fired", note: "the persona was told to bring it in with this message" });
        else if (!next.usedBeat) result.events.push({ ...ev, outcome: "skipped", note: "the persona did not bring it in" });
        cursor++;
        stuck = 0;
      } else if (beat) stuck++;
      if (!next.message) break;

      const now = await api.snapshot(conversationId);
      const tookOver = (who: string) => result.events.push({ at: new Date().toISOString(), kind: "setup", by: "simulator", text: who, outcome: "skipped", note: "the simulated guest stops" });
      if (now.presence.mode !== "agent") {
        tookOver(`${now.presence.staffName ?? "A colleague"} took the chat (${now.presence.mode})`);
        break;
      }

      const before = now.messages.length;
      const sentAt = Date.now();
      const sent = await driver.send(next.message).then(
        () => true,
        (err: unknown) => {
          if (err instanceof TakenOver) return false;
          throw err;
        },
      );
      if (!sent) {
        tookOver("A colleague took the chat");
        break;
      }
      result.turns++;
      await say(`turn ${turn + 1} · Fixie is answering…`);
      const replied = await waitForReply(api, conversationId, before, opts);
      if (replied) result.replySeconds.push(Math.round((replied - sentAt) / 100) / 10);
      else result.noReply++;
      if (next.done) break;
    }

    const snap = await api.snapshot(conversationId);
    result.lines = snap.messages.filter(visible).map((m) => toLine(m, startedAt));
    result.caseView = snap.case;
    result.presence = snap.presence;
    const cases = new Set([...(snap.case ? [snap.case.caseId] : []), ...(await api.casesWithJobs(conversationId).catch(() => []))]);
    const jobs = (await Promise.all([...cases].map((id) => api.jobsOfCase(id).catch(() => [])))).flat();
    result.jobs = jobs.filter((j) => j.caseId === snap.case?.caseId || !j.createdAt || j.createdAt >= startedAt);
    const team = await api.teamLines(conversationId, startedAt).catch(() => []);
    result.teamLines = team.map((m) => `${m.author?.name ?? m.role}: ${m.text}`);
    result.fallbacks = team.filter((m) => FALLBACK_NOTE.test(m.text)).map((m) => m.text.replace(FALLBACK_NOTE, ""));
    const fell = result.fallbacks.length;
    await say(fell ? `done · ${result.turns} turns · Fixie fell back ${fell}× · judging…` : `done · ${result.turns} turns · judging…`, fell ? "fallback" : "run");
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
    await say(`error: ${result.error.slice(0, 120)}`, "fail");
  }
  result.seconds = Math.round((Date.now() - started) / 1000);
  return result;
}

/** A file in the run folder named after a situation; an id that is not a plain name is refused. */
export function runFile(dir: string, id: string, ext: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`situation id ${JSON.stringify(id)} is not a plain name`);
  return join(dir, `${id}.${ext}`);
}

export function writeRun(dir: string, r: RunResult): void {
  writeFileSync(runFile(dir, r.id, "json"), JSON.stringify(r, null, 2));
  writeFileSync(runFile(dir, r.id, "md"), transcript(r));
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

export function speaker(l: Line): string {
  if (l.who === "staff" || l.who === "host") return `${l.who} (${l.name ?? "?"})`;
  return l.who;
}

export function transcript(r: RunResult): string {
  const out = [`# ${r.id} · ${r.title}`, ``, `booking ${r.reservationCode} · ${r.turns} turns · ${r.seconds}s`, ``];
  const history = r.lines.filter((l) => l.history);
  if (history.length) out.push(`## Before the run`, ``, ...history.map((l) => `- ${speaker(l)}: ${l.text}`), ``, `## The run`, ``);
  for (const l of r.lines.filter((x) => !x.history)) out.push(`**${speaker(l)}:** ${l.text}`, ``);
  if (r.fallbacks.length) out.push(`## Fallbacks`, ``, ...r.fallbacks.map((f) => `- ${f}`), ``);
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
