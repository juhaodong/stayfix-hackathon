import { appliancesOfUnit } from "../domain/places.js";
import type { EntityManager } from "@mikro-orm/postgresql";
import { approvalOf } from "../domain/decisions.js";
import { MESSAGE_ORDER } from "../domain/message-order.js";
import type * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { lowerFirst, upperFirst, type PlaceFacts } from "@stayfix/documents";
import { playbookFor, type Playbook, TEAM_LABEL } from "@stayfix/playbook";
import { clockTime, timeZoneOf } from "../domain/time.js";
import { isOpenWork, scopeUnitIds, waitedForOf } from "../domain/tickets.service.js";
import {
  CaseSchema,
  EventSchema,
  MessageSchema,
  OwnerSchema,
  ReservationSchema,
  TeamSchema,
  TicketSchema,
  UnitSchema,
  type Building,
  type Case,
  type Manager,
  type Message,
  type Owner,
  type Reservation,
  type Team,
  type Ticket,
  type Unit,
} from "../entities/index.js";
import { HANDOVER_STEP } from "../domain/case-workflow.service.js";
import { PROBLEM_CASES } from "../domain/cases.service.js";
import { routedScope, teamFor } from "../domain/routing.js";
import { maskNames, redact } from "../domain/privacy.js";
import { endedByMove } from "../domain/moves.js";
import { arrivesLater, staysNow, OFF_STATES } from "../domain/stays.js";
import { DocumentSchema, type DocumentRow } from "./document.entity.js";
import { loadTeams } from "../domain/people.js";

/**
 * Everything a document may be written from: the case, its tickets and events, the apartment,
 * the owner and the manager, the booking. Loaded once per write, read only.
 */

/** The stay a document is about: enough for a stay or landlord confirmation. */
export interface StayRecord {
  unit: Unit;
  building: Building;
  owner: Owner;
  manager: Manager;
  reservation: Reservation | null;
  tz: string;
  /** Where the guest stayed before a move, and when they left it; null when they never moved. */
  earlier: { unit: Unit; building: Building; until: Date } | null;
}

export interface CaseRecord extends StayRecord {
  c: Case;
  playbook: Playbook;
  /** Oldest first. */
  tickets: Ticket[];
  /** The case's events, oldest first. */
  events: C.DomainEvent[];
  messages: Message[];
  teams: Team[];
  /** Bookings in the building that are in house or still to come. */
  stays: Reservation[];
  /** Where the guest was moved to, if they were. */
  movedTo: Unit | null;
  /** When the guest was moved out of the case's apartment (the case's `reservation.relocated`); null when never. */
  movedAt: Date | null;
  /** The case's number on its papers: the main ticket's key, else the booking's code. */
  number: string;
  /** Every owner: the one asked for a cost approval is the ticket's, not always the case's apartment's. */
  owners: Owner[];
  /** Messages of this case start after this (an earlier problem in the same conversation; never a document request). */
  since: Date | null;
  /** Refunds already sent on this booking (any case). */
  refundsSent: DocumentRow[];
  /** Refunds on this booking waiting for a lead: the lead's card names them with what was sent. */
  refundsWaiting: DocumentRow[];
  /** Building notices of other open cases about the same building and problem, waiting or sent. */
  otherNotices: DocumentRow[];
}

/** The booking as it is now: after a move, the new apartment, its owner, and where the guest was before. */
export async function loadStay(em: EntityManager, reservationId: string): Promise<StayRecord> {
  const r = await em.findOneOrFail(ReservationSchema, reservationId, { populate: ["unit", "unit.building", "unit.owner", "unit.manager"] });
  const u = r.unit;
  const moves = (await em.find(EventSchema, { type: "reservation.relocated" }, { orderBy: { at: "asc" } }))
    .map((e) => e.payload)
    .filter((e): e is Extract<C.DomainEvent, { type: "reservation.relocated" }> => e.type === "reservation.relocated" && e.reservationId === r.id);
  const last = moves.at(-1);
  const from = last ? await em.findOne(UnitSchema, last.fromUnitId, { populate: ["building"] }) : null;
  return {
    unit: u,
    building: u.building,
    owner: u.owner,
    manager: u.manager,
    reservation: r,
    tz: timeZoneOf(u.city),
    earlier: last && from ? { unit: from, building: from.building, until: new Date(last.at) } : null,
  };
}

export async function loadCase(em: EntityManager, caseId: string): Promise<CaseRecord | null> {
  const c = await em.findOne(CaseSchema, caseId, { populate: ["unit", "unit.building", "unit.owner", "unit.manager", "reservation", "conversation"] });
  if (!c) return null;
  const u = c.unit;
  const tickets = await em.find(TicketSchema, { case: c.id }, { orderBy: { createdAt: "asc" } });
  const events = (await em.find(EventSchema, { caseId: c.id }, { orderBy: { at: "asc" } })).map((e) => e.payload);
  const messages = c.conversation ? await em.find(MessageSchema, { conversation: c.conversation.id }, { orderBy: MESSAGE_ORDER }) : [];
  const teams = await loadTeams(em);
  const buildingUnits = (await em.find(UnitSchema, { building: u.building.id }, { fields: ["id"] })).map((x) => x.id);
  const stays = await em.find(ReservationSchema, { unit: { $in: buildingUnits }, lifecycleState: { $nin: OFF_STATES } }, { orderBy: { checkInAt: "asc" } });
  const moved = [...events].reverse().find((e): e is Extract<C.DomainEvent, { type: "reservation.relocated" }> => e.type === "reservation.relocated");
  const movedTo = moved ? await em.findOne(UnitSchema, moved.toUnitId, { populate: ["building"] }) : null;
  const owners = await em.find(OwnerSchema, {});
  const earlier = c.conversation
    ? await em.findOne(CaseSchema, { conversation: c.conversation.id, createdAt: { $lt: c.createdAt }, ...PROBLEM_CASES }, { orderBy: { createdAt: "desc" } })
    : null;
  const rec = {
    c,
    unit: u,
    building: u.building,
    owner: u.owner,
    manager: u.manager,
    reservation: c.reservation ?? null,
    tz: timeZoneOf(u.city),
    playbook: playbookFor(c.playbookId),
    tickets,
    events,
    messages,
    teams,
    stays,
    movedTo,
    movedAt: moved ? new Date(moved.at) : null,
    number: "",
    owners,
    since: earlier ? earlier.updatedAt : null,
    earlier: null,
    refundsSent: c.reservation ? await em.find(DocumentSchema, { reservation: c.reservation.id, kind: "compensation", status: "sent" }, { orderBy: { sentAt: "asc" } }) : [],
    refundsWaiting: c.reservation ? await em.find(DocumentSchema, { reservation: c.reservation.id, kind: "compensation", status: "waiting_lead" }) : [],
    otherNotices: (
      await em.find(
        DocumentSchema,
        { kind: "building_notice", status: { $in: ["needs_ok", "sent"] }, unit: { $in: buildingUnits }, case: { $ne: c.id } },
        { populate: ["case"], orderBy: { createdAt: "asc" } },
      )
    ).filter((d) => d.case && d.case.playbookId === c.playbookId && d.case.status !== "resolved" && d.case.status !== "closed"),
  };
  rec.number = mainTicket(rec)?.key ?? rec.reservation?.externalId ?? c.id;
  return rec;
}

const live = (t: Ticket) => t.status !== "cancelled";

/** The ticket the case is about: the one the guest waits for (`waitedForOf`), else the oldest piece of work. */
export function mainTicket(rec: Pick<CaseRecord, "tickets">): Ticket | null {
  const work = rec.tickets.filter((t) => live(t) && t.playbookStep !== HANDOVER_STEP);
  // The work, not the hand-over: a team's job on site before guest communication's.
  return waitedForOf(rec.tickets) ?? work.find((t) => t.team !== "guest_communication") ?? work[0] ?? rec.tickets.find(live) ?? null;
}

/** The repair: a team's work on the apartment (not guest comms answering the guest), the job the guest waits for first. */
export function repairTicket(rec: Pick<CaseRecord, "tickets">): Ticket | null {
  const waited = waitedForOf(rec.tickets);
  if (waited && waited.team !== "guest_communication") return waited;
  return rec.tickets.find((t) => live(t) && t.team !== "guest_communication") ?? null;
}

/** The latest ticket the owner was asked about. */
export function approvalTicket(rec: Pick<CaseRecord, "tickets">): Ticket | null {
  const asked = rec.tickets.filter((t) => approvalOf(t));
  return asked.sort((a, b) => Date.parse(approvalOf(a)!.requestedAt) - Date.parse(approvalOf(b)!.requestedAt)).at(-1) ?? null;
}

/** The team that owns the ticket in the apartment's city ("Property Management Berlin"), else its kind ("Property Management"). */
export const teamName = (rec: CaseRecord, t: Ticket) => teamFor(rec.teams, t.team, rec.unit.city, rec.manager.id, routedScope(t, rec.c))?.name ?? TEAM_LABEL[t.team];

export const placeOf = (rec: StayRecord, t?: Ticket | null): PlaceFacts => ({
  unitCode: rec.unit.idReference,
  address: rec.building.address,
  floor: rec.unit.floor ?? null,
  wholeBuilding: t?.scope.kind === "building",
});

/**
 * The problem as a paper for the owner, a supplier, an insurer or the record names it: the playbook's
 * title; for a guest's case no playbook covers, the job the guest waits for when a person added
 * and named it (a title a colleague gave a ticket is allowed on any paper, `workOf`), else the case's
 * own title (the short one the concierge wrote) with guests' names and contact details taken out;
 * else a neutral phrase with the place. Never a job the guest does not wait for (an internal one).
 * Papers for the guest use `problemNameForGuest`.
 */
export const problemName = (rec: CaseRecord) => {
  if (rec.playbook.id !== "other") return rec.playbook.title;
  // A team case is "other" too: it keeps the neutral phrase.
  if (!rec.reservation) return `A problem at ${rec.unit.idReference}`;
  const waited = waitedForOf(rec.tickets);
  if (waited && !waited.playbookStep) return waited.title;
  return caseTitle(rec) ?? `A problem at ${rec.unit.idReference}`;
};

/** The case's own title for a paper outside the team: its summary, names and contact details out; null when empty. */
export function caseTitle(rec: CaseRecord): string | null {
  const t = redact(rec.c.summary ?? "", guestNamesOf(rec)).trim();
  return t ? t : null;
}

/**
 * The problem as a paper for the guest names it (the refund, the apartment change): the playbook's
 * title, else the neutral phrase. Never a job's title: a job a colleague added and named is the
 * team's words, not something the guest was told.
 */
// Without a playbook's title the paper says it neutrally; the apartment's code is the paper's own line
// under it, never repeated in the name ("A problem at BER-KRZ-203 · BER-KRZ-203").
export const problemNameForGuest = (rec: CaseRecord) => (rec.playbook.id !== "other" ? rec.playbook.title : "A problem with the apartment");

/**
 * What a job is, as a paper for someone outside the team may say it: the playbook template's title,
 * or the title a person gave the ticket. Never its description, a comment or a note.
 */
export function workOf(rec: CaseRecord, t: Ticket): string {
  const template = rec.playbook.tickets.find((x) => x.id === t.playbookStep);
  if (template) return template.title.includes("{case") ? problemName(rec) : t.title;
  return t.title;
}

/**
 * The names the privacy check looks for: the case's guest, and the guests staying in the apartments
 * it concerns now, by the clock (after a move the next guests live there once their check-in
 * time has come, and their reservation still says "upcoming").
 */
export function guestNamesOf(rec: CaseRecord, now = new Date()): string[] {
  const units = new Set(rec.c.wholeBuilding ? rec.stays.map((s) => s.unit.id) : [rec.unit.id, ...rec.tickets.flatMap((t) => scopeUnitIds(t.scope))]);
  const there = rec.stays.filter((s) => units.has(s.unit.id) && staysNow(s, now)).map((s) => s.guest.fullName);
  return [...new Set([...(rec.reservation ? [rec.reservation.guest.fullName] : []), ...there])];
}

/** Who stays in the case's apartment at this time, by the clock: the case's guest, or whoever came after a move. */
export function stayingIn(rec: CaseRecord, at: Date): Reservation | null {
  return rec.stays.find((s) => s.unit.id === rec.unit.id && staysNow(s, at)) ?? (rec.reservation && rec.reservation.unit.id === rec.unit.id && staysNow(rec.reservation, at) ? rec.reservation : null);
}

/**
 * A cost estimate's note (or the approval reason made from it) as a paper may print it: free text a
 * colleague typed, so the case's guests' names become "the guest", as in the owner portal.
 */
export const estimateWords = (rec: CaseRecord, text: string) => maskNames(text, guestNamesOf(rec));

/** What the ticket says is wrong, without the playbook's "Why:" notes (team papers only). */
export const problemOf = (t: Ticket) => t.description.split("\n\nWhy:")[0]!.trim();

/** The appliance the case's playbook is about, as this apartment has it. */
export const applianceOf = (rec: CaseRecord): C.Appliance | null => {
  const kind = rec.playbook.selfServe?.appliance;
  return (kind && appliancesOfUnit(rec.unit).find((a) => a.kind === kind)) || null;
};

const APPLIANCE_NAME: Record<C.ApplianceKind, string> = {
  boiler: "boiler",
  heating: "heating",
  ac: "air conditioning",
  oven: "oven",
  washing_machine: "washing machine",
  dishwasher: "dishwasher",
  router: "router",
  smart_lock: "smart lock",
  water_main: "water stop valve",
  tv: "TV",
};
export const applianceName = (a: C.Appliance) => APPLIANCE_NAME[a.kind];

/** A person's name as a paper says it, or null for the system. */
export function nameOf(a: C.Actor | null | undefined): string | null {
  if (!a) return null;
  switch (a.type) {
    case "staff":
    case "owner":
      return a.name;
    case "agent":
      return "Fixie";
    case "guest":
      return "the guest";
    case "system":
      return null;
  }
}

/** When the case was resolved or closed, by whom. */
export function closing(rec: CaseRecord): Extract<C.DomainEvent, { type: "case.status_changed" }> | null {
  if (rec.c.status !== "resolved" && rec.c.status !== "closed") return null;
  return [...rec.events].reverse().find((e): e is Extract<C.DomainEvent, { type: "case.status_changed" }> => e.type === "case.status_changed" && (e.to === "resolved" || e.to === "closed")) ?? null;
}

/** Team work: a ticket that is not cancelled and not guest comms answering the guest. */
const teamWork = (t: Ticket) => t.status !== "cancelled" && t.team !== "guest_communication";

/** The team's work on the case got done (some team job is done). */
export const workDone = (rec: CaseRecord) => rec.tickets.some((t) => teamWork(t) && t.status === "done");

/**
 * The case is closed for the guest, but its work goes on: nothing the team does is done yet and
 * some of it is still open (the guest was moved, the repair stays for the next arrival). The
 * closing papers wait. No single job is picked: once any team job is done they are written, and
 * open follow-ups are listed as still to do.
 */
export const workGoesOn = (rec: CaseRecord) => !!closing(rec) && !workDone(rec) && rec.tickets.some((t) => teamWork(t) && isOpenWork(t));

/** Team ticket ids (cancelled ones too) and their done / cancelled events, oldest first. */
function teamEnds(rec: CaseRecord) {
  const team = new Set(rec.tickets.filter((t) => t.team !== "guest_communication").map((t) => t.id));
  return rec.events.filter(
    (e): e is Extract<C.DomainEvent, { type: "ticket.status_changed" }> => e.type === "ticket.status_changed" && team.has(e.ticketId) && (e.to === "done" || e.to === "cancelled"),
  );
}

/**
 * The case closed while its team work was open, and that work was cancelled afterwards: work was
 * given, it just never got done. Not a case without work (work cancelled before the close is).
 */
export function cancelledAfterClose(rec: CaseRecord): boolean {
  const close = closing(rec);
  if (!close) return false;
  const gone = new Set(rec.tickets.filter((t) => t.team !== "guest_communication" && t.status === "cancelled").map((t) => t.id));
  return teamEnds(rec).some((e) => e.to === "cancelled" && gone.has(e.ticketId) && Date.parse(e.at) > Date.parse(close.at));
}

/** Some team job was done at the close: its last status change at or before the closing was to done (a job done, then reopened, does not count). */
function doneAtClose(rec: CaseRecord, closedAt: number): boolean {
  const last = new Map<string, C.TicketStatus>();
  for (const e of rec.events) if (e.type === "ticket.status_changed" && Date.parse(e.at) <= closedAt) last.set(e.ticketId, e.to);
  return rec.tickets.some((t) => t.team !== "guest_communication" && last.get(t.id) === "done");
}

/**
 * When the case was over for its closing papers, from the events (the same answer whenever it is
 * written): null while it is not closed or its work goes on. The closing, when a team job was
 * done at the close (its last state then), or nothing of the team's was done or cancelled after it; else the first
 * team job done after the closing; else (nothing done) the last one cancelled after it.
 */
export function workOver(rec: CaseRecord): { at: string } | null {
  const close = closing(rec);
  if (!close || workGoesOn(rec)) return null;
  const closedAt = Date.parse(close.at);
  if (doneAtClose(rec, closedAt)) return { at: close.at };
  const ends = teamEnds(rec);
  const after = ends.filter((e) => Date.parse(e.at) > closedAt);
  if (!after.length) return { at: close.at };
  const done = after.find((e) => e.to === "done");
  return { at: done ? done.at : after.at(-1)!.at };
}

/** The concierge resolves a case when the guest says it works. */
export const guestConfirmed = (close: { actor: C.Actor } | null) => close?.actor.type === "agent" && close.actor.agentId === "concierge";

/** The first event on a ticket that matches. */
export function firstOn<T extends C.DomainEvent["type"]>(rec: CaseRecord, ticketId: string, type: T, when: (e: Extract<C.DomainEvent, { type: T }>) => boolean = () => true) {
  return rec.events.find((e): e is Extract<C.DomainEvent, { type: T }> => e.type === type && "ticketId" in e && e.ticketId === ticketId && when(e as Extract<C.DomainEvent, { type: T }>)) ?? null;
}

/** Bookings arriving in the ticket's apartments within two days of `now`. */
export function arrivalsFor(rec: CaseRecord, t: Ticket, now: Date): Reservation[] {
  const units = new Set(scopeUnitIds(t.scope));
  const until = now.getTime() + 48 * 3_600_000;
  return rec.stays.filter((s) => arrivesLater(s, now) && units.has(s.unit.id) && s.checkInAt.getTime() <= until && s.id !== rec.reservation?.id);
}

/** Bookings in house in the building right now: each gets a building notice in its chat. */
export function inHouseInBuilding(rec: CaseRecord, at: Date): Reservation[] {
  return rec.stays.filter((s) => staysNow(s, at));
}

/** The guest's photos sent in this case (not in an earlier case of the same conversation). */
export function photosOf(rec: CaseRecord): { attachmentId: string; caption: string }[] {
  const close = closing(rec);
  return rec.messages
    .filter((m) => m.role === "guest" && m.attachments?.length && (!rec.since || m.createdAt > rec.since) && (!close || m.createdAt.getTime() <= Date.parse(close.at)))
    .flatMap((m) => m.attachments!.map((a) => ({ attachmentId: a.id, caption: `Photo from the guest, ${clockTime(m.createdAt, rec.tz)}` })));
}

/** A team did (or was given) work on the case: not just guest comms answering the guest. */
export const hadWork = (rec: CaseRecord) => rec.tickets.some((t) => t.status !== "cancelled" && t.team !== "guest_communication");

/** When the repair was done, if it is done. */
export function fixedAt(rec: CaseRecord): string | null {
  const t = repairTicket(rec);
  if (!t || t.status !== "done") return null;
  return [...rec.events].reverse().find((e) => e.type === "ticket.status_changed" && e.ticketId === t.id && e.to === "done")?.at ?? t.updatedAt.toISOString();
}

/** Nobody is in the apartment until this booking arrives (null when someone is staying, or nobody is booked). */
export function emptyUntil(rec: CaseRecord, now: Date): string | null {
  const here = rec.stays.filter((s) => s.unit.id === rec.unit.id);
  if (here.some((s) => staysNow(s, now))) return null;
  return here.find((s) => arrivesLater(s, now))?.checkInAt.toISOString() ?? null;
}

const ROLE: Record<string, string> = { property_management: "A technician", cleaning: "A cleaner", guest_communication: "A colleague", guest_experience: "A colleague", central_ops: "A colleague", finops: "A colleague" };

/**
 * What happened, in a few lines, for papers that leave the team: the report, the work taken,
 * started, put on hold (why, only in words meant for outside the team: holdReason), done, and the
 * close, or that the guest was moved (never where to). Roles only ("a technician"), never a guest's
 * or a colleague's name or their free text, no owner decisions. A line the same as the one before
 * it is said once.
 */
export function moments(rec: CaseRecord): { at: string; text: string }[] {
  const main = repairTicket(rec) ?? mainTicket(rec);
  const who = main ? (ROLE[main.team] ?? "The team") : "The team";
  const out: { at: string; text: string }[] = [{ at: rec.c.createdAt.toISOString(), text: `Reported: ${lowerFirst(problemName(rec))}` }];
  const push = (m: { at: string; text: string }) => {
    if (out.at(-1)?.text !== m.text) out.push(m);
  };
  let taken = false;
  for (const [i, e] of rec.events.entries()) {
    if (main && "ticketId" in e && e.ticketId === main.id) {
      if (e.type === "ticket.assigned" && e.assignee && !taken) {
        push({ at: e.at, text: `${who} took the job` });
        taken = true;
      } else if (e.type === "ticket.status_changed") {
        if (e.to === "acknowledged" && !taken) {
          push({ at: e.at, text: `${who} took the job` });
          taken = true;
        } else if (e.to === "in_progress") push({ at: e.at, text: "Work started" });
        else if (e.to === "blocked") {
          const why = holdReason(rec.events, i);
          // The estimate's note is a colleague's free text: no guest's name in it.
          push({ at: e.at, text: why ? `The work was put on hold: ${lowerFirst(estimateWords(rec, why))}` : "The work was put on hold" });
        } else if (e.to === "done") push({ at: e.at, text: "Fixed" });
        else if (e.to === "todo" && (e.from === "done" || e.from === "cancelled")) push({ at: e.at, text: "The problem came back and the job was opened again" });
      }
    } else if (e.type === "case.status_changed" && (e.to === "resolved" || e.to === "closed") && e.from !== "resolved" && e.from !== "closed") {
      // A move closes the case for the guest: say what happened, not "closed", and not where to; the
      // same rule as the guest's stage (endedByMove). Closing a resolved case is no news.
      const text = guestConfirmed(e) ? "The guest confirmed it works" : endedByMove(rec.events, i) ? "The guest was moved to another apartment" : "The case was closed";
      push({ at: e.at, text });
    }
  }
  return out;
}

/**
 * Why the work was put on hold, in words already meant for outside the team: the note of the cost
 * estimate that came with the block (what the cost approval shows the owner), else, when it waits
 * for the owner's OK, a fixed line (without the owner's name or limit). Never the block's free-text
 * reason: that is an internal comment. Without a trailing full stop.
 */
function holdReason(events: C.DomainEvent[], i: number): string | null {
  const blocked = events[i]!;
  if (blocked.type !== "ticket.status_changed") return null;
  // Only what belongs to this block: between the ticket's status changes before and after it, and close in time.
  const own = (e: C.DomainEvent) => "ticketId" in e && e.ticketId === blocked.ticketId;
  const prev = events.slice(0, i).findLastIndex((e) => own(e) && e.type === "ticket.status_changed");
  const next = events.findIndex((e, j) => j > i && own(e) && e.type === "ticket.status_changed");
  const window = events.slice(prev + 1, next === -1 ? undefined : next);
  const near = (e: C.DomainEvent) => own(e) && Math.abs(Date.parse(e.at) - Date.parse(blocked.at)) <= 2_000;
  const estimate = window.find((e): e is Extract<C.DomainEvent, { type: "ticket.cost_estimated" }> => e.type === "ticket.cost_estimated" && near(e) && JSON.stringify(e.actor) === JSON.stringify(blocked.actor));
  if (estimate?.note?.trim()) return estimate.note.trim().replace(/[.!\s]+$/, "") || null;
  if (window.some((e) => (e.type === "decision.requested" || (e.type === "ticket.comment" && e.actor.type === "system" && /^Waiting for .+'s OK/.test(e.text))) && near(e))) {
    return "waiting for the owner to approve the cost";
  }
  return null;
}

export const isOpen = (t: Ticket) => OPEN_TICKET_STATUSES.includes(t.status);
