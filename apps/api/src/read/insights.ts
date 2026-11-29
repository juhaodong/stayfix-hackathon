import type * as C from "@stayfix/contracts";
import type { DecisionDecider, TeamKind } from "@stayfix/contracts";

import { FALLBACK_PLAYBOOK_ID } from "@stayfix/playbook";

import { CLOSED, solvedByFixie } from "./facts/work.js";

export const INSIGHT_DAYS = 30;

export type InsightCase = {
  id: string;
  origin: "guest" | "team";
  status: C.CaseStatus;
  playbookId: string | null;
  problem: string;
  /** Its playbook's problem stays with the apartment (hot water, heating, Wi-Fi), not with the stay. */
  ofApartment: boolean;
  unitCode: string;
  unitName: string;
  conversationId: string;
  ticketIds: string[];
  openedAt: Date;
};
export type InsightEvent = { at: Date; actor: C.Actor; caseId: string | null; conversationId: string | null; ticketId: string | null; payload: C.DomainEvent };
export type InsightRefund = { decider: DecisionDecider; amountCents: number };

export type InsightInput = {
  from: Date;
  to: Date;
  /** Cases opened or changed in the window, and every case still open. */
  cases: InsightCase[];
  /** Every event of these cases, their jobs and their conversations, oldest first. */
  events: InsightEvent[];
  /** Guest conversations in scope: Fixie's answers are counted there, with or without a case. */
  conversationIds: Set<string>;
  /** Refunds approved in the window. */
  refunds: InsightRefund[];
  /** The team of each work job that went past its promised time in the window (not a waiting guest's answer). */
  lateTeams: TeamKind[];
};

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
const seconds = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 1000));
const inWindow = (at: Date, i: Pick<InsightInput, "from" | "to">) => at >= i.from && at <= i.to;
const toGuest = (p: C.DomainEvent): p is Extract<C.DomainEvent, { type: "message.received" }> => p.type === "message.received" && p.audience === "everyone" && !p.kind && !p.move;

/** The case's own events: on it, on its jobs, and in its conversation while it was open. */
function eventsOf(c: InsightCase, events: InsightEvent[], closedAt: Date | null): InsightEvent[] {
  const jobs = new Set(c.ticketIds);
  return events.filter((e) => e.caseId === c.id || (e.ticketId && jobs.has(e.ticketId)) || (e.conversationId === c.conversationId && e.at >= c.openedAt && (!closedAt || e.at <= closedAt)));
}
const closingOf = (c: InsightCase, events: InsightEvent[]) =>
  events.filter((e) => e.caseId === c.id && e.payload.type === "case.status_changed" && CLOSED.includes(e.payload.to)).at(-1)?.at ?? null;

/** Fixie's answers: from a guest's first unanswered message to the assistant's next one, when the guest wrote in the window. */
function fixieAnswers(i: InsightInput): number[] {
  const waiting = new Map<string, Date>();
  const out: number[] = [];
  for (const e of i.events) {
    const p = e.payload;
    if (!toGuest(p) || !i.conversationIds.has(p.conversationId)) continue;
    if (p.role === "guest") {
      if (!waiting.has(p.conversationId)) waiting.set(p.conversationId, e.at);
      continue;
    }
    const since = waiting.get(p.conversationId);
    if (!since) continue;
    waiting.delete(p.conversationId);
    if (p.role === "agent" && inWindow(since, i)) out.push(seconds(since, e.at));
  }
  return out;
}

/** A colleague picks the case up: joins its room, writes to the guest, takes a job, or answers in Fixie's place. */
function takesIt(e: InsightEvent): boolean {
  const p = e.payload;
  if (p.type === "ticket.assigned") return !!p.assignee;
  if (e.actor.type !== "staff") return false;
  return (p.type === "conversation.members_changed" && p.joined) || (p.type === "message.received" && p.role === "staff") || (p.type === "conversation.mode_changed" && p.to === "human");
}

/** From a case's first hand-over in the window to the first time a colleague picked it up. */
function colleagueTakes(i: InsightInput): number[] {
  const out: number[] = [];
  for (const c of i.cases) {
    const evs = eventsOf(c, i.events, null);
    const handover = evs.find((e) => (e.payload.type === "case.escalated" || (e.payload.type === "case.status_changed" && e.payload.to === "escalated")) && inWindow(e.at, i));
    if (!handover) continue;
    const taken = evs.find((e) => e.at >= handover.at && takesIt(e));
    if (taken) out.push(seconds(handover.at, taken.at));
  }
  return out;
}

export function insightsOf(i: InsightInput): C.Insights {
  const closed = i.cases.flatMap((c) => {
    const at = closingOf(c, i.events);
    return at && inWindow(at, i) && CLOSED.includes(c.status) ? [{ c, at }] : [];
  });
  const guestClosed = closed.filter(({ c }) => c.origin === "guest");
  const fixieAlone = new Set(
    guestClosed
      .filter(({ c, at }) =>
        solvedByFixie(
          c.status,
          c.origin,
          eventsOf(c, i.events, at)
            .filter((e) => e.at <= at)
            .map((e) => e.actor),
        ),
      )
      .map(({ c }) => c.id),
  );

  const fixes = closed.filter(({ c }) => inWindow(c.openedAt, i) && !fixieAlone.has(c.id)).map(({ c, at }) => ({ c, s: seconds(c.openedAt, at) }));
  const problems = new Map<string, { problem: string; s: number[] }>();
  for (const { c, s } of fixes) {
    const id = c.playbookId ?? FALLBACK_PLAYBOOK_ID;
    problems.set(id, { problem: problems.get(id)?.problem ?? c.problem, s: [...(problems.get(id)?.s ?? []), s] });
  }

  const sum = (rs: InsightRefund[]) => ({ count: rs.length, totalCents: rs.reduce((n, r) => n + r.amountCents, 0) });
  const lead = i.refunds.filter((r) => r.decider === "lead");

  const repeats = new Map<string, { unitCode: string; unitName: string; playbookId: string; problem: string; cases: number }>();
  for (const c of i.cases.filter((x) => x.playbookId && x.ofApartment && inWindow(x.openedAt, i))) {
    const key = `${c.unitCode}|${c.playbookId}`;
    const r = repeats.get(key) ?? { unitCode: c.unitCode, unitName: c.unitName, playbookId: c.playbookId!, problem: c.problem, cases: 0 };
    repeats.set(key, { ...r, cases: r.cases + 1 });
  }

  const answers = fixieAnswers(i);
  const takes = colleagueTakes(i);
  const teams = new Map<TeamKind, number>();
  for (const t of i.lateTeams) teams.set(t, (teams.get(t) ?? 0) + 1);

  const guestCases = i.cases.filter((c) => c.origin === "guest");
  return {
    from: i.from.toISOString(),
    to: i.to.toISOString(),
    days: Math.round((i.to.getTime() - i.from.getTime()) / 86_400_000),
    cases: {
      opened: guestCases.filter((c) => inWindow(c.openedAt, i)).length,
      open: guestCases.filter((c) => !CLOSED.includes(c.status)).length,
      closed: guestClosed.length,
    },
    fixieResolved: { closed: guestClosed.length, byFixie: fixieAlone.size },
    firstResponse: {
      fixie: { medianS: median(answers), count: answers.length },
      colleague: { medianS: median(takes), count: takes.length },
    },
    fixTime: {
      medianS: median(fixes.map((f) => f.s)),
      count: fixes.length,
      byProblem: [...problems.entries()].map(([playbookId, p]) => ({ playbookId, problem: p.problem, medianS: median(p.s), count: p.s.length })).sort((a, b) => (b.medianS ?? 0) - (a.medianS ?? 0)),
    },
    refunds: { ...sum(i.refunds), team: sum(i.refunds.filter((r) => r.decider !== "lead")), lead: sum(lead) },
    clusters: [...repeats.values()].filter((r) => r.cases >= 2).sort((a, b) => b.cases - a.cases || a.unitCode.localeCompare(b.unitCode)),
    lateJobs: { total: i.lateTeams.length, byTeam: [...teams.entries()].map(([team, count]) => ({ team, count })).sort((a, b) => b.count - a.count) },
  };
}
