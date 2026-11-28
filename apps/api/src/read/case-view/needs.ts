import { noLongerNeeded } from "../facts/guest.js";
/** Whose move it is: the needs, the waits, the next moves, the order of urgency, the scopes. Pure functions of the facts and the viewer. */
import type * as C from "@stayfix/contracts";
import { OWNER_REPLY_MS } from "@stayfix/contracts";
import { fill, getPlaybook } from "@stayfix/playbook";
import { HANDOVER_STEP } from "../../domain/case-workflow.service.js";
import { guestDeciderOf, type GuestDecider } from "../../domain/guest-decider.js";
import {

type Team
} from "../../entities/index.js";
import { teamFor } from "../../domain/routing.js";
import * as S from "./sentences.js";

/**
 * The console's read models: the board of cases and
 * one case's panel. Queries only. Everything derived (stage, why a case needs the viewer, every
 * sentence) is computed here from facts, by the pure functions below and `case-view/sentences.ts`.
 */

import type { TicketFacts, CaseFacts, Viewer } from "../facts/types.js";
import { CLOSED, OPEN, UNTAKEN_DUE_SOON_MS, mainTicket, followedTicket, isLate, NOW_WINDOW_MS, LEAD_GUEST_WAIT_MS, holdForDecision, samePerson, isMine, openWorkOf, teamWorkOf } from "../facts/work.js";
import { guestWaitingSince, guestInHouse, guestIsWaiting, askedAt, answererOf } from "../facts/guest.js";
import { movedOut, nextArrival, problemOfApartment, holdWithTime, repairAfterCheck } from "../facts/moves.js";
import { waitsForLead, openRefundAsk } from "./work.js";
export * from "../facts/types.js";
export * from "../facts/work.js";
export * from "../facts/guest.js";
export * from "../facts/moves.js";
export * from "../facts/load.js";

export interface NeedsYou {
  reason: C.NeedsYouReason;
  since: Date;
  ticket?: TicketFacts;
  askedForPerson?: boolean;
  /** guest_waiting because Fixie pulled a person in: why. */
  handoverKind?: C.HandoverKind;
  /** The guest also asked for money, not decided yet, under a stronger reason (urgent): "Also asks for a refund.". */
  alsoRefund?: boolean;
  /** A danger called a person without the guest asking: what the guest reported, "James reports a smell of gas". */
  calledFor?: string;
  /** The ticket is not the one the stage follows (follow-up work): sentences name it. */
  followUp?: boolean;
  suggestion?: C.TicketSuggestion;
  document?: C.DocumentSummary;
  /** A paper leads, and work nobody has taken is there too: the card says both, the callout is about the work. */
  alsoUntaken?: TicketFacts;
  /**
   * How urgent it is for the guest, lower first: 0 urgent work nobody has taken, 1 the guest
   * says it is not fixed after the job was marked done, 2 a guest waiting for a person or an answer,
   * 3 work the guest waits for that nobody has taken, 4 late work, 5 a decision that touches a guest
   * in house, 6 anything else that waits for a yes or no.
   */
  rank?: number;
  /**
   * A timed hold while a guest lives with the problem: guest communication decides what
   * happens with them until then (a move, a refund, leave it as it is).
   */
  guestDecision?: boolean;
  /** Who decides it (`guestDeciderOf`): the person the board names is the one the api accepts. */
  decider?: GuestDecider;
  /** A refund written since this hold began waits to be sent (a draft is not a decision). */
  refundDrafted?: boolean;
  /** `check_before_repair`: the repair expected after the check (`ticket`) before the next guests. */
  repair?: TicketFacts;
}

/**
 * Whose move it is next, the same for every viewer: a named colleague (the one answering the
 * guest, the one pulled in, the one with the job), the owner, a team (work nobody has taken), or the
 * people who decide (a lead, and whoever works in the case).
 */
export type WaitsFor =
  /**
   * Named colleagues (everyone asked, the one answering, the one with the job). `overdue`: they have
   * not moved for too long; then it is also the lead's ("lead") or the whole team's and the lead's ("team").
   */
  | { kind: "people"; people: { id: string | null; name: string }[]; teamId: string | null; teamKind: C.TeamKind | null; overdue: boolean; overdueFor: "lead" | "team" }
  /** The owner's answer; after OWNER_REPLY_MS without one it is the deciders' too. */
  | { kind: "owner"; name: string; overdue: boolean }
  | { kind: "team"; teamId: string | null; teamKind: C.TeamKind; teamName: string; urgent?: boolean }
  /** The person who marked the job done, whose team (and its lead) may move too: the guest says it is not fixed. */
  | { kind: "worker"; name: string; teamId: string | null; teamKind: C.TeamKind }
  /** Who decides: leads, whoever is in the case, the teams named; guest communication too when it touches the guest (`guestSide`). */
  | { kind: "deciders"; teamIds: string[]; teamKinds: C.TeamKind[]; guestSide: boolean };

/**
 * Where the case goes on this viewer's board: "you" (Needs you now), "other" (Waiting for
 * someone else: a named person), "none" (Not waiting for you). `late`: a lead sees it because the
 * named person has not moved for too long.
 */
export interface NextMove {
  group: "you" | "other" | "none";
  waits: WaitsFor;
  /** Shown name of who it waits for ("Lena", "Helga Weber"); null for a team or the deciders. */
  name: string | null;
  /** It reaches the viewer because the person it waits for has not moved for too long. */
  overdue: boolean;
  /** Said on the row when it reaches the viewer that way: "Lena has not answered for 25 min." */
  line?: string;
}

// ---------------------------------------------------------------------------------------------
// Derivations (pure)

export const REASONS: C.NeedsYouReason[] = ["guest_waiting", "not_fixed", "blocked", "late", "decision", "document", "unassigned"];

/**
 * While a timed hold lasts and the case's guest is in the apartment, guest communication decides what
 * happens with them until then: a move, a refund, or to leave it as it is. Decided when a
 * colleague left it as it is for this very time (`holdsAccepted`), or a refund paper was written for
 * the case since the hold began. Who lives there now: the case's guest, or the guests at the place.
 */
export function guestDecisionOf(f: CaseFacts, t: TicketFacts, now: Date): { name: string; refundDrafted?: boolean } | null {
  if (holdWithTime(f, t, now) !== "lives") return null;
  const name = guestInHouse(f, now) ? f.guest!.name : problemOfApartment(f) ? f.placeGuest?.name : undefined;
  if (!name) return null;
  // Answered: "Leave it until …" for the time that holds now, or a refund sent since the hold began
  // (a draft is not a decision: it stays the colleague's, said in the status).
  const accepted = f.holdsAccepted?.find((h) => h.ticketId === t.id && t.eta && h.eta.getTime() === t.eta.getTime());
  const sinceHold = (d: C.DocumentSummary) => d.kind === "compensation" && !!t.blockedAt && Date.parse(d.createdAt) >= t.blockedAt.getTime() - 2_000;
  // A refund that waits for a lead (above the limit) answers this need too: guest communication did
  // its part, and the lead has the paper as their own need (`needsOf`, the lead's paper).
  const sent = f.documents.some((d) => sinceHold(d) && (d.status === "sent" || d.status === "accepted" || d.status === "waiting_lead"));
  if (accepted || sent) return null;
  return { name, refundDrafted: f.documents.some((d) => sinceHold(d) && (d.status === "draft" || d.status === "needs_ok")) };
}

/**
 * Who decides for the guest who lives with a hold: the same rule as the api's
 * (`guestDeciderOf`). The room's assignee only for the room's own guest in the apartment, and only
 * when they are of guest communication for this apartment; else the colleague on duty; else the team.
 */
export function guestDeciderFor(f: CaseFacts, now: Date): GuestDecider {
  const people = f.guestCommsPeople ?? (f.guestCommsOnDuty ? [f.guestCommsOnDuty] : []);
  return guestDeciderOf({ assignee: answererOf(f), roomGuest: guestInHouse(f, now), team: { people, onDutyId: f.guestCommsOnDuty?.id ?? null } });
}

/** The viewer is the one who decides for the guest (the api accepts their "Leave it"). */
export function decidesForGuest(f: CaseFacts, viewer: Viewer, now: Date): boolean {
  const d = guestDeciderFor(f, now);
  if (d.kind === "person") return samePerson({ id: d.id, name: d.name }, viewer);
  return !!viewer.staffId && (f.guestCommsPeople ?? []).some((p) => p.id === viewer.staffId);
}

/** Within a rank, which kind of need leads: nobody having taken a job comes before a suggestion about it. */
export const KIND_ORDER: C.NeedsYouReason[] = ["not_fixed", "guest_waiting", "unassigned", "late", "blocked", "check_before_repair", "decision", "document"];

/**
 * The order of two needs of one case, exported so the Fix tab orders its callouts the same:
 * by rank (NeedsYou.rank), then nobody having taken a job before a suggestion about it, then the work
 * the case follows, then the oldest, then the ticket's id (a total order).
 */
export function compareNeeds(main?: TicketFacts): (a: NeedsYou, b: NeedsYou) => number {
  const isMain = (n: NeedsYou) => (n.ticket && n.ticket === main ? 0 : 1);
  return (a, b) =>
    (a.rank ?? 9) - (b.rank ?? 9) ||
    KIND_ORDER.indexOf(a.reason) - KIND_ORDER.indexOf(b.reason) ||
    isMain(a) - isMain(b) ||
    a.since.getTime() - b.since.getTime() ||
    (a.ticket?.id ?? "").localeCompare(b.ticket?.id ?? "");
}

/**
 * Everything the case needs, most urgent for the guest first: what the guest is living
 * through decides, not what kind of decision it is (ranks: NeedsYou.rank; order: compareNeeds). Work
 * nobody has taken counts only for an identified viewer, and only once it is due within NOW_WINDOW_MS
 * (a job due on Sunday is not "now"; without a due time, only the work the case follows). The same
 * for every viewer except that gate: which of them is shown to a viewer is needFor's.
 */
export function needsOf(f: CaseFacts, viewer: Viewer, now: Date): NeedsYou[] {
  // A closed case needs someone only for work that is still open (blocked, late, nobody has it),
  // or while one of its papers waits for an OK.
  const closed = CLOSED.includes(f.status);
  // A paper waits since it became sendable (an order: the owner's signature), not since it was first written.
  const waitingSince = (d: C.DocumentSummary) => d.waitingSince ?? d.createdAt;
  const waitingPaper = [...f.documents].filter((d) => d.status === "needs_ok").sort((a, b) => waitingSince(a).localeCompare(waitingSince(b)))[0];
  // A refund above the limit waits for a lead, or its pay job was cancelled: theirs to decide, named.
  const leadPaper = [...f.documents].filter(waitsForLead).sort((a, b) => waitingSince(a).localeCompare(waitingSince(b)))[0];
  const open = closed ? openWorkOf(f) : f.tickets.filter(OPEN);
  const inHouse = guestInHouse(f, now);
  const all: NeedsYou[] = [];

  if (f.guest) {
    // Whether or not the case is the conversation's latest, and on a closed case too when the guest was
    // moved (a refund asked before the move still waits) or the person was pulled in after it closed
    //. A case the guest confirmed fixed does not wait on an old request.
    const handover = f.tickets.find(
      (t) =>
        OPEN(t) &&
        t.playbookStep === HANDOVER_STEP &&
        (!closed || !!f.movedTo || (!!f.closedAt && t.openedAt >= f.closedAt)),
    );
    // A money request nobody has decided is what the guest waits for, whoever was called first.
    const refund = openRefundAsk(f);
    // The time a guest asked is the time of their message (the ticket is opened a moment later).
    if (handover) {
      // Money settled (a refund sent, "No refund"): the guest still waits for a person, not for money.
      const called = handover.handoverKind ?? "asked_for_person";
      // Urgency stays first (PERSON_CALL_RANK): an urgent call keeps its headline, the refund is the row's second sentence.
      const kind = refund ? (called === "urgent" ? "urgent" : "money") : called === "money" && f.refundMarks !== undefined ? "needs_answer" : called;
      // A danger calls a person without the guest asking: said as what the guest reported.
      const danger = getPlaybook(f.playbookId)?.danger;
      const calledFor = danger && f.guest && kind === "urgent" ? fill(danger.callPerson, { guest: { first: S.firstName(f.guest.name) } }) : undefined;
      all.push({ reason: "guest_waiting", since: askedAt(f, handover.openedAt), ticket: handover, askedForPerson: kind === "asked_for_person", handoverKind: kind, ...(calledFor ? { calledFor } : {}), rank: 2, ...(refund && kind !== "money" ? { alsoRefund: true } : {}) });
    } else if (refund) {
      // After the colleague's first answer nothing else keeps it in front of them: the request does, until decided.
      all.push({ reason: "guest_waiting", since: refund.at, askedForPerson: false, handoverKind: "money", rank: 2 });
    }
  }
  // A guest nobody answers waits, whatever the state of the case: also after it was closed or the
  // guest was moved, when they write again.
  const waiting = all.some((n) => n.reason === "guest_waiting") ? null : guestWaitingSince(f, now);
  if (waiting) all.push({ reason: "guest_waiting", since: waiting, askedForPerson: false, rank: 2 });

  const followed = followedTicket(f);
  const main = closed ? (followed && open.includes(followed) ? followed : open[0]) : mainTicket(f.tickets);
  const work = open.filter((t) => t.playbookStep !== HANDOVER_STEP);

  // Nobody has taken it, and it is due soon enough to be "now" (or late). Without a due time only the
  // work the case follows counts (follow-up work without one is never "now").
  const soon = new Date(now.getTime() + NOW_WINDOW_MS);
  const untaken = viewer.staffId ? work.filter((t) => t.status === "todo" && !t.assignee && (t.dueAt ? t.dueAt <= soon : t === main)) : [];
  const untakenRanks = new Map<TicketFacts, number>();
  for (const t of untaken) {
    // The guest cannot use the apartment or is unsafe (the playbook says Urgent and it still is); else
    // a job the guest in house waits for; else late work; else like anything else that waits.
    const rank = t.urgent && !closed ? 0 : t.guestFacing && inHouse ? 3 : isLate(t, now) ? 4 : 6;
    untakenRanks.set(t, rank);
    all.push({ reason: rank === 4 ? "late" : "unassigned", since: rank === 4 ? (t.dueAt ?? t.slaBreachedAt ?? t.openedAt) : t.openedAt, ticket: t, followUp: t !== main, rank });
  }
  // The guest says it is not fixed after the job was marked done, and someone still has it.
  for (const t of work.filter((x) => x.notFixed && x.status === "todo" && !untakenRanks.has(x))) all.push({ reason: "not_fixed", since: t.notFixed!.at, ticket: t, rank: 1 });
  for (const t of work.filter((x) => isLate(x, now) && !untakenRanks.has(x) && !x.notFixed)) all.push({ reason: "late", since: t.dueAt ?? t.slaBreachedAt ?? t.createdAt, ticket: t, rank: 4 });
  // After a move the apartment's next guests are who the work is for.
  const arrival = nextArrival(f);
  const arrivalSoon = movedOut(f) && !!arrival && arrival.getTime() - now.getTime() <= 2 * 86_400_000;
  for (const t of work.filter((x) => x.status === "blocked")) {
    // A hold with a time still to come waits for nobody while nobody lives with the problem,
    // unless the time comes too close to the next guests. With a guest in house, guest communication
    // decides what happens with them until then; the hold itself waits for the person with the job.
    if (holdWithTime(f, t, now) === "waits") continue;
    const decide = guestDecisionOf(f, t, now);
    if (decide) all.push({ reason: "blocked", since: t.etaSetAt ?? t.blockedAt ?? t.createdAt, ticket: t, rank: 5, guestDecision: true, decider: guestDeciderFor(f, now), refundDrafted: !!decide.refundDrafted });
    // An owner's answer touches the guest in house; another hold (a part on order) waits like any other.
    const owner = holdForDecision(t);
    // Since the first block of this blocked stretch, as the Fix tab's step says it: a new
    // estimate asks the owner again but does not start a new block.
    const since = t.blockedAt ?? (t.ownerApproval?.status === "pending" ? new Date(t.ownerApproval.requestedAt) : t.createdAt);
    all.push({ reason: "blocked", since, ticket: t, rank: (owner && inHouse) || arrivalSoon ? 5 : 6 });
  }
  // The repair comes after the check before the next guests: the lead's to know.
  const clash = repairAfterCheck(f, now);
  if (clash) all.push({ reason: "check_before_repair", since: clash.repair.etaSetAt ?? clash.repair.createdAt, ticket: clash.check, repair: clash.repair, rank: 5 });
  // A case closed by moving the guest keeps Fixie's suggestions about the apartment's work.
  if (!closed || (movedOut(f) && work.length > 0)) {
  const pending = pendingSuggestions(f);
    const suggestion = pending[0];
    if (suggestion) {
      // The first in the Fix tab's order is the one to decide; the case waits since the oldest of them.
      const since = new Date(pending.map((s) => s.createdAt).sort()[0]!);
      const touchesGuest = inHouse && (suggestion.change.kind === "relocate" || (suggestion.change.kind === "create" && suggestion.change.scope === "reservation") || f.tickets.some((t) => t.id === suggestion.ticketId && t.guestFacing));
      all.push({ reason: "decision", since, suggestion, ticket: f.tickets.find((t) => t.id === suggestion.ticketId), rank: touchesGuest ? 5 : 6 });
    }
  }
  if (waitingPaper) {
    // Work nobody has taken that is not "now" yet keeps its "Who takes this?" beside the paper
    // (the work the case follows, or work due within two hours).
    const later = viewer.staffId ? work.find((t) => t.status === "todo" && !t.assignee && !untakenRanks.has(t) && (t === main || (!!t.dueAt && t.dueAt.getTime() <= now.getTime() + UNTAKEN_DUE_SOON_MS))) : undefined;
    all.push({ reason: "document", since: new Date(waitingSince(waitingPaper)), document: waitingPaper, rank: 6, ...(later ? { alsoUntaken: later } : {}) });
  }
  // The guest waits on it (a person said they would ask): above the guest's own wait for the lead it names.
  if (leadPaper) all.push({ reason: "document", since: new Date(waitingSince(leadPaper)), document: leadPaper, rank: 1 });
  // Guest communication sees what touches the guest in house first when it ranks with the owner's
  // answer: the move before the warranty; everyone else the owner's answer first.
  const order = compareNeeds(main);
  const guestFirst = (n: NeedsYou) => (viewer.team === "guest_communication" && n.rank === 5 && n.reason === "decision" ? 0 : 1);
  return all.sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9) || guestFirst(a) - guestFirst(b) || order(a, b));
}

/** The case's most urgent need, the same for every viewer (the apartments page, the Teams page). */
export function needsYouOf(f: CaseFacts, viewer: Viewer, now: Date): NeedsYou | null {
  return needsOf(f, viewer, now)[0] ?? null;
}

/**
 * The need the case is shown by for this viewer: the first that is the viewer's move; if
 * none is, the first that waits for a named other person; else the most urgent. The row's sentence,
 * its word, the header and the group all follow it.
 */
export function needFor(f: CaseFacts, viewer: Viewer, now: Date): { need: NeedsYou; next: NextMove } | null {
  const moves = needsOf(f, viewer, now).map((need) => ({ need, next: nextMoveOf(f, need, viewer, now) }));
  // One need, one person: while a guest lives with a job on hold, who decides for the guest
  // replaces the plain "on hold" of that same job for everyone else (the job's own team and its lead
  // included). Only that one: a guest waiting for an answer, or anything else first, stays first.
  const others = moves.filter((m) => m.next.group === "other");
  const first = others[0];
  const plainHold = first && first.need.reason === "blocked" && !first.need.guestDecision;
  const decision = plainHold ? others.find((m) => m.need.guestDecision && m.need.ticket?.id === first.need.ticket?.id) : undefined;
  return moves.find((m) => m.next.group === "you") ?? decision ?? first ?? moves[0] ?? null;
}

/** "Lena", "Lena and Tom", "Lena, Tom and Mia": first names. */
export const namesOf = (people: { name: string }[]) => {
  const n = [...new Set(people.map((p) => S.firstName(p.name)))];
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
};

/**
 * Whose move it is for this need, the same for every viewer. A guest waiting: the colleague
 * answering them, else everyone pulled in, else guest communication. Work nobody has taken: the team
 * that takes it. The guest says it is not fixed: the one who marked it done and their team. Late work
 * or a hold: the person with the job, else the team. The owner's answer: the owner. The owner's no, a
 * suggestion, a paper: the people who decide.
 */
export function waitsForOf(f: CaseFacts, need: NeedsYou, now: Date): WaitsFor {
  const t = need.ticket;
  const open = openWorkOf(f);
  // After a move nobody waits in the apartment: what it needs is not guest communication's.
  const guestCase = !!f.guest && f.origin === "guest" && !movedOut(f);
  const deciders = (guestSide = guestCase, work: TicketFacts[] = open): WaitsFor => ({
    kind: "deciders",
    teamIds: [...new Set(work.flatMap((x) => (x.teamId ? [x.teamId] : [])))],
    teamKinds: [...new Set(work.map((x) => x.team))],
    guestSide,
  });
  const gc = f.guestCommsTeamId ?? null;
  switch (need.reason) {
    case "guest_waiting": {
      const overdue = now.getTime() - need.since.getTime() >= LEAD_GUEST_WAIT_MS;
      const a = answererOf(f);
      if (a) return { kind: "people", people: [{ id: a.id, name: a.name }], teamId: gc, teamKind: "guest_communication", overdue, overdueFor: "team" };
      const asked = f.pulledIn ?? [];
      if (asked.length) return { kind: "people", people: asked.map((p) => ({ id: p.id, name: p.name })), teamId: gc, teamKind: "guest_communication", overdue, overdueFor: "team" };
      return { kind: "team", teamId: gc, teamKind: "guest_communication", teamName: "Guest communication" };
    }
    case "unassigned":
      return t ? { kind: "team", teamId: t.teamId, teamKind: t.team, teamName: t.teamName, urgent: need.rank === 0 } : deciders();
    case "not_fixed":
      return t ? { kind: "worker", name: t.notFixed?.doneBy ?? t.assignee ?? t.teamName, teamId: t.teamId, teamKind: t.team } : deciders();
    case "check_before_repair":
      return t ? { kind: "team", teamId: t.teamId, teamKind: t.team, teamName: t.teamName } : deciders();
    case "late":
      if (t?.assignee) return { kind: "people", people: [{ id: null, name: t.assignee }], teamId: t.teamId, teamKind: t.team, overdue: true, overdueFor: "lead" };
      return t ? { kind: "team", teamId: t.teamId, teamKind: t.team, teamName: t.teamName } : deciders();
    case "blocked": {
      // A guest lives with a timed hold: guest communication decides what happens with them.
      // One person: the colleague who answers this guest, else guest communication on duty.
      // Like every wait, it is the lead's once it lasts longer than OWNER_REPLY_MS.
      if (need.guestDecision) {
        const who = need.decider ?? guestDeciderFor(f, now);
        return who.kind === "person"
          ? { kind: "people", people: [{ id: who.id, name: who.name }], teamId: gc, teamKind: "guest_communication", overdue: now.getTime() - need.since.getTime() >= OWNER_REPLY_MS, overdueFor: "lead" }
          : { kind: "team", teamId: gc, teamKind: "guest_communication", teamName: "Guest communication" };
      }
      const a = t?.ownerApproval;
      if (a?.status === "pending") return { kind: "owner", name: t!.ownerName ?? "The owner", overdue: now.getTime() - Date.parse(a.requestedAt) >= OWNER_REPLY_MS };
      if (S.declinedNow(t)) return deciders();
      // A hold whose stated time has passed (the part was to come at 10:00) is the team's and the lead's.
      // Or one whose time comes too close to the next guests.
      if (t?.assignee) return { kind: "people", people: [{ id: null, name: t.assignee }], teamId: t.teamId, teamKind: t.team, overdue: (!!t.eta && t.eta < now) || holdWithTime(f, t, now) === "too_close", overdueFor: "team" };
      return t ? { kind: "team", teamId: t.teamId, teamKind: t.team, teamName: t.teamName } : deciders();
    }
    case "decision": {
      // A suggestion about one job is that job's team's (and the leads'); a move or new work for this
      // stay touches the guest: guest communication's too.
      const c = need.suggestion?.change;
      const forGuest = guestCase && (c?.kind === "relocate" || (c?.kind === "create" && c.scope === "reservation") || !need.suggestion?.ticketId);
      return t ? deciders(forGuest, [t]) : deciders(forGuest);
    }
    case "document":
      // A refund that waits for a lead is the lead's, by name; others see who it waits for.
      if (need.document && waitsForLead(need.document))
        return { kind: "people", people: (need.document.waitingFor ?? []).map((l) => ({ id: l.id, name: l.name })), teamId: null, teamKind: null, overdue: false, overdueFor: "lead" };
      // A paper for the guest (a refund, a confirmation) is guest communication's too.
      return deciders(!!f.guest && f.origin === "guest" && need.document?.audience === "guest");
  }
}

/**
 * Where a need goes on this viewer's board: "you" only when the next move is the viewer's —
 * they answer the guest or were asked, the job is theirs, nobody has taken it and their team takes it,
 * or it is theirs to chase because the person it waits for has not moved for too long (the team for a
 * guest left waiting, the lead always). A lead is a viewer without a team, within their manager, or
 * the lead of that very team. What waits for a named other person is "other"; urgent work nobody has
 * taken is "other" for everyone else too; a partner's work that needs someone is "other" for the
 * platform's people, waiting for that partner. The rest "none". A viewer nobody knows (no staff id)
 * sees every need.
 */
export function nextMoveOf(f: CaseFacts, need: NeedsYou, viewer: Viewer, now: Date): NextMove {
  const waits = waitsForOf(f, need, now);
  const known = !!viewer.staffId;
  const out = (group: NextMove["group"], name: string | null = null, overdue = false, line?: string): NextMove => ({ group, waits, name, overdue, ...(line ? { line } : {}) });
  if (!known) return out("you");
  const inOrg = !viewer.org || f.managerId === viewer.org;
  const onTeam = (teamId: string | null, kind: C.TeamKind | null) => (viewer.teamIds ? !!teamId && viewer.teamIds.includes(teamId) : !!kind && viewer.team === kind);
  const leads = (teamId: string | null, kind: C.TeamKind | null) =>
    (!viewer.team && inOrg) || (viewer.leadTeamIds ? !!teamId && viewer.leadTeamIds.includes(teamId) : !!kind && !!viewer.leads?.includes(kind));
  const me = (s: string | null | undefined) => !!s && (s === viewer.staffId || s === viewer.name);
  // In the case: in the room, answering the guest, or a job of it is theirs.
  // After a move, being in the guest's room is no part in the apartment's work.
  const inRoom = !movedOut(f) && (f.conversation.members.some((m) => me(m.id) || me(m.name)) || me(f.conversation.assigneeId));
  const inCase = inRoom || openWorkOf(f).some((t) => isMine(t, viewer));
  const decides = (ids: string[], kinds: C.TeamKind[], guestSide: boolean) =>
    leads(null, null) || inCase || ids.some((id) => viewer.teamIds?.includes(id)) || (!viewer.teamIds && !!viewer.team && kinds.includes(viewer.team)) || (guestSide && viewer.team === "guest_communication");
  // The repair after the check is the lead's to know: the leads of the check's team and the
  // people who lead everything; nobody else's move.
  if (need.reason === "check_before_repair" && waits.kind === "team") return out(leads(waits.teamId, waits.teamKind) ? "you" : "none");
  const result = ((): NextMove => {
    switch (waits.kind) {
      case "people": {
        const shown = namesOf(waits.people);
        if (waits.people.some((p) => samePerson(p, viewer))) return out("you", shown);
        const chases = waits.overdue && (leads(waits.teamId, waits.teamKind) || (waits.overdueFor === "team" && onTeam(waits.teamId, waits.teamKind)));
        if (chases) return out("you", shown, true, need.reason === "guest_waiting" ? S.notAnsweredLine(shown, need.since, now) : need.guestDecision ? S.notDecidedLine(shown, need.since, now) : undefined);
        return out("other", shown);
      }
      case "owner": {
        // "Helga"; an initial alone is no name to say ("K. Brandt").
        const first = S.firstName(waits.name);
        const shown = first.endsWith(".") ? waits.name : first;
        // After OWNER_REPLY_MS without an answer the owner's silence is the deciders' to chase; it is
        // the guest's night too (guest communication may move them).
        if (waits.overdue && decides(...deciderTeams(f), !!f.guest && f.origin === "guest" && !movedOut(f))) return out("you", shown, true, S.notAnsweredLine(shown, ownerAskedAt(need), now));
        return out("other", waits.name);
      }
      case "worker":
        if (samePerson({ name: waits.name }, viewer) || onTeam(waits.teamId, waits.teamKind) || leads(waits.teamId, waits.teamKind)) return out("you", S.firstName(waits.name));
        return out("other", S.firstName(waits.name));
      case "team":
        if (onTeam(waits.teamId, waits.teamKind) || leads(waits.teamId, waits.teamKind)) return out("you");
        // Urgent work nobody has taken is never out of sight: for everyone else it waits for that team,
        // which nobody there has taken yet.
        return waits.urgent ? out("other", waits.teamName) : out("none");
      case "deciders":
        return out(decides(waits.teamIds, waits.teamKinds, waits.guestSide) ? "you" : "none");
    }
  })();
  // A partner's case that needs someone is that partner's for the platform's people without a team.
  if (result.group === "none" && !viewer.team && !inOrg) return out("other", f.partnerName ?? "The partner");
  return result;
}

/** The teams whose work a case is (for the deciders of an owner's silence). */
export function deciderTeams(f: CaseFacts): [string[], C.TeamKind[]] {
  const open = openWorkOf(f);
  return [[...new Set(open.flatMap((x) => (x.teamId ? [x.teamId] : [])))], [...new Set(open.map((x) => x.team))]];
}

/** When the owner was asked, for "Helga has not answered for 20 min.". */
export const ownerAskedAt = (need: NeedsYou) => (need.ticket?.ownerApproval ? new Date(need.ticket.ownerApproval.requestedAt) : need.since);

/**
 * Fixie's pending suggestions that still apply, in the order to decide them: one that moves
 * or directly affects the guest in house first (a move, a change to the job the guest waits for, new
 * work for this stay), then newest first. Moving the guest is no suggestion once they were moved.
 */
export function pendingSuggestions(
  f: Pick<CaseFacts, "suggestions" | "guestNowIn" | "movedTo"> & { tickets?: Pick<TicketFacts, "id" | "guestFacing">[]; guest?: CaseFacts["guest"]; lastGuestMessage?: CaseFacts["lastGuestMessage"] },
): C.TicketSuggestion[] {
  // A priority change is never shown as a suggestion; one made before the guest said they no longer need anything is stale.
  const heard = f.lastGuestMessage && noLongerNeeded(f.lastGuestMessage.text) ? f.lastGuestMessage.at.getTime() : 0;
  const live = f.suggestions.filter((s) => s.status === "pending" && Date.parse(s.createdAt) >= heard && s.change.kind !== "priority" && !(s.change.kind === "relocate" && (f.guestNowIn || f.movedTo)));
  // New work "for this stay" touches a guest only when the case has one in the apartment (not moved).
  const guestInHouse = !!f.guest && !f.guestNowIn && !f.movedTo;
  const forGuest = (s: C.TicketSuggestion) =>
    s.change.kind === "relocate" ||
    (s.change.kind === "create" && s.change.scope === "reservation" && guestInHouse) ||
    (!!s.ticketId && !!f.tickets?.some((t) => t.id === s.ticketId && t.guestFacing));
  // A move first of all: it is the one that changes the guest's night.
  const rank = (s: C.TicketSuggestion) => (s.change.kind === "relocate" ? 0 : forGuest(s) ? 1 : 2);
  return [...live].sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
}

/**
 * Most urgent first, by what the guest is living through (NeedsYou.rank): urgent work nobody
 * has taken, a guest waiting (longest first), work the guest waits for, late work, decisions that touch
 * a guest in house, the rest; within a rank the one waiting longest. A need without a rank (an older
 * caller) goes by the old order: a guest waiting or affected first, then by reason.
 */
export function byUrgency(a: { need: NeedsYou; affected?: boolean; id?: string }, b: { need: NeedsYou; affected?: boolean; id?: string }): number {
  // The case's id last: the same cases always come in the same order.
  if (a.need.rank !== undefined && b.need.rank !== undefined) return a.need.rank - b.need.rank || a.need.since.getTime() - b.need.since.getTime() || (a.id ?? "").localeCompare(b.id ?? "");
  return Number(!!b.affected) - Number(!!a.affected) || REASONS.indexOf(a.need.reason) - REASONS.indexOf(b.need.reason) || a.need.since.getTime() - b.need.since.getTime();
}

/**
 * Whose work the board shows. "mine": I am in the room, I am answering the guest, or the work is mine;
 * and (in the board) every case that needs me: a case that waits for the viewer is theirs.
 */
export function inScope(f: CaseFacts, scope: C.BoardScope, viewer: Viewer, now = new Date()): boolean {
  if (scope === "all") return true;
  // A waiting guest is guest communication's, whatever tickets the case has.
  if (scope === "team") return !viewer.team || f.tickets.some((t) => t.team === viewer.team) || (viewer.team === "guest_communication" && !!guestWaitingSince(f, now));
  const me = (s: string | null | undefined) => !!s && (s === viewer.staffId || s === viewer.name);
  return (
    f.conversation.members.some((m) => me(m.id) || me(m.name)) ||
    me(f.conversation.assigneeId) ||
    f.tickets.some((t) => OPEN(t) && isMine(t, viewer))
  );
}

/**
 * whether a case is this team's. One of the team's own tickets is open (the chat's "asked for a
 * person" is not work); or the team is the case's guest communication team (teamFor of the apartment)
 * and the guest waits for a person, or one of its people answers them while the case is open. The
 * Teams row counts these cases and the board's `teamId` lists them.
 */
export function isTeamCase(f: CaseFacts, team: Pick<Team, "id" | "people">, teams: Team[], now: Date): boolean {
  if (teamWorkOf(f, team.id).length) return true;
  if (teamFor(teams, "guest_communication", f.city, f.managerId)?.id !== team.id) return false;
  if (guestIsWaiting(f, now)) return true;
  const a = f.conversation.assigneeId;
  return !f.closedAt && !!a && (team.people ?? []).some((p) => p.id === a || p.name === a || p.name === f.conversation.assigneeName);
}
