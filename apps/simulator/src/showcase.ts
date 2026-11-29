// One judged run as the guest app's /parallel replay: what each AI guest and Fixie said, Fixie's real reply
// times and the verdict, with codes and passwords masked.
//   pnpm --filter @stayfix/simulator showcase <run dir> [<older run dir> …]
// A situation missing from the first directory is taken from the next one that has it.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { REPO_ROOT } from "./config.js";
import type { Verdict } from "./judge.js";
import type { RunResult } from "./run.js";
import { knownSecrets, maskSecrets } from "./secrets.js";

const OUT = join(REPO_ROOT, "apps/guest/src/showcase/replay.json");

export type ReplayLine = { who: "guest" | "fixie" | "staff"; name?: string; text: string; at: number };
export type ReplaySituation = { id: string; title: string; language: string; verdict: Verdict["verdict"]; run: string; seconds: number; lines: ReplayLine[] };

const SHOWN = new Set(["guest", "fixie", "staff", "host"]);

/** When each line appeared, from the start: Fixie's replies after their measured reply times; guests' turns share the rest of the run's length. */
function timed(r: RunResult, known: readonly string[]): ReplayLine[] {
  const lines = r.lines.filter((l) => !l.history && SHOWN.has(l.who));
  const replies = [...r.replySeconds];
  const guestTurns = lines.filter((l) => l.who === "guest").length;
  const replied = replies.reduce((a, b) => a + b, 0);
  const guestGap = Math.min(20, Math.max(3, (r.seconds - replied) / Math.max(1, guestTurns)));
  let at = 0;
  let previous: string | null = null;
  return lines.map((l, i) => {
    if (l.who === "guest") at += i === 0 ? 1 : guestGap;
    else if (previous === "guest") at += replies.shift() ?? 5;
    else at += 1.5;
    previous = l.who;
    const who = l.who === "guest" || l.who === "fixie" ? l.who : "staff";
    return { who, ...(who === "staff" && l.name ? { name: l.name } : {}), text: maskSecrets(l.text, known), at: Math.round(at * 10) / 10 };
  });
}

const dirs = process.argv.slice(2).map((d) => resolve(d));
if (!dirs.length) throw new Error("usage: showcase <run dir> [<older run dir> …]");
const known = knownSecrets();
const byId = new Map<string, ReplaySituation>();
for (const dir of dirs) {
  for (const file of readdirSync(dir).filter((f) => /^S\d+\.json$/.test(f))) {
    const id = file.replace(/\.json$/, "");
    const judged = join(dir, `${id}.judge.json`);
    if (byId.has(id) || !existsSync(judged)) continue;
    const r = JSON.parse(readFileSync(join(dir, file), "utf8")) as RunResult;
    const v = JSON.parse(readFileSync(judged, "utf8")) as Verdict;
    const lines = timed(r, known);
    if (!lines.length) continue;
    byId.set(id, { id, title: r.title, language: r.language, verdict: v.verdict, run: basename(dir), seconds: lines.at(-1)!.at, lines });
  }
}
const situations = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
writeFileSync(OUT, `${JSON.stringify({ situations }, null, 1)}\n`);
console.log(`${OUT}: ${situations.map((s) => `${s.id}=${s.verdict}@${s.run}`).join(" ")}`);
