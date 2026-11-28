/** Loading the facts: the cases' facts and the viewer, in a handful of queries. */
import { EXTERNAL_TYPES } from "@stayfix/contracts";
import { roomOf } from "../../domain/room.js";
import { closeWithoutAnswerAllowed } from "../../domain/case-workflow.service.js";
import { approvalOf, toDecisionDto } from "../../domain/decisions.js";
import { MESSAGE_ORDER } from "../../domain/message-order.js";
import { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { FIXIE_MEMBER } from "@stayfix/contracts";
import { FALLBACK_PLAYBOOK_ID, getPlaybook } from "@stayfix/playbook";
import { type RefundMark } from "../../domain/refund-ask.js";
import { timeZoneOf } from "../../domain/time.js";
import { arrivesLater, staysNow, OFF_STATES } from "../../domain/stays.js";
import { toSuggestionDto } from "../../domain/suggestions.service.js";
import { noteCompany } from "../../domain/names.js";
import {
CaseSchema,
ConversationSchema,
DecisionSchema,
EventSchema,
ManagerSchema,
MessageSchema,
OwnerSchema,
ReservationSchema,
SuggestionSchema,TicketSchema,
UnitSchema,
type Case,type Team,
type Ticket
} from "../../entities/index.js";
import { routedScope, teamFor } from "../../domain/routing.js";
import * as S from "../case-view/sentences.js";
import { loadTeams } from "../../domain/people.js";
import type { CaseFacts, Viewer } from "./types.js";
import { CLOSED, solvedByFixie, ticketHistory } from "./work.js";
import { first, guestQuote, reportOf, unansweredSince, afterQuestion, guestWords, pulledInOf, urgentDetailOf } from "./guest.js";
import { closedByMove, releasedByMove } from "./moves.js";

const DAY = 86_400_000;

/**
 * Who is looking, as the derivations need it: their teams and the teams they lead by id (a
 * team they are not on in the data falls back to its kind), and the manager they work for — the
 * board's manager, or for the platform's people without a team the platform itself.
 */
export async function loadViewer(em: EntityManager, viewer: Viewer, query: Pick<C.BoardQuery, "team" | "manager">, known?: Team[]): Promise<Viewer> {
  const team = query.team ?? viewer.team;
  if (!viewer.staffId) return { ...viewer, team };
  const teams = known ?? (await loadTeams(em));
  const mine = teams.filter((t) => (t.people ?? []).some((p) => p.id === viewer.staffId) && (!team || t.kind === team));
  const firstParty = !query.manager && !team ? (await em.findOne(ManagerSchema, { kind: "first_party" }))?.id : undefined;
  return {
    ...viewer,
    team,
    leads: [...new Set(teams.filter((t) => t.leadId === viewer.staffId).map((t) => t.kind))],
    ...(mine.length || !team ? { teamIds: mine.map((t) => t.id) } : {}),
    leadTeamIds: teams.filter((t) => t.leadId === viewer.staffId).map((t) => t.id),
    ...((query.manager ?? firstParty) ? { org: query.manager ?? firstParty } : {}),
  };
}

/** Load what the derivations need for these cases, in a handful of queries. */
export async function loadFacts(em: EntityManager, cases: Case[], now: Date): Promise<CaseFacts[]> {
  if (!cases.length) return [];
  const caseIds = cases.map((c) => c.id);
  const convIds = cases.map((c) => c.conversation.id);
  const [convs, units, tickets, teams, suggestions, refunds] = await Promise.all([
    em.find(ConversationSchema, { id: { $in: convIds } }),
    em.find(UnitSchema, { id: { $in: cases.map((c) => c.unit.id) } }, { populate: ["building", "manager"] }),
    em.find(TicketSchema, { case: { $in: caseIds } }, { orderBy: { createdAt: "asc" } }),
    loadTeams(em),
    em.find(SuggestionSchema, { case: { $in: caseIds }, status: "pending" }),
    em.find(DecisionSchema, { case: { $in: caseIds }, kind: "refund" }, { orderBy: { askedAt: "desc" } as const }),
  ]);
  const ticketIds = tickets.map((t) => t.id);
  const [events, allMessages, reservations, owners, buildingUnits, asks] = await Promise.all([
    em.find(EventSchema, { $or: [{ caseId: { $in: caseIds } }, { ticketId: { $in: ticketIds } }, { conversationId: { $in: convIds } }] }, { orderBy: { at: "asc" } }),
    em.find(MessageSchema, { conversation: { $in: convIds }, $or: [{ audience: "everyone" }, { audience: "team", role: "agent" }] }, { orderBy: MESSAGE_ORDER }),
    em.find(ReservationSchema, { id: { $in: cases.flatMap((c) => (c.reservation ? [c.reservation.id] : [])) } }, { populate: ["unit"] }),
    em.find(OwnerSchema, { id: { $in: [...new Set(tickets.flatMap((t) => (approvalOf(t) ? [approvalOf(t)!.ownerId] : [])))] } }),
    em.find(UnitSchema, { building: { $in: [...new Set(units.map((u) => u.building.id))] } }, { fields: ["id", "building"] }),
    // The question "Ask <worker>" posts after the guest said it is not fixed, team only.
    em.find(MessageSchema, { conversation: { $in: convIds }, audience: "team", role: "staff", text: { $like: `%${S.NOT_FIXED_MARK}%` } }, { fields: ["conversation", "text", "createdAt"], orderBy: MESSAGE_ORDER }),
  ]);
  // Visible messages for everything else; Fixie's team notes only for the guest's urgent detail.
  const messages = allMessages.filter((m) => m.audience === "everyone");
  const fixieNotes = allMessages.filter((m) => m.audience !== "everyone" && m.author?.id === FIXIE_MEMBER.id);
  const unitById = new Map(units.map((u) => [u.id, u]));
  /** The apartments a case is about: its own, or every one in the building. */
  const placeUnits = (c: Case) => (c.wholeBuilding ? buildingUnits.filter((u) => u.building.id === unitById.get(c.unit.id)?.building.id).map((u) => u.id) : [c.unit.id]);
  const stays = await em.find(
    ReservationSchema,
    { unit: { $in: [...new Set(cases.flatMap(placeUnits))] }, lifecycleState: { $nin: OFF_STATES }, checkOutAt: { $gt: now } },
    { orderBy: { checkInAt: "asc" } },
  );
  // Where moved guests went (usually where their reservation is now, already loaded).
  const relocatedIds = [...new Set(events.flatMap((e) => (e.payload.type === "reservation.relocated" ? [e.payload.toUnitId] : [])))];
  // Which case is each conversation's latest (a guest who writes again is heard there).
  const convCases = await em.find(CaseSchema, { conversation: { $in: convIds } }, { fields: ["id", "createdAt", "conversation"] });
  const latestOf = new Map<string, { id: string; at: number }>();
  for (const x of convCases) {
    const cur = latestOf.get(x.conversation.id);
    if (!cur || x.createdAt.getTime() > cur.at) latestOf.set(x.conversation.id, { id: x.id, at: x.createdAt.getTime() });
  }
  const relocatedTo = new Map((relocatedIds.length ? await em.find(UnitSchema, { id: { $in: relocatedIds } }, { fields: ["id", "idReference"] }) : []).map((u) => [u.id, u.idReference]));
  const conv = new Map(convs.map((c) => [c.id, c]));
  const reservation = new Map(reservations.map((r) => [r.id, r]));
  const owner = new Map(owners.map((o) => [o.id, o]));

  return cases.map((c): CaseFacts => {
    const u = unitById.get(c.unit.id)!;
    const tz = timeZoneOf(u.city);
    const cv = conv.get(c.conversation.id)!;
    const r = c.reservation ? reservation.get(c.reservation.id) : undefined;
    const own = tickets.filter((t) => t.case?.id === c.id);
    const ownIds = new Set(own.map((t) => t.id));
    const closed = CLOSED.includes(c.status);
    const closing = events.filter((e) => e.caseId === c.id && e.payload.type === "case.status_changed" && CLOSED.includes(e.payload.to)).at(-1);
    // The conversation outlives the case: only its events while the case was open belong to it.
    const until = closed && closing ? closing.at : null;
    const evs = events.filter(
      (e) => e.caseId === c.id || (e.ticketId && ownIds.has(e.ticketId)) || (e.conversationId === cv.id && e.at >= c.createdAt && (!until || e.at <= until)),
    );
    const upToClosing = until ? evs.filter((e) => e.at <= until) : evs;
    // The guest's money request: asks and decisions (a refund decided counts too, from `refunds`).
    const refundMarks: RefundMark[] = evs
      .filter((x) => x.caseId === c.id && (x.payload.type === "case.refund_requested" || x.payload.type === "case.refund_settled"))
      .map((x) => ({
        kind: x.payload.type === "case.refund_requested" ? ("ask" as const) : ("decided" as const),
        at: x.at,
        ...(x.payload.type === "case.refund_settled" ? { outcome: x.payload.outcome, by: "name" in x.actor ? x.actor.name : undefined } : {}),
      }));
    const opened = evs.find((e) => e.payload.type === "case.opened" && e.caseId === c.id);
    const msgs = messages.filter((m) => m.conversation.id === cv.id && m.role !== "system" && m.createdAt >= new Date(c.createdAt.getTime() - DAY));
    const guestMsgs = msgs.filter((m) => m.role === "guest");
    const units = placeUnits(c);
    const atPlace = stays.filter((s) => units.includes(s.unit.id) && s.id !== r?.id);
    const playbook = getPlaybook(c.playbookId);
    const teamOf = (t: Ticket) => teamFor(teams, t.team, u.city, u.manager.id, routedScope(t, c));
    return {
      id: c.id,
      key: c.key,
      origin: c.origin ?? "guest",
      kind: c.kind,
      playbookId: c.playbookId ?? null,
      title: playbook && playbook.id !== FALLBACK_PLAYBOOK_ID ? playbook.title : c.summary,
      summary: c.summary,
      status: c.status,
      createdAt: c.createdAt,
      updatedAt: new Date(Math.max(c.updatedAt.getTime(), evs.at(-1)?.at.getTime() ?? 0, msgs.at(-1)?.createdAt.getTime() ?? 0)),
      closedAt: closed ? (closing?.at ?? c.updatedAt) : null,
      closedBy: closed ? (closing?.actor ?? null) : null,
      // A document request is a colleague's paper, never solved by Fixie alone.
      solvedByFixie: solvedByFixie(c.status, c.origin ?? "guest", upToClosing.map((e) => e.actor)),
      wholeBuilding: c.wholeBuilding ?? false,
      place: c.wholeBuilding ? u.building.name : u.name,
      unitId: u.id,
      unitCode: u.idReference,
      city: u.city,
      timeZone: tz,
      managerId: u.manager.id,
      partnerName: u.manager.kind === "third_party" ? u.manager.name : null,
      guest: r ? { name: r.guest.fullName, checkOut: r.checkOutAt, guests: r.guest.composition.numberOfGuests, checkIn: r.checkInAt, status: r.lifecycleState } : null,
      conversation: { id: cv.id, mode: cv.mode, ...roomOf(cv) },
      opener: opened && (opened.actor.type === "staff") ? opened.actor.name : null,
      firstGuestMessage: first(reportOf(guestMsgs, c.createdAt)),
      lastGuestMessage: guestQuote(msgs),
      guestMessageTimes: guestMsgs.map((m) => m.createdAt),
      unansweredSince: unansweredSince(msgs),
      afterQuestion: afterQuestion(msgs, c.guestStatus ?? null),
      closeWithoutAnswer: !!r && !CLOSED.includes(c.status) && own.some((t) => t.guestFacing && t.status === "done") && closeWithoutAnswerAllowed(msgs, c.guestStatus ?? null, r.checkOutAt, new Date()),
      teamNotes: asks.filter((m) => m.conversation.id === cv.id && m.createdAt >= c.createdAt).map((m) => ({ text: m.text, at: m.createdAt })),
      refundMarks,
      tickets: own.map((t) => {
        const h = ticketHistory(evs.filter((e) => e.ticketId === t.id), t.playbookStep);
        // The guest's words that reopened it: their last message at or just before the reopening.
        const answer = h.lastReopen?.byGuest ? guestMsgs.filter((m) => m.createdAt.getTime() <= h.lastReopen!.at.getTime() + 1_000).at(-1) : undefined;
        const o = approvalOf(t) ? owner.get(approvalOf(t)!.ownerId) : undefined;
        return {
          id: t.id,
          key: t.key,
          title: t.title,
          description: t.description,
          team: t.team,
          teamName: teamOf(t)?.name ?? t.team,
          teamId: teamOf(t)?.id ?? null,
          assignee: t.assignee ? companyAware(t.assignee) : null,
          assigneeId: t.assignee?.id ?? null,
          status: t.status,
          eta: t.eta ?? null,
          dueAt: t.dueAt ?? null,
          slaBreachedAt: t.slaBreachedAt ?? null,
          createdAt: t.createdAt,
          guestFacing: t.guestFacing,
          playbookStep: t.playbookStep ?? null,
          handoverKind: t.handoverKind ?? null,
          ownerApproval: approvalOf(t) ?? null,
          ownerRemindedAt: t.ownerDecision?.remindedAt ?? null,
          costEstimateEur: t.costEstimateEur ?? null,
          ownerName: o?.name ?? null,
          ownerLimitEur: o?.approvalLimitEur ?? null,
          ...h,
          guestAnswer: answer ? guestWords(answer) : null,
          openedAt: h.reopenedAt ?? t.createdAt,
          // Urgent while the playbook says so and the job is still at that priority (a person who
          // lowered it, because the neighbour let the guest in, said it is not any more).
          urgent: !!t.playbookStep && playbook?.tickets.find((x) => x.id === t.playbookStep)?.priority === "p1" && t.priority === "p1",
          priority: t.priority,
          department: t.department,
          parentId: t.parentId ?? null,
          blocksParent: t.blocksParent,
          assigneeExternal: !!t.assignee && (EXTERNAL_TYPES as readonly string[]).includes(t.assignee.type),
          scheduledDate: t.scheduledDate ?? null,
          scheduledTime: t.scheduledTime ?? null,
          hold: t.status === "blocked" ? (t.hold ?? null) : null,
          visitEndedAt: t.visitEndedAt ?? null,
        };
      }),
      suggestions: suggestions.filter((s) => s.case.id === c.id).map(toSuggestionDto),
      refunds: refunds.filter((d) => d.case?.id === c.id).map(toDecisionDto),
      // Who arrives and who stays is a matter of time, never of the status alone (staysNow).
      arrivals: atPlace.filter((s) => arrivesLater(s, now)).map((s) => ({ checkIn: s.checkInAt, guests: s.guest.composition.numberOfGuests })),
      movedTo: (() => {
        const moved = closedByMove(evs.filter((e) => e.caseId === c.id), closed);
        const to = moved?.payload.type === "reservation.relocated" ? moved.payload.toUnitId : null;
        const code = to ? (to === r?.unit.id ? r.unit.idReference : relocatedTo.get(to)) : undefined;
        return moved && code ? { unitCode: code, at: moved.at } : null;
      })(),
      guestNowIn: r && r.unit.id !== c.unit.id ? r.unit.idReference : null,
      releasedByMove: closedByMove(evs.filter((e) => e.caseId === c.id), closed) ? releasedByMove(evs, own) : null,
      latestInConversation: (latestOf.get(cv.id)?.id ?? c.id) === c.id,
      pulledIn: pulledInOf(evs, roomOf(cv).members),
      guestCommsTeamId: teamFor(teams, "guest_communication", u.city, u.manager.id)?.id ?? null,
      guestCommsPeople: (teamFor(teams, "guest_communication", u.city, u.manager.id)?.people ?? []).map((p) => ({ id: p.id, name: p.name })),
      guestCommsOnDuty: (() => {
        const gc = teamFor(teams, "guest_communication", u.city, u.manager.id);
        const p = gc?.onDutyId ? (gc.people ?? []).find((x) => x.id === gc.onDutyId) : undefined;
        return p ? { id: p.id, name: p.name } : null;
      })(),
      urgentDetail: urgentDetailOf(
        fixieNotes.filter((m) => m.conversation.id === cv.id && m.createdAt >= c.createdAt && (!until || m.createdAt <= until)).map((m) => m.text),
        guestMsgs.filter((m) => m.createdAt >= c.createdAt).map((m) => m.text),
        r?.guest.fullName ?? null,
      ),
      // Other guests staying at the place now (the next ones, once checked in after a move).
      placeGuest: (() => {
        if (c.wholeBuilding) return null;
        const s = atPlace.find((x) => staysNow(x, now));
        return s ? { name: s.guest.fullName, checkOut: s.checkOutAt } : null;
      })(),
      holdsAccepted: evs.flatMap((e) =>
        e.caseId === c.id && e.payload.type === "case.hold_accepted" ? [{ ticketId: e.payload.ticketId, eta: new Date(e.payload.eta), at: e.at }] : [],
      ),
      staying: (() => {
        if (c.wholeBuilding) return null;
        // A guest moved out is no longer staying here.
        if (r && r.unit.id === c.unit.id && staysNow(r, now)) return { name: r.guest.fullName, checkOut: r.checkOutAt };
        const s = atPlace.find((x) => staysNow(x, now));
        return s ? { name: s.guest.fullName, checkOut: s.checkOutAt } : null;
      })(),
    };
  });
}

/** The facts of these cases by id (the other read models: teams, apartments, jobs), the same as the case views read. */
export async function loadFactsOf(em: EntityManager, caseIds: string[], now = new Date()): Promise<CaseFacts[]> {
  if (!caseIds.length) return [];
  return loadFacts(em, await em.find(CaseSchema, { id: { $in: caseIds } }), now);
}

function companyAware(p: { name: string; type: string }): string {
  if (p.type === "Technician") noteCompany(p.name);
  return p.name;
}
