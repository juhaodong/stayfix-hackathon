import type { EntityManager } from "@mikro-orm/postgresql";
import { approvalOf } from "../domain/decisions.js";
import type * as C from "@stayfix/contracts";
import { clockTime,timeZoneOf } from "../domain/time.js";
import { visitorName } from "../domain/visits/guest-visit.js";
import { CaseSchema,EventSchema,OwnerSchema,TeamMemberSchema,TicketSchema } from "../entities/index.js";
import { guestWork, ticketHistory } from "./facts/work.js";
import { type CaseFacts, type TicketFacts } from "./facts/types.js";
import { firstName,OPEN_OR_DONE } from "./case-view/group.js";

/**
 * One group per case. Pure functions over the case's facts: who is in the group, what
 * happened in its work as one line each, and the guest's projection of both. Nothing is stored:
 * the group is the case's room (`Conversation.members`) plus the people its work and its decisions
 * bring in (a job's assignee). The owner is never a member; their answer is an event.
 */




/** What the guest's group is derived from: a few of a case's facts (`loadGuestGroupFacts` reads only these). */
export type GuestGroupFacts = Pick<CaseFacts, "guest" | "timeZone" | "closedAt" | "closedBy"> & {
  /** "Linienstraße 112 · C-142": the building's street address and the case's number. */
  name?: string;
  /** A colleague's own role, by person id, from their team (a guest-communication colleague who holds a repair is still guest support). */
  roles?: Record<string, C.GuestRole>;
  tickets: (Pick<TicketFacts, "id" | "team" | "assignee" | "status" | "eta" | "guestFacing" | "playbookStep" | "ownerApproval" | "ownerName" | "hold" | "acceptedAt" | "etaSetAt" | "startedAt" | "blocks" | "blockedAt" | "doneAt"> & {
    /** The job this one is a sub-job of, and whether it holds that job up ("Blocked by SF-207"). */
    parentId?: string | null;
    blocksParent?: boolean;
    assigneeId?: string | null;
  })[];
};

/**
 * The guest's group's facts in four queries (the guest's stream reads them on every case event, so
 * not the board's whole `CaseFacts`): the case with its guest and apartment, its jobs, their events
 * and the case's closing, and the owners of open approvals.
 */
export async function loadGuestGroupFacts(em: EntityManager, caseId: string): Promise<GuestGroupFacts | null> {
  const c = await em.findOne(CaseSchema, caseId, { populate: ["reservation", "unit", "unit.building"] });
  if (!c) return null;
  const tickets = await em.find(TicketSchema, { case: caseId }, { orderBy: { createdAt: "asc" } });
  const ids = tickets.map((t) => t.id);
  const assignees = [...new Set(tickets.flatMap((t) => (t.assignee ? [t.assignee.id] : [])))];
  const [events, owners, teams] = await Promise.all([
    em.find(EventSchema, { $or: [...(ids.length ? [{ ticketId: { $in: ids } }] : []), { caseId, type: "case.status_changed" }] }, { orderBy: { at: "asc" } }),
    em.find(OwnerSchema, { id: { $in: [...new Set(tickets.flatMap((t) => (approvalOf(t) ? [approvalOf(t)!.ownerId] : [])))] } }),
    assignees.length ? em.find(TeamMemberSchema, { person: { $in: assignees } }, { populate: ["team", "person"] }) : [],
  ]);
  const closed = c.status === "resolved" || c.status === "closed";
  const closing = events.filter((e) => e.payload.type === "case.status_changed" && (e.payload.to === "resolved" || e.payload.to === "closed")).at(-1);
  return {
    name: `${c.unit.building.address.split(",")[0]!.trim()} · ${c.key}`,
    roles: Object.fromEntries(teams.map((m) => [m.person.id, GUEST_ROLE[m.team.kind]])),
    guest: c.reservation ? { name: c.reservation.guest.fullName, checkOut: c.reservation.checkOutAt } : null,
    timeZone: timeZoneOf(c.unit.city),
    closedAt: closed ? (closing?.at ?? c.updatedAt) : null,
    closedBy: closed ? (closing?.actor ?? null) : null,
    tickets: tickets.map((t) => ({
      id: t.id,
      parentId: t.parentId ?? null,
      blocksParent: !!t.blocksParent,
      team: t.team,
      // A partner company is never named to the guest: its job's person goes by the role alone.
      assignee: t.assignee && visitorName(t.assignee) ? t.assignee.name : null,
      assigneeId: t.assignee?.id ?? null,
      status: t.status,
      eta: t.eta ?? null,
      guestFacing: t.guestFacing,
      playbookStep: t.playbookStep ?? null,
      ownerApproval: approvalOf(t) ?? null,
      ownerName: (approvalOf(t) && owners.find((o) => o.id === approvalOf(t)!.ownerId)?.name) ?? null,
      hold: t.hold ?? null,
      ...ticketHistory(events.filter((e) => e.ticketId === t.id), t.playbookStep),
    })),
  };
}

/** What a job on hold waits for, as the guest may hear it: an approval, or a part and its day (never its name). */
function holdOf(t: GuestGroupFacts["tickets"][number]): Partial<C.GuestGroup["events"][number]> {
  if (t.ownerApproval?.status === "pending") return { waitsFor: "approval" };
  if (t.hold?.kind === "part") return { waitsFor: "part", ...(t.hold.arrives ? { until: t.hold.arrives } : {}) };
  return {};
}

/** A kind of job as the guest names its person (`GuestRole`). */
export const GUEST_ROLE: Record<C.TeamKind, C.GuestRole> = { guest_communication: "support", property_management: "technician", guest_experience: "support", central_ops: "support", finops: "support", cleaning: "cleaner" };

/**
 * The group as the guest sees it. Members by first name and role: the guest, Fixie, the
 * colleagues `present` (who answer or wrote to the guest: the guest app's presence), the person who
 * has the job the guest waits for once they accepted it, gave a time, started or finished. Never
 * the owner (their answer reaches the guest as the status line, without name or amount). Events only about that job, as facts the guest
 * app words: never an amount, a part's name, a team, a note or a key. A hold still on says what it waits
 * for (a part and the day it arrives, or an approval): it is the only line the guest gets about it.
 */
export function guestGroupOf(f: GuestGroupFacts, present: string[]): C.GuestGroup {
  const waited = f.tickets.filter((t) => guestWork(t) && OPEN_OR_DONE(t));
  // A job that holds up the one the guest waits for is said to the guest too: its time is when theirs goes on.
  const blocker = (t: GuestGroupFacts["tickets"][number]) =>
    waited.some((g) => (g.hold?.kind === "job" && g.hold.ticketId === t.id) || (t.parentId === g.id && t.blocksParent));
  const work = f.tickets.filter((t) => waited.includes(t) || (OPEN_OR_DONE(t) && blocker(t)));
  const members: C.GuestGroup["members"] = [];
  if (f.guest) members.push({ name: firstName(f.guest.name), role: "guest", side: "guest" });
  members.push({ name: "Fixie", role: "assistant", side: "fixie" });
  const names = new Set<string>();
  // A colleague who has the job is named by it ("Tom · technician"), also when they wrote to the guest.
  const roleOf = (t: GuestGroupFacts["tickets"][number]) => (t.assigneeId && f.roles?.[t.assigneeId]) || GUEST_ROLE[t.team];
  const jobRole = new Map(work.flatMap((t) => (t.assignee ? [[firstName(t.assignee), roleOf(t)] as const] : [])));
  for (const p of present) if (!names.has(p)) (names.add(p), members.push({ name: p, role: jobRole.get(p) ?? "support", side: "team" }));
  const events: C.GuestGroup["events"] = [];
  type Kind = C.GuestGroup["events"][number]["kind"];
  for (const t of work) {
    const person = t.assignee && (t.acceptedAt || t.etaSetAt || t.startedAt || t.doneAt) ? firstName(t.assignee) : null;
    const role = person ? roleOf(t) : GUEST_ROLE[t.team];
    if (person && !names.has(person)) (names.add(person), members.push({ name: person, role, side: "team" }));
    const add = (at: Date | null | undefined, kind: Kind, more: Partial<C.GuestGroup["events"][number]> = {}) => at && events.push({ at: at.toISOString(), kind, who: person, role, ...more });
    add(t.acceptedAt, "accepted");
    if (t.eta && t.status !== "done") add(t.etaSetAt, "arrives", { time: clockTime(t.eta, f.timeZone) });
    add(t.startedAt, "started");
    for (const b of t.blocks) (add(b.from, "on_hold"), add(b.to, "resumed"));
    add(t.blockedAt, "on_hold", t.status === "blocked" ? holdOf(t) : {});
    // A blocker that ends is no news that the guest's own problem is fixed: their job's own "goes on" or "done" follows.
    if (waited.includes(t)) add(t.doneAt, "done");
  }
  if (f.closedAt && f.closedBy?.type === "guest") events.push({ at: f.closedAt.toISOString(), kind: "confirmed", who: null, role: "guest" });
  return { ...(f.name ? { name: f.name } : {}), members, events: events.sort((a, b) => a.at.localeCompare(b.at)) };
}

/** An event as one English sentence, the way the guest app says it in English: for Fixie, who speaks in the group. */
export function eventSentence(e: C.GuestGroup["events"][number], timeZone: string): string {
  const who = e.who ?? (e.role === "support" ? "Our colleague" : `The ${e.role.replace("_", " ")}`);
  const day = e.until ? new Date(`${e.until}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }) : null;
  const at = clockTime(new Date(e.at), timeZone);
  const said: Record<C.GuestGroup["events"][number]["kind"], string> = {
    accepted: `${who} has taken this on`,
    arrives: `${who} arrives around ${e.time ?? ""}`,
    started: `${who} started the work`,
    on_hold: e.waitsFor === "approval" ? "The work is on hold until it is approved" : e.waitsFor === "part" ? (day ? `The work is on hold until a part arrives on ${day}` : "The work is on hold: a part has been ordered") : "The work is on hold",
    resumed: "The work goes on",
    done: `${who} marked it fixed`,
    confirmed: "The guest confirmed it is fixed",
  };
  return `${at} ${said[e.kind]}.`;
}
