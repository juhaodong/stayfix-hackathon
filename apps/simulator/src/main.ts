import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { JUDGE_MODEL, PERSONA_MODEL, SIM_ROOT, parseOptions } from "./config.js";
import { judge, type Verdict } from "./judge.js";
import { emptyUsage } from "./llm.js";
import { loadPack, type Situation } from "./pack.js";
import { runSituation, type LiveRun } from "./run.js";
import { Api, STAFF_CANDIDATES } from "./stack.js";
import { banner, screenSize, tile } from "./windows.js";

type Row = { run: LiveRun; verdict: Verdict | null };

const opts = parseOptions(process.argv.slice(2));
const holdSeconds = Number(process.env.SIM_HOLD_SECONDS ?? 20);

async function main() {
  const startedAt = Date.now();
  const health = await fetch(`${opts.apiUrl}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`the api does not answer at ${opts.apiUrl} (start it with pnpm dev, or pass --api)`);
  const guest = await fetch(opts.guestUrl).catch(() => null);
  if (!guest?.ok) throw new Error(`the guest app does not answer at ${opts.guestUrl} (start it with pnpm dev, or pass --guest)`);

  const api = new Api(opts.apiUrl, opts.staffId);
  if (opts.reset) {
    process.stdout.write("resetting the demo data… ");
    console.log((await api.resetDemo()) ? "done" : "refused (DEMO_RESET off or a token is needed)");
  }
  await api.pickStaff(STAFF_CANDIDATES);
  const pack = await loadPack();

  const wanted = opts.ids.length === 0 || opts.ids.includes("ALL") ? pack.situations.map((s) => s.id) : opts.ids;
  const chosen: Situation[] = [];
  for (const id of wanted) {
    const s = pack.situations.find((x) => x.id === id);
    if (!s) console.warn(`${id}: not in the pack`);
    else if (!(await api.stayFor(s))) console.warn(`${id}: no stay in this seed plays it, skipped`);
    else chosen.push(s);
  }
  if (!chosen.length) throw new Error("no situation can run on this seed");

  const slots = Math.min(opts.parallel || chosen.length, chosen.length);
  const rects = opts.headless ? [] : tile(slots, opts.screen ?? screenSize());
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = `${SIM_ROOT}runs/${stamp}`;
  mkdirSync(dir, { recursive: true });
  console.log(`${chosen.length} situation(s), ${slots} at once · persona ${PERSONA_MODEL} · judge ${opts.judge ? JUDGE_MODEL : "off"} · ${dir}`);

  const browser: Browser = await chromium.launch({ headless: opts.headless, args: ["--disable-features=Translate", "--hide-crash-restore-bubble"] });
  const judgeUsage = emptyUsage();
  const rows: Row[] = [];
  const queue = [...chosen];
  const pooled = slots < chosen.length;

  async function worker(slot: number) {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const run = await runSituation({ browser, rect: rects[slot] ?? null, opts, api, pack, situation: s, dir });
      let verdict: Verdict | null = null;
      if (opts.judge && !run.result.error) {
        try {
          verdict = await judge(s, run.result, pack.howWeWork, judgeUsage);
          writeFileSync(`${dir}/${s.id}.judge.json`, JSON.stringify(verdict, null, 2));
        } catch (err) {
          console.warn(`${s.id}: judge failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (run.page) {
        const line = verdict ? `${verdict.verdict.toUpperCase()} · ${verdict.headline}` : run.result.error ? `error · ${run.result.error}` : "done";
        await banner(run.page, run.title, line, verdict?.verdict ?? (run.result.error ? "fail" : "run"));
      }
      rows.push({ run, verdict });
      console.log(`${s.id} finished in ${run.result.seconds}s: ${verdict?.verdict ?? run.result.error ?? "not judged"}`);
      if (pooled) await closeRun(run, dir, 5);
    }
  }
  await Promise.all(Array.from({ length: slots }, (_, i) => worker(i)));

  const order = new Map(chosen.map((s, i) => [s.id, i]));
  rows.sort((a, b) => order.get(a.run.result.id)! - order.get(b.run.result.id)!);
  const summary = table(rows);
  const wall = Math.round((Date.now() - startedAt) / 1000);
  const persona = rows.reduce((u, r) => ({ calls: u.calls + r.run.result.persona.calls, tokens: u.tokens + r.run.result.persona.inputTokens + r.run.result.persona.outputTokens }), { calls: 0, tokens: 0 });
  const footer = `wall clock ${wall}s · persona ${persona.calls} calls, ${persona.tokens} tokens · judge ${judgeUsage.calls} calls, ${judgeUsage.inputTokens + judgeUsage.outputTokens} tokens, ${Math.round(judgeUsage.ms / 1000)}s`;
  console.log(`\n${summary}\n${footer}\n`);
  writeFileSync(`${dir}/summary.md`, `# Simulation ${stamp}\n\n${summary}\n\n${footer}\n\n${notes(rows)}`);
  writeFileSync(`${dir}/summary.json`, JSON.stringify({ wallSeconds: wall, personaUsage: persona, judgeUsage, runs: rows.map((r) => ({ ...r.run.result, lines: undefined, verdict: r.verdict })) }, null, 2));

  if (!pooled && !opts.headless) {
    console.log(`windows stay open ${holdSeconds}s (SIM_HOLD_SECONDS)…`);
    await Promise.all(rows.map((r) => closeRun(r.run, dir, holdSeconds)));
  }
  await browser.close();
  console.log(`transcripts, verdicts${opts.video ? ", videos" : ""}: ${dir}`);
}

async function closeRun(run: LiveRun, dir: string, afterSeconds: number) {
  await new Promise((r) => setTimeout(r, afterSeconds * 1000));
  const video = run.page?.video();
  await run.context?.close();
  if (video) {
    await video.saveAs(`${dir}/${run.result.id}.webm`).catch(() => undefined);
    await video.delete().catch(() => undefined);
  }
}

function escalated(r: LiveRun["result"]): string {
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
  const head = ["situation", "stay", "turns", "reply (median)", "escalated?", "verdict", "headline"];
  const body = rows.map(({ run: { result: r }, verdict: v }) => [
    `${r.id} ${r.title}`,
    `${r.reservationCode ?? "–"}${r.standIn ? "*" : ""}`,
    String(r.turns),
    median(r.replySeconds) + (r.noReply ? ` (${r.noReply} unanswered)` : ""),
    escalated(r),
    v?.verdict ?? (r.error ? "error" : "–"),
    v?.headline ?? r.error ?? "",
  ]);
  const lines = [head, head.map(() => "---"), ...body].map((cells) => `| ${cells.map((c) => c.replace(/\|/g, "/")).join(" | ")} |`);
  const standIns = rows.some((r) => r.run.result.standIn) ? "\n\n\\* stand-in stay from the generated seed (the api does not know the pack's reservation yet)" : "";
  return lines.join("\n") + standIns;
}

function notes(rows: Row[]): string {
  return rows
    .map(({ run: { result: r }, verdict: v }) => {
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
