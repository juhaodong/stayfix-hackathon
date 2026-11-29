import { OFF_STATES } from "../domain/stays.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, NotFoundException } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES, holdText, jobPhase } from "@stayfix/contracts";
import { timeZoneOf } from "../domain/time.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { toEventDto, toTeamDto, toTicketDto } from "../domain/mappers.js";
import { loadTeams } from "../domain/people.js";
import { routedScope, teamFor } from "../domain/routing.js";
import { assignedTo, onDutyOf, staffName, stillOnTheWay } from "../domain/staff-location.service.js";
import { byIdOrKey, scopeUnitIds } from "../domain/tickets.service.js";
import { accessStepsOf, addressOf, PLACE_POPULATE, resolvedOf } from "../domain/places.js";
import { SECRET_LABEL } from "./apartment-view/sentences.js";
import { BuildingSchema, CaseSchema, EventSchema, ReservationSchema, StaffLocationSchema, TicketSchema, UnitSchema, type Building, type StaffLocation, type Team, type Ticket } from "../entities/index.js";
import { loadFactsOf, loadViewer, workFactsOf, type CaseFacts, type TicketFacts, type Viewer } from "./facts.js";

const DAY = 86_400_000;

export function phaseOfTicket(t: Ticket, timeZone: string, now: Date, ownerPending = false, onTheWay = false): C.JobPhaseView {
  return jobPhase(
    {
      status: t.status,
      assignee: t.assignee?.name ?? null,
      department: t.department,
      eta: t.eta?.toISOString() ?? null,
      scheduledDate: t.scheduledDate ?? null,
      scheduledTime: t.scheduledTime ?? null,
      hold: t.hold ?? null,
      ownerPending,
      // A new "On my way" after a visit ended is the way back.
      visitEndedAt: onTheWay ? null : (t.visitEndedAt?.toISOString() ?? null),
      onTheWay,
    },
    now,
    timeZone,
  );
}
/** A position older than this is not shown at all (a phone that stopped sending). */
export const TECHNICIAN_HIDDEN_AFTER_MS = 2 * 3_600_000;
/** Closer than this to a building: they are at it. */
const AT_BUILDING_M = 150;
const WORKING: C.TicketStatus[] = ["in_progress", "acknowledged"];

/** Which jobs `list` returns: "open" (default) hides done and cancelled older than a day. Not a route's query: the agents' find_tickets. */
export type JobFilter = { scope?: "open" | "all"; team?: string; city?: string; manager?: string };

/** Metres between two points (haversine). */
export function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

/** Whose jobs the scope shows: "mine" is the viewer's own and what their team may take; "team" their team's. */
export function inJobScope(j: Pick<C.JobCard, "mine" | "takeable" | "team">, scope: C.BoardScope, v: Pick<Viewer, "team" | "teamIds">): boolean {
  if (scope === "all") return true;
  if (scope === "mine") return j.mine || j.takeable;
  if (v.team) return j.team.kind === v.team;
  return !v.teamIds?.length || (!!j.team.id && v.teamIds.includes(j.team.id));
}

/**
 * Who may see a technician on the map: someone on one of their teams or leading one, of the same
 * manager when the board is cut to one. Guests and owners never ask this read.
 */
export function seesTechnician(staffId: string, viewer: Pick<Viewer, "staffId">, teams: Pick<Team, "people" | "leadId" | "manager">[], manager?: string): boolean {
  if (!viewer.staffId || viewer.staffId === staffId) return viewer.staffId === staffId;
  return teams.some(
    (t) =>
      t.people.some((p) => p.id === staffId) &&
      (!manager || t.manager.id === manager) &&
      (t.leadId === viewer.staffId || t.people.some((p) => p.id === viewer.staffId)),
  );
}

/**
 * A job without a case as `workFactsOf(null, …)` reads it: the fields its late, hold, owner and
 * untaken rules look at. Only those: a case's job has its full `TicketFacts` from `loadFactsOf`.
 */
function ticketAlone(t: Ticket, dto: C.Ticket): TicketFacts {
  const facts: Pick<TicketFacts, "status" | "slaBreachedAt" | "dueAt" | "blockedAt" | "createdAt" | "ownerApproval" | "assignee" | "blockReason" | "ownerName"> = {
    status: t.status,
    slaBreachedAt: t.slaBreachedAt ?? null,
    dueAt: t.dueAt ?? null,
    blockedAt: t.status === "blocked" ? t.updatedAt : null,
    createdAt: t.createdAt,
    ownerApproval: dto.ownerApproval,
    assignee: dto.assignee,
    blockReason: null,
    ownerName: null,
  };
  return facts as TicketFacts;
}

type Built = { view: C.JobView; ticket: Ticket; known?: { f: CaseFacts; t: TicketFacts } };

/**
 * One job as everything but a card reads it (`JobView`, `JobDetail`), and the Board's
 * `GET /jobs` (`JobsView`: the cards, the buildings for the map, the technicians the viewer may see).
 * The jobs' lines in the room, the agents' ticket tools, the copilot, an
 * apartment's open work and room facts read these. Every job's facts come from `read/facts.ts`
 * (`workFactsOf`), the same as the case's row and its card. Queries only.
 */
@Injectable()
export class JobViewService {
  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
  ) {}

  /** The jobs the agents' find_tickets looks through (`JobFilter`). */
  async list(filter: JobFilter = {}): Promise<C.JobView[]> {
    const em = this.em.fork();
    const since = new Date(Date.now() - DAY);
    const rows = await em.find(
      TicketSchema,
      (filter.scope ?? "open") === "open" ? { $or: [{ status: { $in: [...OPEN_TICKET_STATUSES] } }, { updatedAt: { $gte: since } }] } : {},
      { orderBy: { createdAt: "desc" } },
    );
    const views = await this.views(em, filter.team ? rows.filter((t) => t.team === filter.team) : rows);
    return views.filter((v) => (!filter.city || v.place.city === filter.city) && (!filter.manager || v.manager?.id === filter.manager));
  }

  /** `GET /jobs/:key` (id or SF-123). */
  async detail(idOrKey: string): Promise<C.JobDetail> {
    const em = this.em.fork();
    const t = await em.findOne(TicketSchema, idOrKey.startsWith("SF-") ? { key: idOrKey } : { id: idOrKey });
    if (!t) throw new NotFoundException(`No job ${idOrKey}`);
    const [view] = await this.views(em, [t]);
    const timeline = (await em.find(EventSchema, { ticketId: t.id }, { orderBy: { at: "asc" } })).map(toEventDto);
    const conversation = view!.case ? await this.conversations.messages(view!.case.conversationId, { includeInternal: true }) : [];
    const units = new Set(scopeUnitIds(t.scope));
    const others = (await em.find(TicketSchema, { id: { $ne: t.id }, status: { $in: [...OPEN_TICKET_STATUSES] } })).filter((o) => scopeUnitIds(o.scope).some((u) => units.has(u)));
    const related = (await this.views(em, others)).filter((o) => o.manager?.id === view!.manager?.id);
    const a = view!.ownerApproval;
    const ownerNote = a && a.status !== "pending" && a.note && a.decidedAt ? { approved: a.status === "approved", note: a.note, at: a.decidedAt } : null;
    return { ...view!, timeline, conversation, related, ownerNote };
  }

  /** `GET /jobs/:key/place`: the job's first apartment, where it is and how to get in; never its owner, guests or codes. */
  async place(idOrKey: string): Promise<C.JobPlace> {
    const em = this.em.fork();
    const t = await em.findOne(TicketSchema, byIdOrKey(idOrKey));
    const unitId = t ? scopeUnitIds(t.scope)[0] : undefined;
    const u = unitId ? await em.findOne(UnitSchema, { id: unitId }, { populate: PLACE_POPULATE }) : null;
    if (!t || !u) throw new NotFoundException(`No apartment for job ${idOrKey}`);
    const r = resolvedOf(u);
    const b = u.building as Building;
    return {
      unitId: u.id,
      unitCode: u.idReference,
      name: u.profile.name,
      address: addressOf(u),
      entrance: b.entrance ?? null,
      whereInBuilding: r.profile.locationInBuilding ?? null,
      point: b.lat != null && b.lng != null ? { lat: b.lat, lng: b.lng } : null,
      steps: accessStepsOf(r).map((s) => ({ title: s.title, text: s.text, code: s.code ? { which: s.code, label: SECRET_LABEL[s.code] } : null })),
    };
  }

  /** `GET /jobs/:key/timeline`: the job's events in order. */
  async timeline(idOrKey: string): Promise<C.DomainEvent[]> {
    const em = this.em.fork();
    const t = await em.findOne(TicketSchema, idOrKey.startsWith("SF-") ? { key: idOrKey } : { id: idOrKey }, { fields: ["id"] });
    if (!t) throw new NotFoundException(`No job ${idOrKey}`);
    return (await em.find(EventSchema, { ticketId: t.id }, { orderBy: { at: "asc" } })).map(toEventDto);
  }

  /** `GET /cases/:id/jobs`: every job of the case, in the order they were opened. */
  async ofCase(caseId: string): Promise<C.CaseJobs> {
    const em = this.em.fork();
    if (!(await em.count(CaseSchema, { id: caseId }))) throw new NotFoundException(`No case ${caseId}`);
    return { items: await this.views(em, await em.find(TicketSchema, { case: caseId }, { orderBy: { createdAt: "asc" } })) };
  }

  /** A team case's room (no guest): its case, where it is and its jobs, for Fixie's context. Null for a guest's room. */
  async teamRoom(conversationId: string): Promise<{ caseId: string; summary: string; status: C.CaseStatus; place: string; tickets: C.JobView[] } | null> {
    const em = this.em.fork();
    const c = await em.findOne(CaseSchema, { conversation: conversationId, origin: "team" }, { populate: ["unit", "unit.building"], orderBy: { createdAt: "desc" } });
    if (!c) return null;
    const tickets = await em.find(TicketSchema, { case: c.id }, { orderBy: { createdAt: "asc" } });
    return { caseId: c.id, summary: c.summary, status: c.status, place: c.wholeBuilding ? c.unit.building.name : c.unit.idReference, tickets: await this.views(em, tickets) };
  }

  /** Views of these jobs (the jobs' room lines read the same model as everything else). */
  async viewsOf(ids: string[]): Promise<C.JobView[]> {
    const em = this.em.fork();
    return this.views(em, await em.find(TicketSchema, { id: { $in: ids } }));
  }

  /**
   * The Board (`GET /jobs`): every open job and those done in the last day, each as its card,
   * the buildings for the map and the technicians the viewer may see.
   */
  async board(query: C.JobsQuery, viewer: Viewer, now = new Date()): Promise<C.JobsView> {
    const em = this.em.fork();
    const since = new Date(now.getTime() - DAY);
    const rows = await em.find(TicketSchema, { $or: [{ status: { $in: [...OPEN_TICKET_STATUSES] } }, { status: "done", updatedAt: { $gte: since } }] }, { orderBy: { createdAt: "asc" } });
    const [built, teams, units, buildings, locations] = await Promise.all([
      this.build(em, rows, now),
      loadTeams(em),
      em.find(UnitSchema, {}, { fields: ["id", "idReference", "building", "manager"] }),
      em.find(BuildingSchema, {}),
      em.find(StaffLocationSchema, { person: { shareLocation: true }, at: { $gte: new Date(now.getTime() - TECHNICIAN_HIDDEN_AFTER_MS) } }, { populate: ["person"] }),
    ]);
    const v = await loadViewer(em, viewer, query, teams);
    const marks = await em.find(StaffLocationSchema, { onTheWayTo: { $in: rows.map((r) => r.id) } }, { fields: ["person", "onTheWayTo", "onTheWayUntil"] });
    const onTheWay = (t: Ticket) => marks.some((m) => m.onTheWayTo === t.id && stillOnTheWay(t, m.person.id, m, now));

    const byId = new Map(rows.map((r) => [r.id, r]));
    const caseIds = [...new Set(built.flatMap((b) => (b.known ? [b.known.f.id] : [])))];
    const caseJobs = new Map<string, { done: number; total: number }>();
    for (const t of caseIds.length ? await em.find(TicketSchema, { case: { $in: caseIds }, status: { $ne: "cancelled" } }, { fields: ["case", "status"] }) : []) {
      const id = t.case?.id;
      if (!id) continue;
      const n = caseJobs.get(id) ?? { done: 0, total: 0 };
      caseJobs.set(id, { done: n.done + (t.status === "done" ? 1 : 0), total: n.total + 1 });
    }
    const childrenOf = new Map<string, Ticket[]>();
    for (const r of rows) if (r.parentId) childrenOf.set(r.parentId, [...(childrenOf.get(r.parentId) ?? []), r]);
    const open = (r: Ticket) => OPEN_TICKET_STATUSES.includes(r.status);
    const jobs: C.JobCard[] = [];
    // Every job of the viewer's manager, whatever the scope: a technician's job on the map comes only from these.
    const managed = new Map<string, C.JobCard>();
    for (const { view: jv, ticket: t, known } of built) {
      if (query.manager && jv.manager?.id !== query.manager) continue;
      const team = jv.owner ? { id: jv.owner.id, name: jv.owner.name, kind: jv.owner.kind } : { id: null, name: known?.t.teamName ?? t.team, kind: t.team };
      const job: C.JobCard = {
        id: t.id,
        key: t.key,
        title: t.title,
        department: t.department,
        scheduledDate: t.scheduledDate ?? null,
        scheduledTime: t.scheduledTime ?? null,
        status: t.status,
        priority: t.priority,
        dueAt: t.dueAt?.toISOString() ?? null,
        late: jv.facts.late,
        team,
        assignee: t.assignee?.name ?? null,
        person: jv.person,
        mine: assignedTo(t, viewer.staffId),
        takeable: t.status === "todo" && !t.assignee && !!team.id && !!v.teamIds?.includes(team.id),
        place: { label: jv.place.label, buildingId: jv.place.buildingId, buildingName: jv.place.buildingName, city: jv.place.city },
        case: known ? { id: known.f.id, key: known.f.key, conversationId: known.f.conversation.id, title: known.f.title, jobs: caseJobs.get(known.f.id) } : null,
        guestWaitingSince: t.status !== "done" ? jv.facts.guestWaitingSince : null,
        holdReason: t.status === "blocked" ? (jv.facts.onHold?.reason ?? (t.hold ? holdText(t.hold) : null)) : null,
        hold: t.status === "blocked" ? (t.hold ?? null) : null,
        phase: phaseOfTicket(t, timeZoneOf(jv.place.city), now, !!jv.facts.waitsForOwner, onTheWay(t)),
        parent: t.parentId && byId.get(t.parentId) ? { id: t.parentId, key: byId.get(t.parentId)!.key, title: byId.get(t.parentId)!.title } : null,
        subJobs: (childrenOf.get(t.id) ?? []).map((c) => ({ id: c.id, key: c.key, title: c.title, status: c.status, person: c.assignee?.name ?? null, blocksParent: c.blocksParent })),
        blockedBy: ((c) => (c ? { id: c.id, key: c.key } : null))((childrenOf.get(t.id) ?? []).find((c) => c.blocksParent && open(c))),
        blocks: t.parentId && t.blocksParent && open(t) && byId.get(t.parentId) ? { id: t.parentId, key: byId.get(t.parentId)!.key } : null,
        doneAt: t.status === "done" ? (known?.t.doneAt ?? t.updatedAt).toISOString() : null,
        manager: jv.manager ? { id: jv.manager.id, name: jv.manager.name } : null,
        // The facts are the case's: a done job no longer keeps the guest waiting, whatever its case still waits for.
        facts: t.status === "done" ? { ...jv.facts, guestWaitingSince: null } : jv.facts,
      };
      managed.set(job.id, job);
      if ((!query.city || job.place.city === query.city) && (!query.department || t.department === query.department) && inJobScope(job, query.scope, v)) jobs.push(job);
    }

    const managerBuildings = query.manager ? new Set(units.filter((u) => u.manager.id === query.manager).map((u) => u.building.id)) : null;
    const mapBuildings: C.MapBuilding[] = buildings
      .filter((b): b is Building & { lat: number; lng: number } => b.lat != null && b.lng != null && (!managerBuildings || managerBuildings.has(b.id)))
      .map((b) => ({ id: b.id, name: b.name, city: b.city, address: b.address, lat: b.lat, lng: b.lng }));

    const inView = new Set(jobs.map((j) => j.id));
    for (const j of jobs) {
      if (j.parent && !inView.has(j.parent.id)) j.parent = null;
      if (j.blocks && !inView.has(j.blocks.id)) j.blocks = null;
      if (j.blockedBy && !inView.has(j.blockedBy.id)) j.blockedBy = null;
      j.subJobs = j.subJobs?.filter((s) => inView.has(s.id));
    }
    return {
      now: now.toISOString(),
      jobs: jobs.filter((j) => j.status !== "done"),
      doneToday: jobs.filter((j) => j.status === "done").sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? "")),
      buildings: mapBuildings,
      technicians: this.technicians(locations, teams, rows, managed, mapBuildings, v, now, query.manager),
    };
  }

  /**
   * The technicians the viewer may see: their own teams' people, and whoever is accepted on or working
   * a job the viewer's manager runs (`managed`), an external partner too. A person in two managers'
   * teams shows a partner's viewer no job of the other manager (`job: null`).
   */
  private technicians(locations: StaffLocation[], teams: Team[], tickets: Ticket[], managed: Map<string, C.JobCard>, buildings: C.MapBuilding[], viewer: Viewer, now: Date, manager?: string): C.TechnicianOnMap[] {
    const working = tickets.filter((t) => WORKING.includes(t.status));
    const out: C.TechnicianOnMap[] = [];
    for (const l of locations) {
      if (l.lat == null || l.lng == null || !l.at) continue;
      const staffId = l.person.id;
      const theirs = working.filter((t) => assignedTo(t, staffId) && managed.has(t.id)).sort((a, b) => WORKING.indexOf(a.status) - WORKING.indexOf(b.status));
      // Their own team and its leads see them; anyone who sees the job sees whoever works it (an external partner too).
      if ((!seesTechnician(staffId, viewer, teams, manager) && !theirs.length) || !onDutyOf(teams, working, staffId, l.person, now)) continue;
      const name = staffName(teams, staffId) ?? l.person.name;
      if (!name) continue;
      const team = teams.find((t) => t.people.some((p) => p.id === staffId) && (!manager || t.manager.id === manager));
      const t = theirs[0];
      const shown = t ? managed.get(t.id) : undefined;
      const here = { lat: l.lat, lng: l.lng };
      const near = buildings.map((b) => ({ b, d: metres(here, b) })).sort((a, b) => a.d - b.d)[0];
      out.push({
        staffId,
        name,
        teamName: team?.name ?? "",
        lat: l.lat,
        lng: l.lng,
        at: l.at.toISOString(),
        job: t ? { key: t.key, title: t.title, status: t.status, buildingId: shown?.place.buildingId ?? null, eta: t.eta?.toISOString() ?? null } : null,
        atBuildingId: near && near.d <= AT_BUILDING_M ? near.b.id : null,
      });
    }
    return out;
  }

  private async views(em: EntityManager, tickets: Ticket[], now = new Date()): Promise<C.JobView[]> {
    return (await this.build(em, tickets, now)).map((b) => b.view);
  }

  /** Join jobs with units, buildings, cases, reservations, teams and their cases' facts in a few queries. */
  private async build(em: EntityManager, tickets: Ticket[], now: Date): Promise<Built[]> {
    if (tickets.length === 0) return [];
    const unitIds = [...new Set(tickets.flatMap((t) => scopeUnitIds(t.scope)))];
    const caseIds = [...new Set(tickets.flatMap((t) => (t.case ? [t.case.id] : [])))];
    const [units, cases, teams, facts] = await Promise.all([
      em.find(UnitSchema, { id: { $in: unitIds } }, { populate: ["manager", "building"] }),
      em.find(CaseSchema, { id: { $in: caseIds } }),
      loadTeams(em),
      // What every card says the same way (late, the guest waiting, why on hold, the owner's OK) needs no papers.
      loadFactsOf(em, caseIds, now),
    ]);
    const buildingIds = [...new Set([...tickets.flatMap((t) => (t.scope.kind === "building" ? [t.scope.buildingId] : [])), ...units.map((u) => u.building.id)])];
    const buildings = await em.find(BuildingSchema, { id: { $in: buildingIds } });
    const reservations = await em.find(ReservationSchema, { id: { $in: cases.flatMap((c) => (c.reservation ? [c.reservation.id] : [])) } });
    const arrivals = await em.find(ReservationSchema, { unit: { $in: cases.map((c) => c.unit.id) }, lifecycleState: { $nin: OFF_STATES }, checkInAt: { $gt: now } }, { orderBy: { checkInAt: "asc" } });
    const nextArrival = (unitId: string) => arrivals.find((r) => r.unit.id === unitId)?.checkInAt.toISOString() ?? null;
    const unit = new Map(units.map((u) => [u.id, u]));
    const building = new Map(buildings.map((b) => [b.id, b]));
    const kase = new Map(cases.map((c) => [c.id, c]));
    const reservation = new Map(reservations.map((r) => [r.id, r]));
    const factOf = new Map<string, { f: CaseFacts; t: TicketFacts }>(facts.flatMap((f) => f.tickets.map((t) => [t.id, { f, t }] as const)));

    return tickets.map((t) => {
      const ids = scopeUnitIds(t.scope);
      const us = ids.map((id) => unit.get(id)).filter((u) => !!u);
      const city = us[0]?.city ?? "";
      const buildingId = t.scope.kind === "building" ? t.scope.buildingId : (us[0]?.building.id ?? null);
      const b = buildingId ? building.get(buildingId) : undefined;
      const label = t.scope.kind === "building" ? `${b?.name ?? "Building"} (${us.length} apts)` : (us[0]?.idReference ?? "?");
      // A team case's job stays "not from a guest".
      const c = t.case ? kase.get(t.case.id) : undefined;
      const guestCase = c && c.origin !== "team" ? c : undefined;
      const r = c?.reservation ? reservation.get(c.reservation.id) : undefined;
      const manager = us[0]?.manager ?? null;
      const owner = teamFor(teams, t.team, city, manager?.id ?? null, routedScope(t, c));
      const known = factOf.get(t.id);
      const dto = toTicketDto(t);
      const view: C.JobView = {
        ...dto,
        place: { label, city: city || b?.city || "", unitCodes: us.map((u) => u.idReference), buildingId, buildingName: b?.name ?? null },
        case: guestCase
          ? { id: guestCase.id, key: guestCase.key, playbookId: guestCase.playbookId ?? null, summary: guestCase.summary, severity: guestCase.severity, status: guestCase.status, conversationId: guestCase.conversation.id, guestStatus: guestCase.guestStatus ?? null, nextArrivalAt: nextArrival(guestCase.unit.id) }
          : null,
        guest: r ? { name: r.guest.fullName, reservationCode: r.externalId, language: r.guest.preferredLanguage } : null,
        owner: owner ? toTeamDto(owner) : null,
        manager: manager ? { id: manager.id, name: manager.name, kind: manager.kind } : null,
        person: t.assignee ? { id: t.assignee.id, name: t.assignee.name, ...(t.assignee.avatarUrl ? { avatarUrl: t.assignee.avatarUrl } : {}) } : null,
        facts: known ? workFactsOf(known.f, known.t, now) : workFactsOf(null, ticketAlone(t, dto), now),
      };
      return { view, ticket: t, known };
    });
  }
}
