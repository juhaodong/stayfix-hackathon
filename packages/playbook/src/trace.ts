import type { PlaybookProgress, PlaybookStage, Severity, TeamKind } from "@stayfix/contracts";
import { describe, fill } from "./engine.js";
import type { Playbook } from "./types.js";

/**
 * Where a case is in its playbook: the Work tab's "Playbook", as data.
 * Pure: the api gathers the facts of one case and writes the result as `guest_case.playbook_trace` in
 * the same transaction as the events that move it. Every sentence is a template, never a model.
 * Team only: it names rules, jobs and tips.
 */

export interface TraceEscalation {
  at: Date;
  firedRules: string[];
  opened: string[];
  skipped: { templateId: string; reason: string }[];
  selfHelp: { outcome: "worked" | "still_not_working" | "asked_for_person" | "skipped" | "not_offered"; tries: number; rounds: number; skippedBy: string | null } | null;
}

export interface TraceFacts {
  playbook: Playbook;
  revision: number | null;
  /** When the case was opened. */
  startedAt: Date;
  /** The guest's first words about the problem (matched against the playbook's signals). */
  guestText: string | null;
  /** Values for the templates' {placeholders} (the apartment's code). */
  vars?: Record<string, unknown>;
  /** The guest's first name, for the step lines ("Anna tried twice"). */
  guestFirst: string | null;
  severity: { current: Severity; raisedBy: string | null };
  /** When the concierge handed the guest the steps to try (case.steps_handed). */
  stepsHandedAt: Date | null;
  /** The rule that skipped the self-help steps (a published change, "F28"), when one did. */
  skippedBy: { phrase: string; at: Date } | null;
  /** The latest escalation (case.escalated). */
  escalation: TraceEscalation | null;
  /** The case's jobs from this playbook (by template id), with their state. */
  jobs: { templateId: string; key: string; status: string; createdAt: Date; doneAt: Date | null }[];
  /** Templates Fixie suggests although they were not opened (a pending suggestion for that team). */
  suggestedTeams: TeamKind[];
  /** The case ended: by the guest's "yes", a colleague, or a move. */
  ended: { at: Date; how: "confirmed" | "closed" | "moved" } | null;
  /** The guest said the steps worked (closed in the chat without a job). */
  workedAt: Date | null;
}

const SEVERITY_WORD: Record<Severity, string> = { low: "Low", medium: "Normal", high: "High", critical: "Urgent" };
const SEVERITY_RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const rounds = (n: number) => `${n} round${n === 1 ? "" : "s"}`;

/** The guest's own words that matched the playbook ("Wi-Fi", "router"): the signals found in what they wrote. */
export function matchedWords(playbook: Pick<Playbook, "signals">, text: string | null): string[] {
  if (!text) return [];
  const t = text.toLowerCase();
  return playbook.signals.filter((s) => t.includes(s.toLowerCase())).slice(0, 4);
}

/** "Normal, raised to Urgent (late)": the default, what it is now, and what raised it. */
export function severityLine(def: Severity, current: Severity, raisedBy: string | null): string {
  if (def === current) return SEVERITY_WORD[current];
  return `${SEVERITY_WORD[def]}, ${SEVERITY_RANK[current] > SEVERITY_RANK[def] ? "raised" : "lowered"} to ${SEVERITY_WORD[current]}${raisedBy ? ` (${raisedBy})` : ""}`;
}

/** A template's title with its placeholders filled ("Let guest into BER-MIT-101"); unknown ones dropped. */
const jobTitle = (title: string, vars: Record<string, unknown> | undefined) =>
  fill(title, vars ?? {}).replace(/\s*\{[^}]+\}/g, "").replace(/\s+(at|in|for)$/, "").trim();

export function traceOf(f: TraceFacts): PlaybookProgress {
  const p = f.playbook;
  const esc = f.escalation;
  const stages: PlaybookStage[] = [];
  const who = f.guestFirst ?? "The guest";
  const ended = f.ended;

  // 1. Fixie asks first.
  if (p.intake.length) {
    const moved = !!(f.stepsHandedAt || esc || f.skippedBy || ended || f.workedAt);
    stages.push({
      kind: "intake",
      key: "intake",
      state: moved ? "done" : "now",
      at: iso(f.startedAt),
      title: "Fixie asks first",
      detail: p.intake.map((q) => q.question).join(" "),
    });
  }

  // 2. The rules before the steps: a published change that skips them (F28), a danger that hands over at once.
  const ruleLines = p.escalateWhen.flatMap((c) => (c.kind === "guest_says" ? [c.line ?? describe(c)] : []));
  if (ruleLines.length) {
    const fired = f.skippedBy ? `Fired: the guest said “${f.skippedBy.phrase}”.` : esc?.firedRules.find((r) => r.startsWith("guest mentioned")) ? `Fired: ${esc.firedRules.find((r) => r.startsWith("guest mentioned"))}.` : null;
    stages.push({
      kind: "rule",
      key: "rules",
      state: fired ? "done" : f.stepsHandedAt || esc || ended || f.workedAt ? "done" : "todo",
      at: iso(f.skippedBy?.at ?? (fired ? esc?.at : null) ?? null),
      title: "Checked before the steps",
      detail: fired ?? `None fired. ${ruleLines.join(" · ")}`,
    });
  }

  // 3. The guest tries.
  if (p.selfServe) {
    const max = p.selfServe.maxRounds;
    const sh = esc?.selfHelp;
    let state: PlaybookStage["state"] = "todo";
    let detail = `${rounds(max)} in the playbook.`;
    let at: Date | null = f.stepsHandedAt;
    if (f.skippedBy || sh?.outcome === "skipped") {
      state = "skipped";
      detail = `skipped: the guest said “${f.skippedBy?.phrase ?? sh?.skippedBy ?? "a rule's words"}”`;
      at = f.skippedBy?.at ?? esc?.at ?? null;
    } else if (f.workedAt) {
      state = "done";
      detail = `${rounds(max)} in the playbook · it worked.`;
      at = f.workedAt;
    } else if (sh && sh.outcome === "still_not_working") {
      state = "done";
      detail = `${rounds(max)} in the playbook; ${who} tried ${times(Math.max(1, sh.tries))} · did not help.`;
    } else if (sh && sh.outcome === "asked_for_person") {
      state = "done";
      detail = `${rounds(max)} in the playbook · ${who} asked for a person instead.`;
    } else if (esc && !f.stepsHandedAt) {
      state = "skipped";
      detail = "skipped: handed over before the steps.";
      at = esc.at;
    } else if (f.stepsHandedAt) {
      state = ended ? "done" : "now";
      detail = `${rounds(max)} in the playbook · the steps are with ${f.guestFirst ?? "the guest"}.`;
    }
    stages.push({ kind: "self_serve", key: "self_serve", state, at: iso(at ?? (state === "done" ? (esc?.at ?? null) : null)), title: "The guest tries", detail });
  }

  // 4. Handed to a person: every rule that fired.
  stages.push({
    kind: "handover",
    key: "handover",
    state: esc ? "done" : f.workedAt || ended ? "skipped" : "todo",
    at: iso(esc?.at ?? null),
    title: "Handed to a person",
    detail: esc ? (esc.firedRules.length ? esc.firedRules.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join(" · ") : "A colleague handed it over.") : f.workedAt ? "Not needed: it worked." : "Only if the steps do not help or the guest asks for a person.",
  });

  // 5. The jobs, core first, then follow-ups, in the playbook's order.
  const jobRows = p.tickets.map((t) => {
    const job = f.jobs.find((j) => j.templateId === t.id) ?? null;
    const skip = esc?.skipped.find((s) => s.templateId === t.id) ?? null;
    const whyNot = job ? null : t.when ? `only when ${describe(t.when)}` : esc ? (skip?.reason ?? "not opened") : "opens when the case is handed over";
    return { t, job, whyNot, suggested: !job && f.suggestedTeams.includes(t.team) };
  });
  for (const { t, job, whyNot } of jobRows) {
    const finished = job && (job.status === "done" || job.status === "cancelled");
    stages.push({
      kind: t.when ? "follow_up" : "ticket",
      key: t.id,
      state: job ? (finished ? "done" : "now") : ended ? "skipped" : "todo",
      at: iso(job ? (job.doneAt ?? job.createdAt) : null),
      title: jobTitle(t.title, f.vars),
      detail: job ? `${job.key} · ${job.status === "done" ? "done" : job.status === "cancelled" ? "cancelled" : "open"}` : `not opened: ${whyNot}`,
    });
  }

  // 6. Confirmed.
  stages.push({
    kind: "confirm",
    key: "confirm",
    state: ended ? "done" : "todo",
    at: iso(ended?.at ?? null),
    title: "Fixed and confirmed",
    detail: !ended ? "The guest is asked once the work is done." : ended.how === "confirmed" ? `${who} said it works.` : ended.how === "moved" ? `${who} was moved to another apartment.` : "Closed by a colleague.",
  });

  // One "now" at a time outside the jobs: the first open step; later ones wait.
  let seenNow = false;
  for (const s of stages) {
    if (s.state !== "now" || s.kind === "ticket" || s.kind === "follow_up") continue;
    if (seenNow) s.state = "todo";
    seenNow = true;
  }

  return {
    playbookId: p.id,
    revision: f.revision,
    title: p.title,
    group: p.category,
    matchedOn: matchedWords(p, f.guestText),
    severity: { default: p.defaultSeverity, current: f.severity.current, raisedBy: f.severity.raisedBy },
    recorded: true,
    startedAt: iso(f.startedAt),
    stages,
    jobs: jobRows.map(({ t, job, whyNot, suggested }) => ({
      templateId: t.id,
      title: jobTitle(t.title, f.vars),
      team: t.team,
      opened: !!job,
      ticketKey: job?.key ?? null,
      whyNot,
      suggested,
    })),
    tips: [...p.staffTips],
  };
}
