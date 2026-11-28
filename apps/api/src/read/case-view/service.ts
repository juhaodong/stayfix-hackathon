/** The case views' service: loads the facts and calls the pure functions; the queries that are not facts (candidates, waiting guests). */
import { unitTimeZone, guestUnitOf, appliancesOfUnit, resolvedOf } from "../../domain/places.js";
import { stayOf, NO_NIGHTS } from "../../domain/stays.js";
import { roomOf } from "../../domain/room.js";
import { ConversationMemberSchema, OwnerSchema } from "../../entities/index.js";
import { ANSWERED_BY_REPLY_SQL, answersGuest, GUEST_OR_ANSWER_SQL } from "../../domain/answers.js";
import { MESSAGE_ORDER } from "../../domain/message-order.js";
import { ApartmentFilesReadService } from "../apartment-files.service.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { VisitsService } from "../../domain/visits/visits.service.js";
import type * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { HANDOVER_STEP } from "../../domain/case-workflow.service.js";
import { scopeUnitIds, waitedForOf } from "../../domain/tickets.service.js";
import { timeZoneOf } from "../../domain/time.js";
import {
CaseSchema,
ConversationSchema,
DecisionSchema,EventSchema,MessageSchema,ReservationChargeSchema,ReservationSchema,TicketSchema,
UnitSchema,

type Case,type Team
} from "../../entities/index.js";
import { jobTeamOf, teamFor } from "../../domain/routing.js";
import { servesManager } from "../../domain/routing.js";
import * as S from "./sentences.js";
import { scheduleOf } from "./schedule.js";
import { activityOf, groupEventsOf, groupJobsOf, groupMembersOf } from "./group.js";
import { loadTeams } from "../../domain/people.js";

/**
 * The console's read models: the board of cases and
 * one case's panel. Queries only. Everything derived (stage, why a case needs the viewer, every
 * sentence) is computed here from facts, by the pure functions below and `case-view/sentences.ts`.
 */

import type { CaseDocuments, TicketFacts, CaseFacts, Viewer } from "../facts/types.js";
import { loadFacts, loadFactsOf, loadViewer } from "../facts/load.js";
import { CLOSED, OPEN, UNANSWERED_MS, openWorkOf, untakenAllOf } from "../facts/work.js";
import { guestAffected, guestIsWaiting, answererOf, guestQuote, guestWords, pulledInOf } from "../facts/guest.js";
import { NeedsYou, byUrgency, inScope, isTeamCase } from "./needs.js";
import { cardOf, STAY_ENDED_DAYS, WaitingGuest, RecentChat, chatIsTeams, chattingOf, chatCard, askedOf, chatNextMove } from "./card.js";
import { jobActions, mainAndWaited, stepsOf, stepsTicketOf, fixCalloutsOf, fixTopOf } from "./work.js";
import { caseMessagesOf, caseViewOf, caseWorkOf, teamNotesOf } from "./view.js";
import { caseStayOf } from "./stay.js";
import { addableRole, caseApartmentOf } from "./apartment.js";
import { toMessageDto } from "../../domain/mappers.js";

export const CASE_DOCUMENTS = "CASE_DOCUMENTS";

export const noDocuments: CaseDocuments = { forCases: async () => [], waitingCaseIds: async () => [] };

export const DAY = 86_400_000;

/**
 * How far a case has moved (`CaseView.basedOn`): its own events and its conversation's (a guest's
 * message, someone joining, a take-over), counted. Append-only, so it only grows.
 */
export const caseVersion = (em: EntityManager, caseId: string, conversationId: string) => em.count(EventSchema, { $or: [{ caseId }, { conversationId }] });

/** The commands that act on what the person read (`BasedOn`): 409 when the case moved since. */
export const CHANGED_SINCE_READ = "This case changed since you read it. Read it again.";

@Injectable()
export class CaseViewService {
  constructor(
    private readonly em: EntityManager,
    @Inject(CASE_DOCUMENTS) private readonly documents: CaseDocuments,
    @Optional() private readonly visits?: VisitsService,
  ) {}

  private async withVisits(jobs: NonNullable<C.CaseGroup["jobs"]>): Promise<NonNullable<C.CaseGroup["jobs"]>> {
    const visits = this.visits ? await this.visits.jobVisits(jobs.map((j) => j.ticketId)) : new Map<string, C.JobVisit>();
    return jobs.map((j) => (visits.has(j.ticketId) ? { ...j, visit: visits.get(j.ticketId)! } : j));
  }

  /** The board's groups, read by `list()` (`GET /cases?scope=`). */
  async board(query: C.BoardQuery, viewer: Viewer, now = new Date()): Promise<C.BoardView> {
    const em = this.em.fork();
    const waiting = await this.documents.waitingCaseIds();
    // Guests who wait for an answer, however long ago they wrote, and which case (if any) hears it.
    const waitingGuests = await this.waitingGuests(now, em);
    const heard = waitingGuests.flatMap((c) => (c.latestCaseId ? [c.latestCaseId] : []));
    // A case with an open job stays on the board however long ago it was resolved or closed (a
    // refund's pay job is due days later; its "due soon" and "late" are only read for cases shown here).
    const working = [...new Set((await em.find(TicketSchema, { status: { $in: [...OPEN_TICKET_STATUSES] }, case: { $ne: null } }, { fields: ["case"] })).map((t) => t.case!.id))];
    const rows = await em.find(
      CaseSchema,
      {
        $or: [
          { status: { $nin: CLOSED } },
          { updatedAt: { $gte: new Date(now.getTime() - 2 * DAY) } },
          ...(waiting.length ? [{ id: { $in: waiting } }] : []),
          ...(working.length ? [{ id: { $in: working } }] : []),
          ...(heard.length ? [{ id: { $in: heard } }] : []),
        ],
      },
      { orderBy: { createdAt: "asc" } },
    );
    // One team's board (a row on Teams): its cases whatever the scope; the viewer stays who they are.
    // A team the viewer's manager does not work with is no team for them (an empty board, no name).
    const teams = await loadTeams(em);
    const units = query.teamId && query.manager ? await em.find(UnitSchema, {}) : [];
    const team = query.teamId ? teams.find((t) => t.id === query.teamId && (!query.manager || servesManager(t, teams, units, query.manager))) : undefined;
    // The viewer is the same person with or without teamId (their own team included): teamId only
    // chooses which cases are listed. The teams they lead decide what reaches them for waiting too long.
    const v = await this.viewerOf(em, viewer, query, teams);
    const all = (await this.facts(em, rows, now)).filter((f) => !query.manager || f.managerId === query.manager);
    const cards = new Map(all.map((f) => [f.id, cardOf(f, v, now)]));
    const facts = all.filter(
      (f) =>
        (query.teamId ? !!team && isTeamCase(f, team, teams, now) : inScope(f, query.scope, v, now) || (query.scope === "mine" && cards.get(f.id)!.next?.group === "you")),
    );

    const needsYou: { card: C.CaseCard; need: NeedsYou; affected: boolean; id: string }[] = [];
    const others: { card: C.CaseCard; need: NeedsYou; affected: boolean; id: string }[] = [];
    const onTrack: C.CaseCard[] = [];
    const closedToday: C.CaseCard[] = [];
    // Jobs nobody has taken in the cases listed under the cards (with teamId: that team's).
    let untaken = 0;
    // A guest whose case has a person pulled in is not "only chatting" (a refund asked after a move).
    const pulledIn = new Set<string>();
    for (const f of facts) {
      const { card, need, next } = cards.get(f.id)!;
      if (need?.handoverKind) pulledIn.add(f.conversation.id);
      // Needs the viewer (a waiting paper too, closed or not); waits for a named other person; else
      // closed with no open work: closed today; else not waiting for the viewer.
      if (need && next?.group === "you") needsYou.push({ card, need, affected: guestAffected(f, need, now), id: f.id });
      else if (need && next?.group === "other") others.push({ card, need, affected: guestAffected(f, need, now), id: f.id });
      else if (f.closedAt && !openWorkOf(f).length && !need) {
        if (S.dayOffset(f.closedAt, now, f.timeZone) === 0) closedToday.push(card);
      } else {
        onTrack.push(card);
        untaken += openWorkOf(f).filter((t) => t.status === "todo" && !t.assignee && (!team || t.teamId === team.id)).length;
      }
    }
    // A guest who waits in a conversation with no case: a card of its own, the viewer's when
    // they answer or were asked, or guest communication's while nobody is.
    for (const c of waitingGuests) {
      if (c.latestCaseId || (query.manager && c.managerId !== query.manager)) continue;
      if (query.teamId ? !team || !chatIsTeams(c, team, teams) : query.scope === "team" && v.team && v.team !== "guest_communication") continue;
      // A guest waiting, like one on a case: rank 2, longest first.
      const need: NeedsYou = { reason: "guest_waiting", since: c.since, askedForPerson: false, rank: 2 };
      const next = chatNextMove(c, need, v, now, teamFor(teams, "guest_communication", c.city, c.managerId)?.id ?? null);
      const card = chatCard(c, need, now, next);
      if (next.group === "you") needsYou.push({ card, need, affected: true, id: c.conversationId });
      else if (next.group === "other") others.push({ card, need, affected: true, id: c.conversationId });
    }
    const recent = (a: C.CaseCard, b: C.CaseCard) => b.updatedAt.localeCompare(a.updatedAt);
    const chatting = query.scope === "team" || query.teamId ? [] : chattingOf(await this.recentChats(em, now), new Set([...waitingGuests.map((c) => c.conversationId), ...pulledIn]), query, now);
    // Each row as a group: its last message and what the viewer has not read.
    const convOf = new Map(facts.map((f) => [f.id, f.conversation.id]));
    const guestOf = new Map<string, string | null>([...facts.map((f) => [f.conversation.id, f.guest?.name ?? null] as const), ...waitingGuests.map((c) => [c.conversationId, c.guestName] as const), ...chatting.map((c) => [c.conversationId, c.guestName] as const)]);
    const activity = await this.activities(em, [...guestOf.keys()], guestOf, viewer, now);
    const withActivity = (card: C.CaseCard): C.CaseCard => {
      const a = activity.get(card.conversationId ?? convOf.get(card.caseId) ?? "");
      return a ? { ...card, activity: a } : card;
    };
    return {
      now: now.toISOString(),
      needsYou: needsYou.sort(byUrgency).map((x) => withActivity(x.card)),
      waitingForOthers: others.sort(byUrgency).map((x) => withActivity(x.card)),
      onTrack: onTrack.sort(recent).map(withActivity),
      closedToday: closedToday.sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? "")).map(withActivity),
      chatting: chatting.map((c) => {
        const a = activity.get(c.conversationId);
        return a ? { ...c, activity: a } : c;
      }),
      ...(query.teamId ? { team: team ? { id: team.id, name: team.name } : null } : {}),
      untaken,
    };
  }

  /** The rows' groups: each conversation's messages of the last two days, as `activityOf` reads them. */
  private async activities(em: EntityManager, convIds: string[], guestOf: Map<string, string | null>, viewer: Viewer, now: Date): Promise<Map<string, C.GroupActivity>> {
    if (!convIds.length) return new Map();
    const rows = await em.find(
      MessageSchema,
      { conversation: { $in: convIds }, createdAt: { $gte: new Date(now.getTime() - 2 * DAY) } },
      { fields: ["conversation", "role", "text", "audience", "createdAt", "author"], orderBy: { createdAt: "asc" } },
    );
    const by = new Map<string, typeof rows>();
    for (const m of rows) by.set(m.conversation.id, [...(by.get(m.conversation.id) ?? []), m]);
    return new Map(convIds.map((id) => [id, activityOf(id, by.get(id) ?? [], viewer, guestOf.get(id) ?? null)]));
  }

  /** The panel's case (`PanelCase`), read by `view()` and `work()`. */
  async detail(caseId: string, viewer: Viewer, query: Pick<C.BoardQuery, "team" | "manager"> = {}, now = new Date()): Promise<C.PanelCase> {
    const em = this.em.fork();
    const row = await em.findOne(CaseSchema, caseId);
    if (!row) throw new NotFoundException(`No case ${caseId}`);
    const [f] = await this.facts(em, [row], now);
    const v = await this.viewerOf(em, viewer, query);
    const { card, need, next, stage, main } = cardOf(f!, v, now);
    // Who could take each job nobody has taken (a second one gets its own line).
    const candidates: Record<string, { name: string; note: string; id?: string }[]> = {};
    for (const t of untakenAllOf(f!, main, need, now, !!v.staffId)) candidates[t.id] = await this.candidates(em, t, now, f!.timeZone, query.manager);
    const callouts = fixCalloutsOf(f!, v, now, candidates, { need, stage, main });
    const conv = await em.findOneOrFail(ConversationSchema, row.conversation.id);
    const top = fixTopOf(callouts, f!, !!f!.closedAt && !openWorkOf(f!).length, need, v);
    return {
      card,
      conversationId: conv.id,
      mode: conv.mode,
      subtitle: S.subtitle(f!, now),
      ...S.statusOf(f!, stage, need, next),
      // From the facts, not from the reason the case is shown by.
      ...askedOf(f!, now),
      guestWaiting: guestIsWaiting(f!, now),
      closed: !!f!.closedAt && !openWorkOf(f!).length,
      members: f!.conversation.members,
      assignee: answererOf(f!),
      unitId: f!.unitId,
      unitCode: f!.unitCode,
      guestNowIn: f!.guestNowIn,
      fix: {
        callouts,
        ...top,
        steps: stepsOf(f!, stage, main, now, v),
        next: f!.tickets
          .filter((t) => t !== stepsTicketOf(f!, main) && OPEN(t) && t.playbookStep !== HANDOVER_STEP)
          .map((t) => ({ ticketId: t.id, ticketKey: t.key, title: t.title, line: S.nextLine(f!, t, now), actions: jobActions(t), guestFacing: !f!.closedAt && waitedForOf(f!.tickets)?.id === t.id, onSite: t.team !== "guest_communication", estimateEur: t.costEstimateEur ?? null })),
        ...mainAndWaited(f!, stepsTicketOf(f!, main), now),
      },
      documents: f!.documents,
      // The case as one group: who is in it, and its work's events with each open decision
      // where it arose (the one that leads is pinned on top instead).
      group: {
        members: groupMembersOf(f!, await loadTeams(em)),
        events: groupEventsOf(f!, callouts, top.lead),
        jobs: await this.withVisits(groupJobsOf(f!, now)),
      },
      jobTitles: [...new Set(f!.tickets.map((t) => t.title))],
    };
  }

  // ── The case read model: `GET /cases*` ───────────────────────────────────────────────

  /**
   * `GET /cases?scope=`: the list's rows in the board's order, each with the section it stands in
   * (`group`), so the page builds its sections from one list.
   */
  async list(query: C.BoardQuery, viewer: Viewer, now = new Date()): Promise<C.CaseList> {
    const b = await this.board(query, viewer, now);
    const tag = (group: C.CaseListGroup) => (c: C.CaseCard) => ({ ...c, group });
    return {
      items: [...b.needsYou.map(tag("needs_you")), ...(b.waitingForOthers ?? []).map(tag("waiting")), ...b.onTrack.map(tag("on_track")), ...b.closedToday.map(tag("closed"))],
      chats: b.chatting,
      now: b.now,
      next: null,
      ...(b.team !== undefined ? { team: b.team } : {}),
      ...(b.untaken !== undefined ? { untaken: b.untaken } : {}),
    };
  }

  /** The case of a conversation, for a link that names only the conversation (`GET /cases?conversationId=`). */
  async ofConversation(conversationId: string, viewer: Viewer, now = new Date()): Promise<C.CaseList> {
    const em = this.em.fork();
    const row = await em.findOne(CaseSchema, { conversation: conversationId }, { orderBy: { createdAt: "desc" } });
    if (!row) return { items: [], chats: [], now: now.toISOString(), next: null };
    const [f] = await this.facts(em, [row], now);
    const { card } = cardOf(f!, await this.viewerOf(em, viewer, {}), now);
    return { items: [{ ...card, group: "on_track" }], chats: [], now: now.toISOString(), next: null };
  }

  /** `GET /cases/:id`: one case as the group panel shows it. */
  async view(caseId: string, viewer: Viewer, query: Pick<C.BoardQuery, "team" | "manager"> = {}, now = new Date()): Promise<C.CaseView> {
    const d = await this.detail(caseId, viewer, query, now);
    const em = this.em.fork();
    const row = await em.findOneOrFail(CaseSchema, caseId, { populate: ["reservation", "unit", "unit.building", "unit.manager"] });
    const [f] = await this.facts(em, [row], now);
    const v = await this.viewerOf(em, viewer, query);
    const teams = (await loadTeams(em)).filter((t) => t.manager.id === row.unit.manager.id || t.kind === "guest_communication");
    const inGroup = new Set((d.group?.members ?? []).map((m) => m.id));
    const addable = new Map<string, C.CaseView["addable"][number]>();
    for (const t of teams) for (const p of t.people ?? []) if (!inGroup.has(p.id) && !addable.has(p.id)) addable.set(p.id, { person: { id: p.id, name: p.name }, role: addableRole(t, p.id, row.unit.manager.name) });
    const basedOn = await caseVersion(em, caseId, row.conversation.id);
    const b = row.unit.building;
    return caseViewOf(d, f!, v, { reservationCode: row.reservation?.externalId ?? null, checkIn: row.reservation?.checkInAt ?? null, address: b.address, buildingId: b.id, lat: b.lat ?? null, lng: b.lng ?? null, addable: [...addable.values()], basedOn }, now);
  }

  /** `GET /cases/:id/work`: the decision first, the steps, the playbook's trace, next jobs, team notes, history. */
  async work(caseId: string, viewer: Viewer, query: Pick<C.BoardQuery, "team" | "manager"> = {}, now = new Date()): Promise<C.CaseWork> {
    const d = await this.detail(caseId, viewer, query, now);
    const em = this.em.fork();
    const row = await em.findOneOrFail(CaseSchema, caseId);
    const notes = await em.find(MessageSchema, { conversation: row.conversation.id, audience: "team" }, { orderBy: MESSAGE_ORDER });
    const history = (d.group?.events ?? []).filter((e) => e.kind !== "paper").map((e) => ({ at: e.at, text: e.text }));
    return caseWorkOf(d, row.playbookTrace ?? null, teamNotesOf(notes.map(toMessageDto)), history);
  }

  /** `GET /cases/:id/messages`: to everyone, and the viewer's own private exchange with Fixie. */
  async messages(caseId: string, viewer: Viewer): Promise<C.CaseMessage[]> {
    const em = this.em.fork();
    const row = await em.findOneOrFail(CaseSchema, caseId, { populate: ["reservation"] });
    const rows = await em.find(
      MessageSchema,
      { conversation: row.conversation.id, $or: [{ audience: "everyone" }, ...(viewer.staffId ? [{ audience: "private" as const, privateTo: viewer.staffId }] : [])] },
      { orderBy: MESSAGE_ORDER, filters: { notPrivate: false } },
    );
    const titles = await new ApartmentFilesReadService(this.em).titles(rows.flatMap((m) => (m.sources ?? []).map((x) => x.fileId)));
    return caseMessagesOf(rows.map(toMessageDto), viewer.staffId ?? null, row.reservation?.guest.fullName ?? null, titles);
  }

  /** `GET /cases/:id/documents`: the case's papers, the one that waits for the viewer first. */
  async documentsOf(caseId: string, viewer: Viewer): Promise<C.CaseDocuments> {
    const em = this.em.fork();
    const row = await em.findOneOrFail(CaseSchema, caseId);
    const [f] = await this.facts(em, [row], new Date());
    const mine = (x: C.DocumentSummary) => x.status === "needs_ok" || (x.status === "waiting_lead" && !!viewer.staffId && !!x.waitingFor?.some((l) => l.id === viewer.staffId));
    return { documents: [...f!.documents.filter(mine), ...f!.documents.filter((x) => !mine(x))] };
  }

  /** `GET /cases/:id/stay` (not for a team case: 404). */
  async stay(caseId: string, now = new Date()): Promise<C.CaseStay> {
    const em = this.em.fork();
    const row = await em.findOneOrFail(CaseSchema, caseId, { populate: ["reservation"] });
    const r = row.reservation;
    if (!r) throw new NotFoundException(`Case ${caseId} has no stay`);
    const [charges, docs, others, firstIn] = await Promise.all([
      em.find(ReservationChargeSchema, { reservation: r.id }, { orderBy: { at: "asc" } }),
      this.documents.forCases([caseId]),
      em.find(CaseSchema, { reservation: r.id, id: { $ne: caseId } }, { orderBy: { createdAt: "asc" } }),
      em.findOne(MessageSchema, { conversation: row.conversation.id, role: "guest", createdAt: { $gte: r.checkInAt } }, { orderBy: { createdAt: "asc" }, fields: ["createdAt"] }),
    ]);
    const tz = unitTimeZone(await em.findOneOrFail(UnitSchema, row.unit.id, { populate: ["building"] }));
    const otherFacts = await this.facts(em, others, now);
    return caseStayOf(
      stayOf(r),
      charges.map((c) => ({ kind: c.kind, title: c.title, amountCents: c.amountCents, status: c.status, documentId: c.documentId ?? null, at: c.at })),
      docs.filter((x) => x.kind === "compensation"),
      otherFacts.map((o) => ({ id: o.id, key: `${o.place} · ${o.key}`, title: o.title, closed: !!o.closedAt, line: o.closedAt ? `${o.solvedByFixie ? "Fixed by Fixie" : "Closed"} · ${S.when(o.closedAt, now, tz)}` : "Open" })),
      firstIn?.createdAt ?? null,
      now,
    );
  }

  /** `GET /cases/:id/apartment`: the place, who is there, the owner and their limit, the teams. Never a code. */
  async apartment(caseId: string, viewer: Viewer, now = new Date()): Promise<C.CaseApartment> {
    const em = this.em.fork();
    const row = await em.findOneOrFail(CaseSchema, caseId, { populate: ["unit", "unit.building", "unit.owner", "unit.manager", "reservation"] });
    const [f] = await this.facts(em, [row], now);
    const u = row.unit;
    const [tickets, stays, teams, asks] = await Promise.all([
      em.find(TicketSchema, { status: { $in: OPEN_TICKET_STATUSES } }, { populate: ["case", "case.unit"] }),
      em.find(ReservationSchema, { unit: u.id, checkOutAt: { $gt: now }, lifecycleState: { $nin: NO_NIGHTS } }, { orderBy: { checkInAt: "asc" } }),
      loadTeams(em),
      em.find(DecisionSchema, { kind: "owner_cost", status: "open" }, { fields: ["ticketId", "amountCents", "deciderId"] }),
    ]);
    const here = tickets.filter((t) => scopeUnitIds(t.scope).includes(u.id));
    const ownerIds = [...new Set(asks.flatMap((a) => (a.deciderId ? [a.deciderId] : [])))];
    const owners = new Map((ownerIds.length ? await em.find(OwnerSchema, { id: { $in: ownerIds } }, { fields: ["id", "name"] }) : []).map((o) => [o.id, o.name]));
    // A job is the team routing gives it (`jobTeamOf`).
    const teamOf = (t: (typeof tickets)[number]) => jobTeamOf(teams, t, f!.city, u.manager.id);
    const work = (t: (typeof tickets)[number]) => ({ key: t.key, title: t.title, teamName: teamOf(t)?.name ?? t.team, assignee: t.assignee?.name ?? null, status: t.status, when: t.eta ? S.when(t.eta, now, f!.timeZone) : null, teamId: teamOf(t)?.id ?? null, late: !!t.slaBreachedAt || (!!t.dueAt && t.dueAt < now) });
    const tonight = stays.find((s) => s.checkInAt <= now);
    const next = stays.find((s) => s.checkInAt > now);
    return caseApartmentOf({
      unit: { code: u.idReference, name: u.name, maxGuests: u.maxOccupancy, access: guestUnitOf(u, { wifi: null, door: null }).access, appliances: appliancesOfUnit(u), building: { address: u.building.address } },
      tonight: tonight ? { guest: tonight.guest.fullName, until: tonight.checkOutAt, isThisCase: tonight.id === row.reservation?.id } : null,
      nextGuest: next ? { checkIn: next.checkInAt } : null,
      owner: { name: u.owner.name, approvalLimitEur: u.owner.approvalLimitEur, asksWaiting: asks.filter((a) => here.some((t) => t.id === a.ticketId)).length },
      otherWork: here.filter((t) => t.case?.id !== caseId).map(work),
      caseWork: here.filter((t) => t.case?.id === caseId).map(work),
      manager: { id: u.manager.id, name: u.manager.name, kind: u.manager.kind, city: u.city },
      teams: teams.filter((t) => t.manager.id === u.manager.id || t.kind === "guest_communication").map((t) => ({ id: t.id, name: t.name, kind: t.kind, leadId: t.leadId, onDutyId: t.onDutyId, people: t.people ?? [] })),
      members: (f!.conversation.members ?? []).map((m) => m.id),
      schedule: scheduleOf(
        {
          stays: stays.map((s) => ({ guest: s.guest.fullName, guests: s.guest.composition.numberOfGuests, checkInAt: s.checkInAt, checkOutAt: s.checkOutAt })),
          jobs: here.filter((t) => !t.case || t.case.unit.manager.id === u.manager.id).map((t) => {
            const ask = asks.find((a) => a.ticketId === t.id);
            const askedOwner = ask?.deciderId ? (owners.get(ask.deciderId) ?? "The owner") : "The owner";
            return {
              key: t.key,
              title: t.title,
              caseId: t.case?.id ?? null,
              department: t.department,
              assignee: t.assignee?.name ?? null,
              status: t.status,
              eta: t.eta ?? null,
              scheduledDate: t.scheduledDate ?? null,
              scheduledTime: t.scheduledTime ?? null,
              dueAt: t.dueAt ?? null,
              hold: t.status === "blocked" ? (t.hold ?? null) : null,
              visitEndedAt: t.visitEndedAt ?? null,
              owner: ask ? { name: askedOwner, amountEur: Math.round(ask.amountCents / 100) } : null,
            };
          }),
        },
        now,
        f!.timeZone,
      ),
    });
  }

  async viewerOf(em: EntityManager, viewer: Viewer, query: Pick<C.BoardQuery, "team" | "manager">, known?: Team[]): Promise<Viewer> {
    return loadViewer(em, viewer, query, known);
  }

  /** The facts of these cases, for the other read models (teams, apartments) to derive the same way. */
  async factsOf(caseIds: string[], now = new Date()): Promise<CaseFacts[]> {
    return loadFactsOf(this.em.fork(), this.documents, caseIds, now);
  }

  private async facts(em: EntityManager, cases: Case[], now: Date): Promise<CaseFacts[]> {
    return loadFacts(em, cases, now, this.documents);
  }

  /**
   * Guests who wait for an answer, decided from each conversation's last visible message and
   * not from a time window: the guest has the last word, and the AI's few minutes are over or a person
   * is in the room (guestWaitingSince's rule). Conversations of stays that are upcoming, in house or
   * ended in the last few days; three queries for all of them. `latestCaseId` is the case that hears
   * it; without one the board shows a card for the conversation. The Teams page counts the same.
   */
  async waitingGuests(now = new Date(), em: EntityManager = this.em.fork()): Promise<WaitingGuest[]> {
    // Per conversation of a stay that has not ended more than a few days ago: the guest's messages
    // after the last visible answer (none: nobody waits). The SQL finds the conversations itself;
    // message (conversation_id, created_at) is indexed.
    const rows: { conversation_id: string; since: Date | string; last_at: Date | string; last_text: string; said: { text: string; text_en: string | null; lang: string | null; created_at: string }[] }[] = await em.getConnection().execute(
      `with c as (
         select conv.id from conversation conv join reservation r on r.id = conv.reservation_id
         where r.check_out_at >= ?
       ), m as (
         select msg.id, msg.conversation_id, msg.role, msg.text, msg.text_en, msg.lang, msg.created_at from message msg join c on c.id = msg.conversation_id
         where ${GUEST_OR_ANSWER_SQL}
       ), a as (
         select conversation_id, max(created_at) as answered from m where role <> 'guest' group by conversation_id
       )
       select m.conversation_id, min(m.created_at) as since, max(m.created_at) as last_at,
              (array_agg(m.text order by m.created_at desc))[1] as last_text,
              json_agg(json_build_object('text', m.text, 'text_en', m.text_en, 'lang', m.lang, 'created_at', m.created_at) order by m.created_at) as said
       from m left join a on a.conversation_id = m.conversation_id
       where m.role = 'guest' and (a.answered is null or m.created_at > a.answered) and not ${ANSWERED_BY_REPLY_SQL}
       group by m.conversation_id`,
      [new Date(now.getTime() - STAY_ENDED_DAYS * DAY)],
    );
    if (!rows.length) return [];
    const convs = await em.find(ConversationSchema, { id: { $in: rows.map((r) => r.conversation_id) } }, { populate: ["reservation", "reservation.unit", "reservation.unit.manager"] });
    if (!convs.length) return [];
    const cases = await em.find(CaseSchema, { conversation: { $in: rows.map((r) => r.conversation_id) } }, { fields: ["id", "createdAt", "conversation"] });
    const byId = new Map(convs.map((c) => [c.id, c]));
    // Who was pulled into each room (not who joined to look): whose move it is for a card without a case.
    const memberEvents = await em.find(EventSchema, { conversationId: { $in: convs.map((c) => c.id) }, type: "conversation.members_changed" }, { orderBy: { at: "asc" } });
    const out: WaitingGuest[] = [];
    for (const row of rows) {
      const conv = byId.get(row.conversation_id);
      if (!conv) continue;
      const since = new Date(row.since);
      const grace = conv.mode === "agent" ? UNANSWERED_MS : 0;
      if (now.getTime() - since.getTime() < grace) continue;
      const r = conv.reservation!;
      const latest = cases.filter((c) => c.conversation.id === conv.id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).at(-1);
      out.push({
        conversationId: conv.id,
        mode: conv.mode,
        guestName: r.guest.fullName,
        place: r.unit.name,
        city: r.unit.city,
        managerId: r.unit.manager.id,
        timeZone: timeZoneOf(r.unit.city),
        since,
        // In English, the last message with what it answers before it, at its own time.
        lastGuest: guestQuote(row.said.map((m) => ({ text: m.text, textEn: m.text_en, lang: m.lang, createdAt: new Date(m.created_at) }))) ?? { text: row.last_text, at: new Date(row.last_at) },
        latestCaseId: latest?.id ?? null,
        ...roomOf(conv),
        pulledIn: pulledInOf(memberEvents.filter((e) => e.conversationId === conv.id), roomOf(conv).members),
        partnerName: r.unit.manager.kind === "third_party" ? r.unit.manager.name : null,
      });
    }
    return out;
  }

  /** Every guest conversation with a visible message today: the "only chatting with Fixie" list is cut from these. */
  private async recentChats(em: EntityManager, now: Date): Promise<RecentChat[]> {
    const since = new Date(now.getTime() - DAY);
    const recent = await em.find(MessageSchema, { createdAt: { $gte: since }, audience: "everyone", role: { $ne: "system" } }, { orderBy: MESSAGE_ORDER });
    const convIds = [...new Set(recent.map((m) => m.conversation.id))];
    if (!convIds.length) return [];
    const [convs, cases] = await Promise.all([
      em.find(ConversationSchema, { id: { $in: convIds }, reservation: { $ne: null } }, { populate: ["reservation", "reservation.unit", "reservation.unit.manager"] }),
      em.find(CaseSchema, { conversation: { $in: convIds } }),
    ]);
    return convs.map((conv): RecentChat => {
      const r = conv.reservation!;
      const own = cases.filter((c) => c.conversation.id === conv.id);
      return {
        conversationId: conv.id,
        mode: conv.mode,
        guestName: r.guest.fullName,
        place: r.unit.name,
        managerId: r.unit.manager.id,
        timeZone: timeZoneOf(r.unit.city),
        messages: recent.filter((m) => m.conversation.id === conv.id && (m.role === "guest" || answersGuest(m))).map((m) => ({ role: m.role, ...guestWords(m), at: m.createdAt, author: m.author?.name ?? null })),
        anyOpenCase: own.some((c) => !CLOSED.includes(c.status)),
        casesDoneAt: own.reduce((t, c) => Math.max(t, c.updatedAt.getTime()), 0),
      };
    });
  }

  /**
   * Who could take work nobody has taken: the people of the team that owns it (its lead too when the
   * team has nobody else), each with what they are on now.
   */
  private async candidates(em: EntityManager, main: TicketFacts, now: Date, tz: string, manager?: string): Promise<{ name: string; note: string }[]> {
    const team = main.teamId ? await (await loadTeams(em, { id: main.teamId }))[0] ?? null : null;
    const people = team?.people ?? [];
    const doers = people.filter((p) => p.id !== team?.leadId);
    const pool = doers.length ? doers : people;
    if (!pool.length) return [];
    const all = await em.find(TicketSchema, { assignee: { $in: pool.map((p) => p.id) }, status: { $in: [...OPEN_TICKET_STATUSES] } }, { orderBy: { updatedAt: "desc" } });
    const units = await em.find(UnitSchema, { id: { $in: [...new Set(all.flatMap((t) => scopeUnitIds(t.scope)))] } }, { populate: ["building"] });
    const unit = new Map(units.map((u) => [u.id, u]));
    // Within the viewer's manager: Katrin never reads numbers made of another manager's work.
    const busy = manager ? all.filter((t) => scopeUnitIds(t.scope).some((id) => unit.get(id)?.manager.id === manager)) : all;
    // Free people first, then by when they are free (the end of what they are on), unknown last.
    const freeAt = (id: string) => {
      const on = busy.filter((t) => t.assignee?.id === id);
      if (!on.length) return 0;
      return on.some((t) => !t.eta) ? Number.MAX_SAFE_INTEGER : Math.max(...on.map((t) => t.eta!.getTime()));
    };
    const guests = await this.guestsWaitingFor(em, pool.map((p) => p.id), now, manager);
    // Guests waiting for someone make them busy too: fewest first among the free.
    const ordered = pool.map((p, i) => ({ p, i, at: freeAt(p.id), g: guests.get(p.id) ?? 0 })).sort((a, b) => a.at - b.at || a.g - b.g || a.i - b.i).map((x) => x.p);
    return ordered.map((p) => {
      const jobs = busy.filter((t) => t.assignee?.id === p.id && t.playbookStep !== HANDOVER_STEP);
      const on = jobs[0];
      const at = on ? unit.get(scopeUnitIds(on.scope)[0] ?? "") : undefined;
      const place = on?.scope.kind === "building" ? (at?.building.name ?? "") : (at?.idReference ?? "");
      return { id: p.id, name: p.name, note: S.candidateNote(on ? { title: on.title, place, eta: on.eta ?? null } : null, now, tz, { guests: guests.get(p.id) ?? 0, jobs: jobs.length }) };
    });
  }

  /**
   * How many guests wait for each of these colleagues (U1-11), within a manager when given: the
   * guest still waits (asked for a person and nobody took the chat, or wrote and nobody answered) and
   * the colleague answers them or was really pulled in (not just a member of the room). Only the cases
   * that can be such are read: those with an open "asked for a person" job, and the open cases these
   * colleagues answer.
   */
  private async guestsWaitingFor(em: EntityManager, ids: string[], now: Date, manager?: string): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const handovers = await em.find(TicketSchema, { playbookStep: HANDOVER_STEP, status: { $in: [...OPEN_TICKET_STATUSES] } }, { fields: ["id", "case"] });
    const answered = (await em.find(ConversationMemberSchema, { staff: { $in: ids }, answering: true, leftAt: null, conversation: { mode: { $ne: "agent" } } }, { fields: ["conversation"] })).map((m) => m.conversation);
    // A case closed by moving the guest whose question is still open: only the recent ones of these conversations.
    const closedOfAnswered = await em.find(CaseSchema, { conversation: { $in: answered.map((c) => c.id) }, status: { $in: CLOSED }, updatedAt: { $gte: new Date(now.getTime() - STAY_ENDED_DAYS * DAY) } }, { fields: ["id"] });
    const movedIds = closedOfAnswered.length
      ? [...new Set((await em.find(EventSchema, { caseId: { $in: closedOfAnswered.map((c) => c.id) }, type: "reservation.relocated" }, { fields: ["caseId"] })).map((e) => e.caseId!))]
      : [];
    const cases = await em.find(CaseSchema, {
      $or: [{ id: { $in: handovers.flatMap((t) => (t.case ? [t.case.id] : [])) } }, { conversation: { $in: answered.map((c) => c.id) }, status: { $nin: CLOSED } }, { id: { $in: movedIds } }],
    });
    if (!cases.length) return out;
    for (const f of await this.facts(em, cases, now)) {
      if ((manager && f.managerId !== manager) || f.latestInConversation === false || !guestIsWaiting(f, now)) continue;
      const a = answererOf(f);
      const who = a ? [a.id] : (f.pulledIn ?? []).map((p) => p.id);
      for (const id of new Set(who)) if (ids.includes(id)) out.set(id, (out.get(id) ?? 0) + 1);
    }
    return out;
  }
}
