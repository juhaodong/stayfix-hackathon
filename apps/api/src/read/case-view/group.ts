/** The group as the team sees it: its members, the work's events as lines, a row's activity. Pure functions of the facts. */
import type * as C from "@stayfix/contracts";
import { jobPhase, phaseDay, phaseTime } from "@stayfix/contracts";
import { refundAskOpenSince } from "../../domain/refund-ask.js";
import { clockTime } from "../../domain/time.js";
import { type Message,type Team } from "../../entities/index.js";
import { calloutKey, calloutTitle } from "./work.js";
import { type CaseFacts, type TicketFacts } from "../facts/types.js";
import { HANDOVER_STEP } from "../../domain/case-workflow.service.js";

export { firstName } from "../../domain/names.js";
import { firstName } from "../../domain/names.js";
export const OPEN_OR_DONE = (t: Pick<TicketFacts, "status">) => t.status !== "cancelled";
/** The jobs a group talks about: not the "asked for a person" hand-over (the room itself answers it). */
export const jobsOf = (f: Pick<CaseFacts, "tickets">) => f.tickets.filter((t) => t.playbookStep !== HANDOVER_STEP && OPEN_OR_DONE(t));

/**
 * One group per case. Pure functions over the case's facts: who is in the group, what
 * happened in its work as one line each, and the guest's projection of both. Nothing is stored:
 * the group is the case's room (`Conversation.members`) plus the people its work and its decisions
 * bring in (a job's assignee). The owner is never a member; their answer is an event.
 */

/** The one word for what a person does in a group, by the kind of job they have or their team. */
export const ROLE_WORD: Record<C.TeamKind, string> = {
  guest_communication: "guest support",
  property_management: "technician",
  guest_experience: "guest support",
  central_ops: "guest support",
  finops: "guest support",
  cleaning: "cleaner",
};

/**
 * Who is in the group, for staff: the guest, Fixie, the room's colleagues, each job's assignee. One entry per person, in that order.
 * The owner is never a member (not part of the day's work): their answer is an event of the group.
 */
export function groupMembersOf(f: CaseFacts, teams: Pick<Team, "kind" | "name" | "people" | "leadId">[]): C.GroupMember[] {
  const out: C.GroupMember[] = [];
  const answeringId = f.conversation.mode !== "agent" ? f.conversation.assigneeId : null;
  if (f.origin === "guest" && f.guest) out.push({ id: "guest", name: f.guest.name, role: "guest", side: "guest" });
  out.push({ id: "fixie", name: "Fixie", role: "AI assistant", side: "fixie", ...(f.origin === "guest" && f.conversation.mode === "agent" ? { answering: true } : {}) });
  const jobs = jobsOf(f);
  const jobOf = (name: string) => jobs.find((t) => t.assignee === name && t.status !== "done") ?? jobs.find((t) => t.assignee === name);
  const teamWord = (id: string) => {
    const t = teams.find((x) => (x.people ?? []).some((p) => p.id === id));
    // A lead is named by the team they lead ("Guest Communication lead"), not by a title nobody has.
    const led = teams.find((x) => x.leadId === id);
    if (led) return `${led.name} lead`;
    return t ? ROLE_WORD[t.kind] : "colleague";
  };
  const seen = new Set<string>();
  for (const m of f.conversation.members) {
    if (m.id === "fixie" || seen.has(m.name)) continue;
    seen.add(m.name);
    const job = jobOf(m.name);
    const answering = answeringId === m.id;
    out.push({ id: m.id, name: m.name, role: job ? ROLE_WORD[job.team] : answering ? ROLE_WORD.guest_communication : teamWord(m.id), side: "team", ...(answering ? { answering } : {}) });
  }
  for (const t of jobs) {
    if (!t.assignee || seen.has(t.assignee)) continue;
    seen.add(t.assignee);
    out.push({ id: `assignee:${t.assignee}`, name: t.assignee, role: ROLE_WORD[t.team], side: "team" });
  }
  return out;
}

/** The case's jobs for the people who do them, oldest first. */
export function groupJobsOf(f: Pick<CaseFacts, "tickets" | "timeZone">, now: Date): NonNullable<C.CaseGroup["jobs"]> {
  return jobsOf(f).map((t) => ({
    ticketId: t.id,
    ticketKey: t.key,
    title: t.title,
    team: t.team,
    status: t.status,
    assignee: t.assignee,
    eta: t.eta?.toISOString() ?? null,
    blockReason: t.blockedAt ? t.blockReason : null,
    description: t.description,
    ...(t.department ? { department: t.department } : {}),
    ...(t.priority ? { priority: t.priority } : {}),
    assigneeId: t.assigneeId ?? null,
    external: !!t.assigneeExternal,
    guestFacing: t.guestFacing,
    hold: t.hold ?? null,
    heldFrom: t.status === "blocked" ? t.blockedFrom : null,
    phase: phaseOf(t, f.timeZone, now),
    parentId: t.parentId ?? null,
    blocksParent: !!t.blocksParent,
  }));
}

export function phaseOf(t: TicketFacts, timeZone: string, now: Date): C.JobPhaseView {
  return jobPhase({ status: t.status, assignee: t.assignee, department: t.department, eta: t.eta?.toISOString() ?? null, scheduledDate: t.scheduledDate, scheduledTime: t.scheduledTime, hold: t.hold, ownerPending: t.ownerApproval?.status === "pending", visitEndedAt: t.visitEndedAt?.toISOString() ?? null }, now, timeZone);
}

export const euros = (n: number) => `€${n.toLocaleString("en-GB")}`;

/**
 * What happened in the case's work, oldest first, as one compact line each (the console adds the
 * time): a job taken, assigned, accepted, a time, started, on hold, done, brought back; the owner
 * asked and deciding; the guest moved or confirming; each open decision that is not pinned (`lead`)
 * where it arose; each paper. With one job it is "the job"; with more, its title.
 */
export function groupEventsOf(f: CaseFacts, callouts: C.FixCallout[], lead: string | null): C.GroupEvent[] {
  const out: C.GroupEvent[] = [];
  const add = (at: Date | string | null | undefined, kind: C.GroupEvent["kind"], text: string, extra: Partial<C.GroupEvent> = {}) => {
    if (!at) return;
    out.push({ at: typeof at === "string" ? at : at.toISOString(), kind, text, ...extra });
  };
  const jobs = jobsOf(f);
  const one = jobs.length <= 1;
  const job = (t: TicketFacts) => (one ? "the job" : `“${t.title}”`);
  const Job = (t: TicketFacts) => (one ? "The job" : `“${t.title}”`);
  const at = (d: Date) => clockTime(d, f.timeZone);
  // A pending or decided approval that a decision card shows already is not said again as a line.
  const carded = new Set(callouts.flatMap((c) => (c.kind === "owner_approval" ? [c.ticketId] : [])));

  // Where this case starts in the stay's one conversation: a later case of the same stay begins here.
  add(f.createdAt, "work", `Case ${f.key}: ${f.title}`);
  for (const t of jobs) {
    const before = out.length;
    workLinesOf(t);
    const lines = out.splice(before);
    const steps = t.phaseLog ?? [];
    const near = (x: C.GroupEvent, at: Date) => Date.parse(x.at) === at.getTime();
    out.push(...lines.filter((x) => x.kind !== "work" || !steps.some((s) => near(x, s.at))));
    let last: string | null = null;
    for (const [i, step] of steps.entries()) {
      if (steps[i + 1]?.at.getTime() === step.at.getTime()) continue;
      const phase = jobPhase({ ...step.job, department: t.department }, step.at, f.timeZone);
      if (phase.label === last) continue;
      last = phase.label;
      const said = phase.phase === "visit_ended" ? undefined : lines.find((x) => x.kind === "work" && near(x, step.at));
      add(step.at, "work", said?.text ?? phase.label, { job: { ticketId: t.id, key: t.key, title: t.title, ...(t.department ? { department: t.department } : {}), phase } });
    }
  }
  function workLinesOf(t: TicketFacts) {
    if (t.assignedAt && t.assignee && !(t.acceptedAt && t.acceptedAt.getTime() - t.assignedAt.getTime() < 5_000 && t.acceptedBy?.name === t.assignee)) {
      add(t.assignedAt, "work", t.assignedBy && t.assignedBy !== t.assignee ? `${t.assignedBy} assigned ${job(t)} to ${t.assignee}` : `${t.assignee} took ${job(t)}`);
    }
    if (t.acceptedAt) add(t.acceptedAt, "work", `${t.acceptedBy?.name ?? t.assignee ?? "Someone"} accepted ${job(t)}`);
    // Work done in the chat (guest communication) is not a visit: "done by", never "arrives".
    if (t.etaSetAt && t.eta) add(t.etaSetAt, "work", t.team === "guest_communication" ? `${t.assignee ?? t.teamName} expects to be done by ${at(t.eta)}` : `${t.assignee ?? t.teamName} arrives ${at(t.eta)}`);
    if (t.startedAt) add(t.startedAt, "work", `${t.assignee ?? t.teamName} started ${job(t)}`);
    for (const b of t.blocks) {
      add(b.from, "work", b.reason ? `${Job(t)} is on hold: ${b.reason}` : `${Job(t)} is on hold`);
      if (b.approved) {
        // The owner's note, when this approval is the latest one (the ticket keeps only that).
        const a = t.ownerApproval;
        const note = a?.note && a.decidedAt && Math.abs(Date.parse(a.decidedAt) - b.approved.at.getTime()) < 5_000 ? `: “${a.note}”` : "";
        add(b.approved.at, "owner", `${t.ownerName ?? "The owner"} approved ${euros(b.approved.amountEur)}${note}`);
      }
    }
    if (t.blockedAt) add(t.blockedAt, "work", t.blockReason ? `${Job(t)} is on hold: ${t.blockReason}` : `${Job(t)} is on hold`);
    const a = t.ownerApproval;
    if (a) {
      // Asking is the decision card's while it is open; the owner's answer is a line for everyone.
      if (!carded.has(t.id)) add(a.requestedAt, "owner", `${t.ownerName ?? "The owner"} was asked to approve ${euros(a.amountEur)}`);
      if (a.decidedAt && a.status !== "pending" && !t.blocks.some((b) => b.approved && Math.abs(b.approved.at.getTime() - Date.parse(a.decidedAt!)) < 5_000))
        add(a.decidedAt, "owner", `${t.ownerName ?? "The owner"} ${a.status === "approved" ? "approved" : "declined"} ${euros(a.amountEur)}${a.note ? `: “${a.note}”` : ""}`);
    }
    if (t.lastReopen) add(t.lastReopen.at, "work", t.lastReopen.byGuest && f.guest ? `${firstName(f.guest.name)} said ${job(t)} is not fixed` : `${Job(t)} was brought back`);
    if (t.doneAt) add(t.doneAt, "work", one ? "Fixed" : `${t.doneBy ?? t.assignee ?? "Someone"} marked ${job(t)} done`);
  }

  if (f.movedTo && f.guest) add(f.movedTo.at, "work", `${firstName(f.guest.name)} moved to ${f.movedTo.unitCode}`);
  if (f.closedAt) {
    const by = f.closedBy;
    add(f.closedAt, "work", by?.type === "guest" && f.guest ? `Confirmed by ${firstName(f.guest.name)}` : f.solvedByFixie ? "Solved by Fixie" : "The case is closed");
  }
  for (const c of callouts) {
    if (c.kind === "nothing_needed" || calloutKey(c) === lead) continue;
    const arose =
      c.kind === "owner_approval"
        ? (c.approval.decidedAt ?? c.approval.requestedAt)
        : c.kind === "suggestion"
          ? c.suggestion.createdAt
          : c.kind === "not_fixed"
            ? c.reopenedAt
            : "ticketId" in c
              ? (f.tickets.find((t) => t.id === c.ticketId)?.openedAt ?? f.createdAt)
              : (refundAskOpenSince(f.refundMarks ?? [])?.toISOString() ?? f.createdAt); // the guest's money request
    add(arose, "decision", calloutTitle(c), { calloutKey: calloutKey(c) });
  }
  for (const d of f.documents) {
    if (d.status === "planned" || d.status === "dismissed") continue;
    add(d.createdAt, "paper", d.title, { documentId: d.id });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * A group's row in the console's list: its last message with the sender as the viewer
 * reads it ("Anna", "Fixie", "You", "Tom"), and when others wrote after the viewer's own last
 * message (newest first, at most 20). StayFix's own lines (`system`) and Fixie's team-only lines
 * count as neither.
 */
export function activityOf(conversationId: string, messages: Pick<Message, "role" | "text" | "audience" | "createdAt" | "author">[], viewer: { staffId: string | null }, guestName: string | null): C.GroupActivity {
  // Fixie's team-only lines retell what the work's events say (a time, a job taken): not a message of the group's.
  // A guest's group: the team's notes live in the Work drawer, not in the group, so not in its row.
  const said = messages.filter((m) => m.role !== "system" && !(m.audience !== "everyone" && (m.role === "agent" || guestName)) && m.text.trim()).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const mine = (m: (typeof said)[number]) => m.role === "staff" && !!viewer.staffId && m.author?.id === viewer.staffId;
  const who = (m: (typeof said)[number]) =>
    mine(m) ? "You" : m.role === "guest" ? (guestName ? firstName(guestName) : "Guest") : m.role === "agent" && m.author && m.author.id !== "fixie" ? m.author.name : m.role === "agent" || m.author?.id === "fixie" ? "Fixie" : firstName(m.author?.name ?? "A colleague");
  const last = said.at(-1);
  const lastMine = [...said].reverse().find(mine);
  const unread = said.filter((m) => !mine(m) && (!lastMine || m.createdAt > lastMine.createdAt));
  return {
    conversationId,
    last: last ? { who: who(last), text: oneLine(last.text), at: last.createdAt.toISOString(), teamOnly: last.audience !== "everyone" } : null,
    unreadAt: unread
      .slice(-20)
      .reverse()
      .map((m) => m.createdAt.toISOString()),
  };
}

/** A message as one line of a list row: the first line, markdown marks dropped, at most 140 characters. */
export function oneLine(text: string): string {
  const flat = text.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  return flat.length <= 140 ? flat : `${flat.slice(0, 139).replace(/\s+\S*$/, "")}…`;
}

const PRESSING: Record<C.JobPhase, number> = { on_hold: 0, unassigned: 1, booked: 2, on_the_way: 3, on_site: 4, visit_ended: 5, accepted: 6, done: 9, cancelled: 9 };

/**
 * Who or what the case waits for, most pressing first: the viewer's own move, then each open
 * job by its phase. The top bar names the first; the Work brief lists them all.
 */
export function waitingForOf(f: CaseFacts, d: Pick<C.PanelCase, "card" | "documents">, viewerId: string | null, now: Date): C.WaitingFor[] {
  const out: C.WaitingFor[] = [];
  const guest = f.origin === "guest" && f.guest ? firstName(f.guest.name) : null;
  const refund = d.documents.find((x) => x.kind === "compensation" && (x.status === "needs_ok" || (x.status === "waiting_lead" && !!viewerId && !!x.waitingFor?.some((l) => l.id === viewerId))));
  if (refund) out.push({ who: "You", label: refund.amountCents ? `Your OK · refund ${euros(refund.amountCents / 100)}` : "Your OK · refund", you: true });
  const n = d.card.needsYou;
  if (n?.reason === "guest_waiting" && guest) out.push({ who: guest, label: `${guest} is waiting for you`, you: true });
  else if (n?.reason === "not_fixed" && guest) out.push({ who: guest, label: `${guest} says it is not fixed`, you: true });
  else if (n?.reason === "decision") out.push({ who: "You", label: "Your decision", you: true });
  const open = jobsOf(f).filter((t) => t.status !== "done" && t.status !== "cancelled");
  const phased = pressingJobs(f, now);
  phased.sort((a, b) => PRESSING[a.p.phase] - PRESSING[b.p.phase] || Number(!!b.t.urgent) - Number(!!a.t.urgent));
  for (const { t, p } of phased) {
    const who = t.assignee ?? t.teamName;
    const mine = !!viewerId && t.assigneeId === viewerId;
    const time = p.when ? phaseTime(p.when, now, f.timeZone) : null;
    const hold = t.hold;
    const label =
      p.phase === "unassigned" ? `Somebody to take ${t.key}`
      : p.phase === "booked" ? `${who} to accept`
      : p.phase === "accepted" ? (time ? `${who} · ${time}` : `${who} to give a time`)
      : p.phase === "on_the_way" ? (time ? `${ROLE_WORD[t.team][0]!.toUpperCase()}${ROLE_WORD[t.team].slice(1)} on the way · ${time}` : `${who} on the way`)
      : p.phase === "on_site" ? `${who} on site`
      : p.phase === "visit_ended" ? (time ? `${who} back ${time}` : `${who} to set a new time`)
      : hold?.kind === "part" ? (hold.arrives ? `Part arrives ${phaseDay(hold.arrives, now, f.timeZone)}` : "Part on its way")
      : hold?.kind === "job" ? `Waiting for ${hold.ticketKey}`
      : p.label === "Waiting for the owner's OK" || hold?.kind === "owner" ? `${t.ownerName ?? "The owner"}'s OK`
      : `${t.key} on hold`;
    out.push({ who, label, you: mine && (p.phase === "unassigned" || p.phase === "booked"), ticketKey: t.key });
  }
  return out;
}

function pressingJobs(f: CaseFacts, now: Date) {
  return jobsOf(f)
    .filter((t) => t.status !== "done" && t.status !== "cancelled")
    .map((t) => ({ t, p: phaseOf(t, f.timeZone, now) }))
    .sort((a, b) => PRESSING[a.p.phase] - PRESSING[b.p.phase] || Number(!!b.t.urgent) - Number(!!a.t.urgent));
}

/** Where the work stands, in one sentence: the most pressing open job, or who is helping the guest. */
export function nowLineOf(f: CaseFacts, now: Date): string {
  const top = pressingJobs(f, now)[0];
  const guest = f.origin === "guest" && f.guest ? firstName(f.guest.name) : null;
  if (!top) {
    // A hand-over still open says so first: a moved guest's follow-up stays on the closed case.
    const asked = f.tickets.some((t) => t.playbookStep === HANDOVER_STEP && t.status !== "done" && t.status !== "cancelled");
    if (guest && asked) return `${guest} waits for a colleague.`;
    if (f.closedAt) return "The case is closed.";
    return guest ? `Fixie is helping ${guest}.` : "Nothing is open.";
  }
  const { t, p } = top;
  const who = t.assignee ?? t.teamName;
  const time = p.when ? phaseTime(p.when, now, f.timeZone) : null;
  const hold = t.hold;
  switch (p.phase) {
    case "unassigned":
      return `Nobody has “${t.title}” yet.`;
    case "booked":
      return `${who} was asked to take “${t.title}”.`;
    case "accepted":
      return time ? `${who} comes ${time}.` : `${who} accepted “${t.title}”, no time yet.`;
    case "on_the_way":
      return time ? `${who} is on the way, about ${time}.` : `${who} is on the way.`;
    case "on_site":
      return `${who} is on site.`;
    case "visit_ended":
      return time ? `${who} left and comes back ${time}.` : `${who} left without a new time.`;
    default:
      if (hold?.kind === "part") return `“${t.title}” waits for a part (${hold.part})${hold.arrives ? `, arriving ${phaseDay(hold.arrives, now, f.timeZone)}` : ""}.`;
      if (hold?.kind === "job") return `“${t.title}” waits for ${hold.ticketKey}.`;
      if (hold?.kind === "other") return `“${t.title}” is on hold: ${hold.text}`;
      if (hold?.kind === "owner" || t.ownerApproval?.status === "pending") return `“${t.title}” waits for ${t.ownerName ?? "the owner"}'s OK.`;
      return t.blockReason ? `“${t.title}” is on hold: ${t.blockReason}` : `“${t.title}” is on hold.`;
  }
}
