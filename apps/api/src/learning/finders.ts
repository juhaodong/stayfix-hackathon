import type { TeamKind } from "@stayfix/contracts";
import { FALLBACK_PLAYBOOK_ID, type Playbook } from "@stayfix/playbook";

/**
 * The learner's two finders, as rules over closed cases. Pure: the learner loads the
 * cases and leaves out the ones a published proposal already used; these say what repeats. No
 * model, so the same cases always give the same findings.
 */

/** A closed case as the finders read it. */
export interface ClosedCase {
  id: string;
  /** Never null here: document requests are left out. */
  playbookId: string | null;
  summary: string;
  openedAt: Date;
  closedAt: Date;
  /** What the guest wrote before people took over (or, when nobody had to, in the report): never what was said after the fix. */
  guestText: string;
  /** What people wrote to the guest; no team-only notes, no concierge set phrases, no system lines. */
  staffText: string;
  /** The guest's names, so nothing learned from the case can carry them. */
  guestNames: string[];
  /** Teams that got a ticket for it. */
  teams: TeamKind[];
  /** The self-serve steps did not help: self_serve → escalated, and not because the guest asked for a person. */
  selfServeFailed: boolean;
  /** When it went to people, if it did. */
  escalatedAt: Date | null;
}

/** Fewer cases than this are not a pattern. */
export const MIN_CASES = 4;
/** A plain word only counts against at least this many cases without it (a control group). */
export const MIN_CONTROL = 2;

const STOP = new Set(
  (
    "a an the and or but if then so to of in on at by for with from up down out off over into onto about after before again " +
    "is are was were be been being am do does did doing done have has had having will would can could should may might must " +
    "not no nor none never only just very too also still even yet now here there when where why how what which who whom whose " +
    "this that these those it its it's i me my we our you your they them their he she his her him us all any some each every " +
    "more most other another such same own than one two get got gets getting go goes going went make made let lets please " +
    "hi hello hey thanks thank ok okay yes yeah guest guests apartment room flat work works working worked help seems seem " +
    "won wo ca t don isn doesn didn can cannot wont dont cant s re ll ve d m"
  ).split(/\s+/),
);

/** Lower-case words, contractions written out, no stop words. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/n['’]t\b/g, " not")
    .split(/[^a-z0-9äöüß]+/)
    .filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w));
}

/** Like the concierge's classifier: is one of the signals in the text, as whole words? */
const normalise = (text: string) => ` ${text.toLowerCase().replace(/n['’]t\b/g, " not").replace(/[^a-z0-9äöüß]+/g, " ").trim()} `;
const mentions = (text: string, signals: string[]) => signals.some((s) => normalise(text).includes(normalise(s)));

/**
 * A code a display shows ("F28", "E3", "H01"): capital letters then digits, the way the guests
 * wrote it in most of the cases. "h2o" or "a12" in lower case are words, not codes.
 */
function isCode(word: string, cases: ClosedCase[]): boolean {
  if (!/^[a-z]{1,2}\d{1,3}$/.test(word)) return false;
  const asCode = new RegExp(`(^|[^A-Za-z0-9])${word.toUpperCase()}([^A-Za-z0-9]|$)`);
  return cases.filter((c) => asCode.test(c.guestText)).length * 2 > cases.length;
}

/** All the words a playbook already knows about: a fact it already uses is not news. */
function vocabulary(p: Playbook): Set<string> {
  const texts = [
    p.title,
    ...p.signals,
    ...p.intake.map((q) => q.question),
    ...(p.selfServe?.fallbackSteps ?? []),
    ...p.escalateWhen.flatMap((c) => (c.kind === "guest_says" ? c.anyOf : [])),
    ...Object.values(p.guestComms),
  ];
  return new Set(texts.flatMap(words));
}

const count = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

export interface NewPattern {
  /** The word the cases share most, e.g. "hob". */
  keyword: string;
  /** Other words more than half of them share (at least one: a single shared word is no pattern). */
  shared: string[];
  caseIds: string[];
  /** Closed without any team but guest communication: a person solved it in the chat. */
  solvedInChat: string[];
  /** Needed a visit: a ticket for a team other than guest communication. */
  visited: string[];
  /** The team that went most often, when any did. */
  visitTeam: TeamKind | null;
  /** What people told the guest most often in the cases solved in the chat ("child lock"), with those cases. */
  fix: { phrase: string; caseIds: string[] } | null;
  /** Median minutes from report to closed, for the cases solved in the chat. */
  minutesInChat: number | null;
}

/**
 * Finder 1: cases filed under the fallback ("anything else") whose summaries share words. One
 * pattern per word, biggest first; a word whose cases mostly belong to a bigger pattern is the
 * same pattern. Cases an existing playbook would now catch are not in the pool, words it already
 * listens for don't count, and the cases must share at least two words.
 */
export function findNewPatterns(cases: ClosedCase[], known: readonly Playbook[]): NewPattern[] {
  const others = known.filter((p) => p.id !== FALLBACK_PLAYBOOK_ID);
  const pool = cases.filter((c) => c.playbookId === FALLBACK_PLAYBOOK_ID && !others.some((p) => mentions(c.summary, p.signals)));
  const covered = new Set(others.flatMap((p) => p.signals.flatMap(words)));
  const byWord = new Map<string, ClosedCase[]>();
  for (const c of pool) {
    for (const w of new Set(words(c.summary))) byWord.set(w, [...(byWord.get(w) ?? []), c]);
  }
  const ranked = [...byWord.entries()].filter(([w, cs]) => cs.length >= MIN_CASES && !covered.has(w)).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

  const taken: Set<string>[] = [];
  const patterns: NewPattern[] = [];
  for (const [keyword, group] of ranked) {
    const ids = new Set(group.map((c) => c.id));
    if (taken.some((t) => [...ids].filter((id) => t.has(id)).length > ids.size / 2)) continue;
    taken.push(ids);
    const p = describeGroup(keyword, group);
    if (p.shared.length) patterns.push(p);
  }
  return patterns;
}

function describeGroup(keyword: string, group: ClosedCase[]): NewPattern {
  const shared = count(group.flatMap((c) => [...new Set(words(c.summary))]))
    .filter(([w, n]) => w !== keyword && n > group.length / 2)
    .map(([w]) => w);
  const visitedCases = group.filter((c) => c.teams.some((t) => t !== "guest_communication"));
  const inChat = group.filter((c) => !visitedCases.includes(c));
  const visitTeam = (count(visitedCases.flatMap((c) => c.teams.filter((t) => t !== "guest_communication")))[0]?.[0] as TeamKind | undefined) ?? null;

  // The phrase people used most in the cases solved in the chat: two words, both meaningful.
  const bigrams = (text: string) => {
    const ws = words(text);
    return [...new Set(ws.slice(1).map((w, i) => `${ws[i]} ${w}`))];
  };
  // Ties go to the phrase least said where it did not help (it's what made the difference).
  const elsewhere = (phrase: string) => visitedCases.filter((c) => bigrams(c.staffText).includes(phrase)).length;
  const top = count(inChat.flatMap((c) => bigrams(c.staffText))).sort((a, b) => b[1] - a[1] || elsewhere(a[0]) - elsewhere(b[0]) || a[0].localeCompare(b[0]))[0];
  const fix = top && top[1] > inChat.length / 2 ? { phrase: top[0], caseIds: inChat.filter((c) => bigrams(c.staffText).includes(top[0])).map((c) => c.id) } : null;

  const minutes = inChat.map((c) => (c.closedAt.getTime() - c.openedAt.getTime()) / 60_000).sort((a, b) => a - b);
  return {
    keyword,
    shared,
    caseIds: group.map((c) => c.id),
    solvedInChat: inChat.map((c) => c.id),
    visited: visitedCases.map((c) => c.id),
    visitTeam,
    fix,
    minutesInChat: minutes.length ? Math.round(minutes[Math.floor(minutes.length / 2)]!) : null,
  };
}

export interface ChangePattern {
  playbookId: string;
  /** The fact as the guests wrote it ("F28"). */
  fact: string;
  /** True when it is a code a display shows, not an ordinary word. */
  isCode: boolean;
  /** Cases where the guest said it. */
  caseIds: string[];
  /** Of those, the ones where the self-serve steps did not help. */
  failed: string[];
  /** Average minutes the guest spent on the steps before people took over, in the failed cases. */
  minutesLost: number | null;
}

/**
 * Finder 2: within one playbook with self-serve steps, a fact the guest said before people took
 * over that goes with the steps failing: nearly every case with it failed. A plain word needs a
 * control group (cases without it) where the steps failed clearly less often; a display code
 * counts on its own. Codes first, then the most cases. One per playbook.
 */
export function findChanges(cases: ClosedCase[], known: readonly Playbook[]): ChangePattern[] {
  const out: ChangePattern[] = [];
  for (const p of known) {
    if (!p.selfServe || p.id === FALLBACK_PLAYBOOK_ID) continue;
    const pool = cases.filter((c) => c.playbookId === p.id);
    if (pool.length < MIN_CASES) continue;
    const knownWords = vocabulary(p);
    const byWord = new Map<string, ClosedCase[]>();
    for (const c of pool) {
      for (const w of new Set(words(c.guestText))) if (!knownWords.has(w)) byWord.set(w, [...(byWord.get(w) ?? []), c]);
    }
    const candidates = [...byWord.entries()]
      .map(([w, withIt]) => {
        const failed = withIt.filter((c) => c.selfServeFailed);
        const without = pool.filter((c) => !withIt.includes(c));
        const rate = failed.length / withIt.length;
        const baseline = without.length ? without.filter((c) => c.selfServeFailed).length / without.length : null;
        return { w, withIt, failed, without, rate, baseline, code: isCode(w, withIt) };
      })
      .filter((x) => x.withIt.length >= MIN_CASES && x.rate >= 0.8)
      .filter((x) => (x.baseline === null ? x.code : x.rate - x.baseline >= 0.3 && (x.code || x.without.length >= MIN_CONTROL)))
      .sort((a, b) => Number(b.code) - Number(a.code) || b.withIt.length - a.withIt.length || a.w.localeCompare(b.w));
    const best = candidates[0];
    if (!best) continue;
    const lost = best.failed.filter((c) => c.escalatedAt).map((c) => (c.escalatedAt!.getTime() - c.openedAt.getTime()) / 60_000);
    out.push({
      playbookId: p.id,
      fact: best.code ? best.w.toUpperCase() : best.w,
      isCode: best.code,
      caseIds: best.withIt.map((c) => c.id),
      failed: best.failed.map((c) => c.id),
      minutesLost: lost.length ? Math.round(lost.reduce((a, b) => a + b, 0) / lost.length) : null,
    });
  }
  return out;
}
