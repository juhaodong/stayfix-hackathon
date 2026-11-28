/** The facts' predicates about the work: late, open work, the main job, who has it. Pure functions of the facts. */
import type * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { HANDOVER_STEP } from "../../domain/case-workflow.service.js";
import { isOpenWork, waitedForOf } from "../../domain/tickets.service.js";
import { firstName } from "../../domain/names.js";

/**
 * The console's read models: the board of cases and
 * one case's panel. Queries only. Everything derived (stage, why a case needs the viewer, every
 * sentence) is computed here from facts, by the pure functions below and `case-view/sentences.ts`.
 */

import type { TicketFacts, CaseFacts, Viewer, EventLike, PhaseStep } from "./types.js";
import { guestWaitingSince } from "./guest.js";
import type { NeedsYou } from "../case-view/needs.js";

export const CLOSED: C.CaseStatus[] = ["resolved", "closed"];

export const OPEN = (t: { status: C.TicketStatus }) => OPEN_TICKET_STATUSES.includes(t.status);

/** A guest left unanswered this long needs a person (same as the old inbox). */
export const UNANSWERED_MS = 3 * 60_000;

/** Untaken work that is not "now" yet keeps its "Who takes this?" beside a waiting paper this long before it is due. */
export const UNTAKEN_DUE_SOON_MS = 2 * 3_600_000;

export const STAGES: C.CaseStage[] = ["reported", "assigned", "in_progress", "fixed", "confirmed"];

/**
 * The ticket the case's stage follows: the guest-facing one, else the oldest open one. The
 * "asked for a person" ticket is about the chat, not the fix, so it counts only when there is
 * nothing else. Cancelled tickets never count.
 */
export function mainTicket(tickets: TicketFacts[]): TicketFacts | undefined {
  // A job to pay a refund is the back office's, never the work the case follows.
  const live = tickets.filter((t) => t.status !== "cancelled" && !t.playbookStep?.startsWith("pay_refund:"));
  if (!live.length) return undefined;
  const work = live.filter((t) => t.playbookStep !== HANDOVER_STEP);
  // With no work, the hand-over is the case's job; a money hand-over that is done is not (a refund-only case is not "fixed" because its refund was decided).
  const pool = work.length ? work : live.filter((t) => !(t.handoverKind === "money" && !OPEN(t)));
  if (!pool.length) return undefined;
  const byAge = [...pool].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  // The work, not the hand-over: the job the guest waits for; else an open job a team does on
  // site before guest communication's (the catch-all playbook's "decide the next step" job is not the
  // work while a person added the real one); else what is open; else the first.
  const onSite = byAge.filter((t) => t.team !== "guest_communication");
  return waitedForOf(byAge) ?? onSite.find(OPEN) ?? byAge.find(OPEN) ?? onSite.at(-1) ?? byAge[0];
}

/**
 * The ticket the fix follows: on a case closed by moving the guest, the job the move released (the
 * repair the guest was waiting for) until it is cancelled, done or not; otherwise the main ticket
 * (not the next follow-up once the repair is done).
 */
export function followedTicket(f: Pick<CaseFacts, "tickets" | "movedTo" | "releasedByMove">): TicketFacts | undefined {
  const released = f.movedTo && f.releasedByMove ? f.tickets.find((t) => t.id === f.releasedByMove && t.status !== "cancelled") : undefined;
  return released ?? mainTicket(f.tickets);
}

/**
 * todo = reported, acknowledged or somebody has it = assigned, in progress or an ETA = in progress,
 * done = fixed.
 */
export function stageOfStatus(status: C.TicketStatus, eta: Date | null, assignee: string | null): C.CaseStage {
  if (status === "done") return "fixed";
  if (status === "in_progress" || (eta && (status === "acknowledged" || status === "todo"))) return "in_progress";
  if (status === "acknowledged" || assignee) return "assigned";
  return "reported";
}

/** Where the case stands. A blocked ticket keeps the stage it had before it was blocked. */
export function stageOf(caseStatus: C.CaseStatus, main: TicketFacts | undefined): C.CaseStage {
  if (CLOSED.includes(caseStatus)) return "confirmed";
  if (!main) return "reported";
  if (main.status === "blocked") return stageOfStatus(main.blockedFrom && main.blockedFrom !== "blocked" ? main.blockedFrom : "todo", main.eta, main.assignee);
  return stageOfStatus(main.status, main.eta, main.assignee);
}

export const isLate = (t: Pick<TicketFacts, "status" | "slaBreachedAt" | "dueAt">, now: Date) => OPEN(t) && t.status !== "blocked" && (!!t.slaBreachedAt || (!!t.dueAt && t.dueAt < now));

/** Work nobody has taken is "now" once it is due within this (or late, or has no due time). */
export const NOW_WINDOW_MS = 4 * 3_600_000;

/**
 * A guest who waits for named colleagues reaches their whole team and its lead once nobody has
 * answered for this long: the colleague may be off.
 */
export const LEAD_GUEST_WAIT_MS = 20 * 60_000;

/** The owner is asked or has said no: a hold that waits for a decision, not for a time. */
export const holdForDecision = (t: TicketFacts) => !!t.ownerApproval && (t.ownerApproval.status === "pending" || declinedNow(t));

/** Same name: by id, full name or the first name the seed uses. */
export function samePerson(a: { id?: string | null; name: string }, viewer: Viewer): boolean {
  if (!viewer.staffId && !viewer.name) return false;
  if (a.id && a.id === viewer.staffId) return true;
  if (!viewer.name) return false;
  return a.name === viewer.name || a.name === firstName(viewer.name) || firstName(a.name) === viewer.name;
}

/**
 * The viewer has this ticket: by the colleague's id. Facts written by hand in unit tests carry
 * no id; only there it falls back to the name (or the first name the seed uses).
 */
export function isMine(t: Pick<TicketFacts, "assignee" | "assigneeId"> | undefined, viewer: Viewer): boolean {
  if (t?.assigneeId) return !!viewer.staffId && t.assigneeId === viewer.staffId;
  if (!t?.assignee || !viewer.name) return false;
  return t.assignee === viewer.name || t.assignee === firstName(viewer.name);
}

/**
 * Work still open on a case: every open ticket but the "asked for a person" one (that is the chat).
 * A closed case with open work stays on the board until it is done (the lock that still needs a look).
 */
export function openWorkOf(f: Pick<CaseFacts, "tickets">): TicketFacts[] {
  return f.tickets.filter(isOpenWork);
}

/**
 * The untaken ticket the "Who takes this?" callout acts on: the one the "unassigned" reason points
 * at (a follow-up due soon, the open job of a closed case), else the open case's untaken main ticket.
 */
export function untakenOf(f: CaseFacts, main: TicketFacts | undefined, need: NeedsYou | null, known = true): TicketFacts | undefined {
  if (need?.reason === "unassigned" && need.ticket) return need.ticket;
  // A waiting paper may lead the card; the work nobody has taken keeps its "Who takes this?".
  if (need?.alsoUntaken) return need.alsoUntaken;
  // A closed case's open work nobody has taken keeps its callout while it is not "now" yet (a
  // job due on Sunday is not in "Needs you now", but whoever opens the case can still give it out).
  if (CLOSED.includes(f.status)) {
    if (!known) return undefined;
    const free = openWorkOf(f).filter((t) => t.status === "todo" && !t.assignee);
    return (main && free.includes(main) ? main : undefined) ?? free[0];
  }
  return main && OPEN(main) && main.status === "todo" && !main.assignee ? main : undefined;
}

/** The team's own open work in a case (not the chat's "asked for a person"). */
export function teamWorkOf(f: Pick<CaseFacts, "tickets">, teamId: string): TicketFacts[] {
  return f.tickets.filter((t) => t.teamId === teamId && OPEN(t) && t.playbookStep !== HANDOVER_STEP);
}

/**
 * The owner's note mentions the warranty: whole words only ("unwarranted" is not it), and
 * "guarantee" only as a thing ("under guarantee", "the guarantee"), never the verb ("I can't guarantee").
 */
export const WARRANTY = /(?<![\p{L}])(?:warranty|warranties|garantie|gewährleistung|gewaehrleistung|(?:under|the|a|any|its|their|no|on)\s+guarantee)(?![\p{L}])/iu;

export const mentionsWarranty = (note: string | null | undefined) => !!note && WARRANTY.test(note);

/** Real work the guest waits for: guest-facing, not the hand-over, not guest communication's chat side. */
export const guestWork = (t: Pick<TicketFacts, "guestFacing" | "playbookStep" | "team">) => t.guestFacing && t.playbookStep !== HANDOVER_STEP && t.team !== "guest_communication";

/** The viewer may estimate for the job's team: the ops lead or a partner manager (no team), or that team's people. */
export const mayEstimate = (t: Pick<TicketFacts, "team">, viewer: Viewer) => !viewer.team || viewer.team === t.team;

/**
 * Every job nobody has taken that the Fix tab asks about: the one untakenOf points at first,
 * then other open work nobody has taken that the guest waits for or that is due soon.
 */
export function untakenAllOf(f: CaseFacts, main: TicketFacts | undefined, need: NeedsYou | null, now: Date, known = true): TicketFacts[] {
  const first = untakenOf(f, main, need, known);
  if (!known) return first ? [first] : [];
  const soon = now.getTime() + UNTAKEN_DUE_SOON_MS;
  const more = openWorkOf(f).filter((t) => t !== first && t.status === "todo" && !t.assignee && (t === main || t.guestFacing || (!!t.dueAt && t.dueAt.getTime() <= soon)));
  return first ? [first, ...more] : more;
}

/** Something happened on the case after the owner approved: a block, a move, a job done. */
export function approvalOvertaken(f: Pick<CaseFacts, "tickets" | "movedTo">, t: TicketFacts): boolean {
  const decided = t.ownerApproval?.decidedAt ? Date.parse(t.ownerApproval.decidedAt) : null;
  if (decided === null) return false;
  const later = (d: Date | null | undefined) => !!d && d.getTime() > decided;
  return later(t.blockedAt) || later(f.movedTo?.at) || f.tickets.some((x) => later(x.doneAt));
}

// ---------------------------------------------------------------------------------------------
// Facts from events (pure)

/** The job replayed from its events: one step after each event that can change what phase it is in. */
export function phaseLogOf(events: EventLike[]): PhaseStep[] {
  const out: PhaseStep[] = [];
  let job: PhaseStep["job"] = { status: "todo", assignee: null, eta: null, hold: null, visitEndedAt: null, ownerPending: false };
  for (const row of [...events].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const e = row.payload;
    if (e.type === "decision.requested" && e.kind === "owner_cost") job = { ...job, ownerPending: true };
    else if (e.type === "decision.decided" && e.kind === "owner_cost") job = { ...job, ownerPending: false, ...(e.etaCleared ? { eta: null } : {}) };
    else if (e.type === "ticket.created") job = { ...job, status: "todo" };
    else if (e.type === "ticket.assigned") job = { ...job, assignee: e.assignee, visitEndedAt: null, ...(e.etaCleared ? { eta: null } : {}) };
    else if (e.type === "ticket.eta_set") job = { ...job, eta: e.eta };
    else if (e.type === "ticket.visit_ended") job = { ...job, visitEndedAt: row.at.toISOString(), eta: null };
    else if (e.type === "ticket.status_changed")
      job = {
        ...job,
        status: e.to,
        hold: e.to === "blocked" ? (e.hold ?? null) : null,
        visitEndedAt: e.to === "todo" || e.to === "acknowledged" ? job.visitEndedAt : null,
        ...(e.from === "done" || e.from === "cancelled" ? { eta: null } : {}),
      };
    else continue;
    out.push({ at: row.at, job });
  }
  return out;
}

/**
 * What a ticket's events say: who accepted it and when, when it was blocked and why, when done.
 * `notFixed` is the one definition of "the guest says it is not fixed" (for the board and the
 * Fix tab): the job was done, was reopened on the guest's "still not working" (the event's
 * `cause: "guest_not_fixed"`; before that field existed, the reopen's note), is not the hand-over
 * job, and has not moved since (accepted, a time, done, on hold).
 */
export function ticketHistory(events: EventLike[], playbookStep?: string | null): Pick<
  TicketFacts,
  "acceptedAt" | "acceptedBy" | "assignedAt" | "assignedBy" | "estimateNote" | "startedAt" | "etaSetAt" | "doneAt" | "doneBy" | "blockedAt" | "blockedFrom" | "blockReason" | "blocks"
> & { reopenedAt: Date | null; notFixed: TicketFacts["notFixed"]; lastReopen: TicketFacts["lastReopen"]; phaseLog: PhaseStep[] } {
  const h = {
    acceptedAt: null as Date | null,
    acceptedBy: null as TicketFacts["acceptedBy"],
    assignedAt: null as Date | null,
    assignedBy: null as string | null,
    estimateNote: null as string | null,
    startedAt: null as Date | null,
    etaSetAt: null as Date | null,
    doneAt: null as Date | null,
    doneBy: null as string | null,
    blockedAt: null as Date | null,
    blockedFrom: null as C.TicketStatus | null,
    blockReason: null as string | null,
    blocks: [] as TicketFacts["blocks"],
    reopenedAt: null as Date | null,
    notFixed: null as TicketFacts["notFixed"],
    lastReopen: null as TicketFacts["lastReopen"],
    phaseLog: phaseLogOf(events),
  };
  // When the latest cost estimate was made: a block without a reason of its own was the estimate's.
  let estimateAt: Date | null = null;
  // The amount the owner was last asked for, and their latest yes: a block that ends with it
  // ended because they approved, not because the job was reopened.
  // The owner's yes is written in the same command as the move out of the block, each with its own
  // clock reading: in the same millisecond either may sort first. Looked for on both sides (as reasonOf).
  const approvals = events.filter((x) => x.payload.type === "decision.decided" && x.payload.approved);
  const requests = events.filter((x) => x.payload.type === "decision.requested");
  const approvalOf = (end: EventLike) => approvals.find((x) => Math.abs(x.at.getTime() - end.at.getTime()) < 2_000 && sameActor(x.actor, end.actor));
  const askedBefore = (at: Date) => {
    const r = requests.filter((x) => x.at.getTime() <= at.getTime() + 2_000).sort((a, b) => a.at.getTime() - b.at.getTime()).at(-1);
    return r?.payload.type === "decision.requested" ? r.payload.amountEur : null;
  };
  let blockedBySystem = false;
  const person = (a: C.Actor) => (a.type === "staff" || a.type === "owner" ? a.name : null);
  const sameActor = (a: C.Actor, b: C.Actor) => JSON.stringify(a) === JSON.stringify(b);
  const reasonOf = (block: EventLike): string | null => {
    const t = block.at.getTime();
    const hit = events
      .filter((x) => x.payload.type === "ticket.comment" && sameActor(x.actor, block.actor) && x.at.getTime() >= t && x.at.getTime() - t < 2_000)
      .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
    return hit?.payload.type === "ticket.comment" ? hit.payload.text : null;
  };
  const guestSaysNotFixed = (reopen: EventLike) => {
    if (playbookStep === HANDOVER_STEP) return false;
    if (reopen.payload.type === "ticket.status_changed" && reopen.payload.cause) return reopen.payload.cause === "guest_not_fixed";
    // Written before the field existed: the reopen's own note said so.
    const t = reopen.at.getTime();
    return events.some((x) => x.payload.type === "ticket.comment" && sameActor(x.actor, reopen.actor) && Math.abs(x.at.getTime() - t) < 2_000 && /^Reopened: guest says/i.test(x.payload.text));
  };
  for (const row of [...events].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const e = row.payload;
    switch (e.type) {
      case "ticket.status_changed":
        // Back from a block to the status it had before (the owner approved) is no reopen:
        // the job is where it was, with who had it and when.
        const backFromBlock = e.from === "blocked" && e.to === h.blockedFrom;
        // The guest said it is not fixed: the reopen's own note says so (CaseWorkflowService.escalate).
        // Any other move of the job after that is the next move.
        if (e.to === "todo" && e.from === "done" && guestSaysNotFixed(row)) h.notFixed = { at: row.at, doneAt: h.doneAt, doneBy: h.doneBy };
        else if (e.to !== "todo") h.notFixed = null;
        if (e.to === "todo" && !backFromBlock) {
          // Brought back after it was done: the round that ended stays as one line of history.
          if (e.from === "done" && h.doneAt) {
            h.lastReopen = { doneAt: h.doneAt, doneBy: h.doneBy, at: row.at, byGuest: guestSaysNotFixed(row) };
          }
          Object.assign(h, { acceptedAt: null, acceptedBy: null, startedAt: null, doneAt: null, doneBy: null, etaSetAt: null, reopenedAt: row.at });
          // A reopened job starts a clean history: the last round's blocks are not this round's.
          if (e.from === "done" || e.from === "cancelled") h.blocks = [];
        }
        if (e.to === "acknowledged" && !h.acceptedAt) {
          h.acceptedAt = row.at;
          h.acceptedBy = person(e.actor) ? { name: person(e.actor)! } : null;
        }
        if (e.to === "in_progress" && !h.startedAt) h.startedAt = row.at;
        if (e.to === "done") {
          h.doneAt = row.at;
          h.doneBy = person(e.actor);
        }
        // A block that ends stays in the history: the step it held up says it.
        // Without a reason of its own, a block an estimate made keeps the estimate's note, as the live step says it.
        if (e.from === "blocked" && e.to !== "blocked" && h.blockedAt) {
          const estimated = !!estimateAt && estimateAt.getTime() >= h.blockedAt.getTime() - 2_000;
          const byEstimate = estimated ? h.estimateNote : null;
          // Ended by the owner's yes in the same command (OwnersService.decide): said as such.
          const approval = approvalOf(row);
          const askedEur = approval ? askedBefore(approval.at) : null;
          const byApproval = !!approval && askedEur !== null;
          const reason = h.blockReason ?? byEstimate;
          h.blocks.push({
            from: h.blockedAt,
            to: row.at,
            // The system's "waiting for the owner's OK" is said by the approval itself.
            reason: byApproval && blockedBySystem ? null : reason,
            // `asked`: the block was made to ask the owner (an estimate above the limit, or the system's).
            ...(byApproval ? { approved: { amountEur: askedEur!, at: approval!.at, asked: estimated || blockedBySystem } } : {}),
          });
        }
        if (e.to === "blocked") {
          h.blockedAt = row.at;
          h.blockedFrom = e.from;
          // changeStatus leaves its reason as a comment of the same person in the same command: the
          // same moment or one just after (rows of the same millisecond come in any order).
          h.blockReason = reasonOf(row);
          blockedBySystem = row.actor.type === "system";
        } else {
          h.blockedAt = null;
          h.blockedFrom = null;
          h.blockReason = null;
        }
        break;
      case "ticket.comment":
        break;
      case "ticket.assigned":
        if (e.assignee && !h.assignedAt) h.assignedAt = row.at;
        // Who made the current assignment (a lead giving it to someone, or the person themselves).
        h.assignedBy = e.assignee ? person(e.actor) : null;
        if (e.etaCleared) h.etaSetAt = null; // the time went with the person taken off
        break;
      case "ticket.eta_set":
        h.etaSetAt = row.at;
        if (h.notFixed && row.at > h.notFixed.at) h.notFixed = null;
        break;
      case "decision.decided":
        if (e.etaCleared) h.etaSetAt = null; // the decision cleared a stale time
        break;
      case "ticket.cost_estimated":
        h.estimateNote = e.note?.trim() || null;
        estimateAt = row.at;
        break;
      default:
        break;
    }
  }
  return h;
}

// ---------------------------------------------------------------------------------------------
// The service

/**
 * Closed without a staff member or an owner doing anything in it, up to its closing.
 * A team case was found by a team, so it is never solved by Fixie alone.
 */
export function solvedByFixie(caseStatus: C.CaseStatus, origin: "guest" | "team", actors: C.Actor[]): boolean {
  return origin === "guest" && CLOSED.includes(caseStatus) && !actors.some((a) => a.type === "staff" || a.type === "owner");
}

/** Why it is on hold: the reason given, or the owner's OK it waits for (the system writes no reason then). */
export function holdReasonOf(t: Pick<TicketFacts, "blockReason" | "ownerApproval" | "ownerName"> | undefined): string | null {
  if (!t) return null;
  if (t.blockReason) return t.blockReason;
  const a = t.ownerApproval;
  return a?.status === "pending" ? `Waiting for ${t.ownerName ?? "the owner"} to approve €${a.amountEur}` : null;
}

/**
 * The facts every card says the same way: the case's row, a job's card and an apartment's row
 * all call this, so "late", "the guest is waiting", "on hold because …", "waits for the owner's OK" and
 * "nobody has it" never disagree between pages. `t`: the job the card is about (a case's main job);
 * null when there is none. `f`: null for a job without a case (a building's or a team's job): the
 * same late and hold rules, and nothing the case would say (no guest waiting).
 */
export function workFactsOf(f: CaseFacts | null, t: TicketFacts | null, now: Date): C.WorkFacts {
  const late = !!t && isLate(t, now);
  const waiting = f ? guestWaitingSince(f, now) : null;
  const approval = t?.ownerApproval;
  return {
    late,
    lateSince: late && t ? (t.slaBreachedAt ?? t.dueAt)?.toISOString() ?? null : null,
    guestWaitingSince: waiting ? waiting.toISOString() : null,
    onHold: t?.status === "blocked" ? { since: (t.blockedAt ?? t.createdAt).toISOString(), reason: holdReasonOf(t) } : null,
    waitsForOwner: approval?.status === "pending" ? { since: approval.requestedAt, amountEur: approval.amountEur } : null,
    untaken: !!t && OPEN(t) && !t.assignee,
  };
}

/**
 * (moved here from apartments.service, the one place facts about work live.)
 * This job will not be done when the next guests arrive: it is blocked, already late, or due
 * (or expected, `eta`) after their check-in. A job without any time is no reason. Only the
 * apartment's own work counts: the building's (the lift) is said once on the building, and work for
 * the stay in house is not the next guests'. Pure.
 */
export function notDoneBy(
  t: { status: C.TicketStatus; dueAt?: Date | null; eta?: Date | null; slaBreachedAt?: Date | null; scope: C.TicketScope },
  next: { id: string; checkIn: Date },
  now: Date,
): boolean {
  if (t.scope.kind === "building") return false;
  if (t.scope.kind === "reservation" && t.scope.reservationId !== next.id) return false;
  if (t.status === "blocked") return true;
  if (t.slaBreachedAt || (t.dueAt && t.dueAt < now)) return true;
  return (!!t.dueAt && t.dueAt > next.checkIn) || (!!t.eta && t.eta > next.checkIn);
}

/**
 * The owner's no is the reason for a block only while it is the latest thing that happened to it:
 * the decision came after the ticket was blocked (it was blocked to ask the owner). A later block
 * ("Part arrives Friday") has its own reason.
 */
export function declinedNow(t: TicketFacts | undefined): boolean {
  const a = t?.ownerApproval;
  if (!a || a.status !== "declined" || !a.decidedAt) return false;
  return !t!.blockedAt || Date.parse(a.decidedAt) >= t!.blockedAt.getTime();
}

/** The team note that says the guest found it still broken after it was marked done; found by this text. */
export const NOT_FIXED_MARK = "still does not work after it was marked done";
