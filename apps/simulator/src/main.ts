import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { JUDGE_MODEL, PERSONA_MODEL, SIM_ROOT, parseOptions } from "./config.js";
import { ApiDriver } from "./drivers/api.js";
import type { GuestDriver } from "./drivers/driver.js";
import { GuestAppDriver } from "./drivers/guest-app.js";
import { composeGrid, type Tile } from "./grid.js";
import { judge, type Verdict } from "./judge.js";
import { emptyUsage } from "./llm.js";
import { freeze } from "./freeze.js";
import { loadPack, reservationOf, type Pack, type Situation } from "./pack.js";
import { runFile, runSituation, writeRun, type RunResult } from "./run.js";
import { Api, STAFF_CANDIDATES } from "./stack.js";
import { placeWindow, screenSize, tile } from "./windows.js";

type Row = { result: RunResult; verdict: Verdict | null };

const opts = (() => {
  try {
    return parseOptions(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
})();

const VERDICT_COLORS: Record<Verdict["verdict"], string> = { pass: "#15803d", partial: "#b45309", fail: "#b91c1c", fallback: "#7f1d1d" };

function warnAboutConcierge() {
  if (process.env.STAYFIX_CONCIERGE === "rules") console.warn("!! STAYFIX_CONCIERGE=rules in .env: a local api answers from the playbook's rules, not the model");
  const model = process.env.STAYFIX_MODEL || "anthropic/claude-opus-5-5";
  const provider = model.split("/")[0];
  const key = provider === "google" ? process.env.GOOGLE_GENERATIVE_AI_API_KEY : provider === "anthropic" ? process.env.ANTHROPIC_API_KEY : "?";
  if (!key) console.warn(`!! no key for ${model} in .env: a local api would answer from the rules`);
}

async function freezeRun(s: Situation, result: RunResult, verdict: Verdict | null): Promise<void> {
  const res = reservationOf(pack, s);
  if (result.error || !res?.arrivalDate) return void console.warn(`${s.id}: not frozen (${result.error ?? "no pack booking"})`);
  if (verdict?.verdict === "fallback") return void console.warn(`${s.id}: not frozen, Fixie fell back to the rules in this run`);
  const file = await freeze({ situation: s.id, reservationId: res.resourceId, packArrivalDate: res.arrivalDate, snapshot: pack.snapshotAt, since: new Date(result.startedAt), until: new Date() });
  console.log(`${s.id}: frozen to ${file}`);
}

let pack: Pack;

async function main() {
  const startedAt = Date.now();
  const health = await fetch(`${opts.apiUrl}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`the api does not answer at ${opts.apiUrl} (start it with pnpm dev, or pass --api)`);
  if (opts.driver === "ui") {
    const guest = await fetch(opts.guestUrl).catch(() => null);
    if (!guest?.ok) throw new Error(`the guest app does not answer at ${opts.guestUrl} (start it with pnpm dev, or pass --guest)`);
  }
  warnAboutConcierge();

  const api = new Api(opts.apiUrl, opts.staffId);
  if (opts.reset) {
    process.stdout.write("resetting the demo data… ");
    if (!(await api.resetDemo())) throw new Error("the demo reset was refused (DEMO_RESET off, or DEMO_RESET_TOKEN needed)");
    console.log("done");
  }
  const staff = await api.pickStaff(STAFF_CANDIDATES);
  if (!staff) console.warn("!! no colleague on file to read team lines as: fallbacks cannot be detected and jobs are not read");
  if (!staff && opts.freeze) throw new Error("--freeze needs a colleague to read team lines as (a fallback run must never be frozen): pass --staff <id>");
  pack = await loadPack();

  const wanted = opts.ids.length === 0 || opts.ids.includes("ALL") ? pack.situations.map((s) => s.id) : opts.ids;
  const chosen: Situation[] = [];
  for (const id of wanted) {
    const s = pack.situations.find((x) => x.id === id);
    if (!s) console.warn(`${id}: not in the pack`);
    else if (!(await api.stayFor(s, reservationOf(pack, s)))) console.warn(`${id}: the api has no stay for its booking, skipped`);
    else chosen.push(s);
  }
  if (!chosen.length) throw new Error("no situation can run on this seed");

  const slots = Math.min(opts.parallel || chosen.length, chosen.length);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = `${SIM_ROOT}runs/${stamp}`;
  mkdirSync(dir, { recursive: true });
  const ui = opts.driver === "ui";
  const recording = ui && opts.video;
  console.log(`${chosen.length} situation(s), ${slots} at once · ${ui ? `guest app${opts.headed ? " (headed)" : ""}` : "chat api"} · persona ${PERSONA_MODEL} · judge ${opts.judge ? JUDGE_MODEL : "off"} · ${dir}`);

  const browser: Browser | null = ui || (recording && opts.grid) ? await chromium.launch({ headless: !opts.headed, args: ["--disable-features=Translate", "--hide-crash-restore-bubble"] }) : null;
  const rects = opts.headed ? tile(slots, opts.screen ?? screenSize(), opts.size.width / opts.size.height) : [];
  const judgeUsage = emptyUsage();
  const rows: Row[] = [];
  const queue = [...chosen];

  const driverFor = (slot: number): GuestDriver => {
    if (!ui || !browser) return new ApiDriver(opts.apiUrl);
    const rect = rects[slot];
    return new GuestAppDriver({
      browser,
      guestUrl: opts.guestUrl,
      viewport: opts.size,
      scale: opts.scale,
      videoDir: recording ? `${dir}/raw` : null,
      typingDelayMs: opts.typingDelayMs,
      ...(rect ? { place: (page) => placeWindow(page, rect) } : {}),
    });
  };

  async function worker(slot: number) {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const driver = driverFor(slot);
      const result = await runSituation({ driver, opts, api, pack, situation: s, dir });
      let verdict: Verdict | null = null;
      if (result.fallbacks.length) {
        verdict = { verdict: "fallback", headline: `Fixie fell back to the rules ${result.fallbacks.length}×: ${result.fallbacks[0]!.slice(0, 80)}`, checks: [], notes: result.fallbacks.join("\n") };
      } else if (opts.judge && !result.error) {
        try {
          verdict = await judge(s, result, pack.howWeWork, judgeUsage);
        } catch (err) {
          console.warn(`${s.id}: judge failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (verdict) writeFileSync(runFile(dir, s.id, "judge.json"), JSON.stringify(verdict, null, 2));
      if (opts.freeze) await freezeRun(s, result, verdict);
      const verdictLine = verdict ? `${verdict.verdict.toUpperCase()} · ${verdict.headline}` : result.error ? `error · ${result.error}` : "done";
      await driver.status(verdictLine, verdict?.verdict ?? (result.error ? "fail" : "run"));
      await new Promise((r) => setTimeout(r, recording ? 2500 : 0));
      const raw = await driver.close();
      if (raw) {
        result.video = runFile(dir, s.id, "webm");
        renameSync(raw, result.video);
      }
      writeRun(dir, result);
      rows.push({ result, verdict });
      console.log(`${s.id} finished in ${result.seconds}s: ${verdict?.verdict ?? result.error ?? "not judged"}`);
    }
  }
  await Promise.all(Array.from({ length: slots }, (_, i) => worker(i)));

  const order = new Map(chosen.map((s, i) => [s.id, i]));
  rows.sort((a, b) => order.get(a.result.id)! - order.get(b.result.id)!);

  if (browser && recording && opts.grid) {
    const tiles: Tile[] = rows
      .filter((r) => r.result.video)
      .map((r) => ({
        video: r.result.video!,
        verdict: r.verdict ? { text: `${r.verdict.verdict.toUpperCase()} · ${r.verdict.headline}`, color: VERDICT_COLORS[r.verdict.verdict] } : null,
      }));
    process.stdout.write(`composing grid.mp4 from ${tiles.length} recording(s)… `);
    const work = `${dir}/raw`;
    mkdirSync(work, { recursive: true });
    await composeGrid(browser, tiles, opts.size.width / opts.size.height, work, `${dir}/grid.mp4`);
    console.log("done");
  }
  await browser?.close();

  const summary = table(rows);
  const wall = Math.round((Date.now() - startedAt) / 1000);
  const persona = rows.reduce((u, r) => ({ calls: u.calls + r.result.persona.calls, tokens: u.tokens + r.result.persona.inputTokens + r.result.persona.outputTokens }), { calls: 0, tokens: 0 });
  const footer = `wall clock ${wall}s · persona ${persona.calls} calls, ${persona.tokens} tokens · judge ${judgeUsage.calls} calls, ${judgeUsage.inputTokens + judgeUsage.outputTokens} tokens, ${Math.round(judgeUsage.ms / 1000)}s`;
  console.log(`\n${summary}\n${footer}\n`);
  writeFileSync(`${dir}/summary.md`, `# Simulation ${stamp}\n\n${summary}\n\n${footer}\n\n${notes(rows)}`);
  writeFileSync(`${dir}/summary.json`, JSON.stringify({ wallSeconds: wall, personaUsage: persona, judgeUsage, runs: rows.map((r) => ({ ...r.result, lines: undefined, verdict: r.verdict })) }, null, 2));
  console.log(`transcripts, verdicts${recording ? ", videos" : ""}: ${dir}`);
  if (rows.some((r) => r.verdict?.verdict === "fallback")) {
    console.error("!! Fixie fell back to the rules in at least one run: the model failed (see the fallback rows)");
    process.exitCode = 2;
  }
}

function escalated(r: RunResult): string {
  const jobs = r.jobs.length;
  const human = r.presence && r.presence.mode !== "agent";
  if (!jobs && !human) return "no";
  return [jobs ? `${jobs} job${jobs > 1 ? "s" : ""}` : "", human ? "person took over" : ""].filter(Boolean).join(", ");
}

function median(xs: number[]): string {
  if (!xs.length) return "–";
  const s = [...xs].sort((a, b) => a - b);
  return `${s[Math.floor(s.length / 2)]}s`;
}

function table(rows: Row[]): string {
  const head = ["situation", "booking", "turns", "reply (median)", "escalated?", "verdict", "headline"];
  const body = rows.map(({ result: r, verdict: v }) => [
    `${r.id} ${r.title}`,
    r.reservationCode ?? "–",
    String(r.turns),
    median(r.replySeconds) + (r.noReply ? ` (${r.noReply} unanswered)` : ""),
    escalated(r),
    v?.verdict ?? (r.error ? "error" : "–"),
    v?.headline ?? r.error ?? "",
  ]);
  return [head, head.map(() => "---"), ...body].map((cells) => `| ${cells.map((c) => c.replace(/\|/g, "/")).join(" | ")} |`).join("\n");
}

function notes(rows: Row[]): string {
  return rows
    .map(({ result: r, verdict: v }) => {
      const checks = v?.checks.map((c) => `- ${c.result === "ok" ? "✓" : c.result === "miss" ? "✗" : "·"} ${c.name}: ${c.note}`).join("\n") ?? "";
      const skipped = r.events.filter((e) => e.outcome === "skipped").map((e) => e.kind);
      return `## ${r.id} · ${r.title}\n\n${v?.notes ?? r.error ?? ""}\n\n${checks}\n${skipped.length ? `\nEvents not delivered: ${[...new Set(skipped)].join(", ")}\n` : ""}`;
    })
    .join("\n");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
