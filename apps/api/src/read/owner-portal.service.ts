import { appliancesOfUnit, fixieRulesOfUnit } from "../domain/places.js";
import { approvalOf } from "../domain/decisions.js";
import { MESSAGE_ORDER } from "../domain/message-order.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DEVICE_PERMISSION, FIXIE_PERMISSION_GROUPS, FIXIE_PERMISSION_LABEL, OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import type * as C from "@stayfix/contracts";
import { redact } from "../domain/privacy.js";
import { timeZoneOf } from "../domain/time.js";
import { arrivesLater, staysNow, OFF_STATES } from "../domain/stays.js";
import { HANDOVER_STEP, scopeUnitIds } from "../domain/tickets.service.js";
import { CaseSchema, EventSchema, MessageSchema, OwnerSchema, ReservationSchema, TeamSchema, TicketSchema, UnitSchema, type Ticket, type Unit } from "../entities/index.js";
import { getPlaybook } from "@stayfix/playbook";
import { askedByTeamOf, dateAt, dayAt, historyOf, movedLine, onHoldOf, outcomeOf, when } from "./owner-sentences.js";
import { loadTeams } from "../domain/people.js";

const DAY = 86_400_000;
/** A paper is the owner's to read once it was sent to them (and signed or declined since). */
const eur = (n: number) => `€${n.toLocaleString("en-GB")}`;

const flat = (s: string) => s.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").toLowerCase();
type Ev = C.DomainEvent;

/**
 * The owner's view: their apartments, repairs waiting for their OK, and recent work.
 * Deliberately narrow: no guest names, contacts or conversations; team notes only as written on
 * the ticket; photos only of the problem.
 */
@Injectable()
export class OwnerPortalService {
  constructor(private readonly em: EntityManager) {}

  /** The mock sign-in's list: who and their apartments' names, nothing more (no email, no limit, no work: anyone can ask it). */
  async owners(): Promise<C.OwnerListItem[]> {
    const em = this.em.fork();
    const rows = await em.find(OwnerSchema, { id: { $ne: "o_unknown" } }, { orderBy: { name: "asc" } });
    const units = await em.find(UnitSchema, { owner: { $in: rows.map((o) => o.id) } }, { fields: ["name", "owner"], orderBy: { name: "asc" } });
    return rows.map((o) => ({ id: o.id, name: o.name, apartments: units.filter((u) => u.owner.id === o.id).map((u) => u.name) }));
  }

  async overview(ownerId: string, now = new Date()): Promise<C.OwnerOverview> {
    const em = this.em.fork();
    const o = await em.findOne(OwnerSchema, ownerId);
    if (!o) throw new NotFoundException(`No owner ${ownerId}`);
    const units = await em.find(UnitSchema, { owner: ownerId }, { populate: ["building", "building.property", "manager"], orderBy: { idReference: "asc" } });
    const unitIds = new Set(units.map((u) => u.id));
    const stays = await em.find(ReservationSchema, { unit: { $in: [...unitIds] }, lifecycleState: { $nin: OFF_STATES } }, { orderBy: { checkInAt: "asc" } });

    // Repair work only: guest communication (a guest asking for a person, help in the chat) is not
    // the owner's business, and it is where guests' names are.
    const tickets = (
      await em.find(TicketSchema, { $or: [{ status: { $in: [...OPEN_TICKET_STATUSES] } }, { updatedAt: { $gte: new Date(now.getTime() - 30 * DAY) } }] }, { orderBy: { updatedAt: "desc" } })
    ).filter(
      (t) =>
        scopeUnitIds(t.scope).some((u) => unitIds.has(u)) &&
        // A job that waits for this owner's OK is always theirs to see, whatever team has it.
        (approvalOf(t)?.ownerId === ownerId || (t.team !== "guest_communication" && t.department !== "housekeeping" && t.playbookStep !== HANDOVER_STEP)),
    );
    const views = await this.views(em, tickets, units.map(ownerUnitOf), { id: o.id, name: o.name }, now, stays);
    const viewOf = new Map(views.map((v) => [v.id, v]));
    // Guests moved out of one of these apartments whose stay goes on elsewhere: why it is free.
    // Only the moves of cases about these apartments (not the whole event log).
    const unitCases = await em.find(CaseSchema, { unit: { $in: [...unitIds] } }, { fields: ["id"] });
    const moves = (unitCases.length ? await em.find(EventSchema, { type: "reservation.relocated", caseId: { $in: unitCases.map((c) => c.id) } }, { orderBy: { at: "desc" } }) : [])
      .map((e) => e.payload)
      .filter((e): e is Extract<C.DomainEvent, { type: "reservation.relocated" }> => e.type === "reservation.relocated" && unitIds.has(e.fromUnitId));
    const movedStays = moves.length ? (await em.find(ReservationSchema, { id: { $in: moves.map((m) => m.reservationId) } })).filter((r) => staysNow(r, now)) : [];
    const movedCases = moves.length ? await em.find(CaseSchema, { id: { $in: moves.map((m) => m.caseId) } }) : [];
    const movedNote = (unitId: string) => {
      const m = moves.find((x) => x.fromUnitId === unitId && movedStays.some((r) => r.id === x.reservationId));
      if (!m) return null;
      const c = movedCases.find((x) => x.id === m.caseId);
      // The repair itself (a technician's job), not a check before the next arrival.
      const repairOpen = tickets.some((t) => t.case?.id === m.caseId && t.team === "property_management" && OPEN_TICKET_STATUSES.includes(t.status) && scopeUnitIds(t.scope).includes(unitId));
      return movedLine(c ? (getPlaybook(c.playbookId)?.repairedThing ?? null) : null, repairOpen);
    };

    const staying = stays.filter((s) => staysNow(s, now));
    const checkIns = staying.length ? await em.find(EventSchema, { type: "reservation.checked_in", payload: { reservationId: { $in: staying.map((s) => s.id) } } } as never) : [];
    const checkedInOf = new Map(checkIns.map((e) => [(e.payload as Extract<C.DomainEvent, { type: "reservation.checked_in" }>).reservationId, e.at]));
    return {
      owner: { id: o.id, name: o.name, email: o.email, language: o.language, approvalLimitEur: o.approvalLimitEur },
      units: units.map((u) => {
        const mine = stays.filter((s) => s.unit.id === u.id);
        const current = mine.find((s) => staysNow(s, now));
        const occupied = !!current;
        return {
          id: u.id,
          code: u.idReference,
          name: u.name,
          address: u.building.address,
          city: u.city,
          occupied,
          checkedInAt: current ? (checkedInOf.get(current.id)?.toISOString() ?? null) : null,
          managedBy: u.manager.name,
          nextArrival: mine.find((s) => arrivesLater(s, now))?.checkInAt.toISOString() ?? null,
          timeZone: timeZoneOf(u.city),
          openIssues: tickets.filter((t) => OPEN_TICKET_STATUSES.includes(t.status) && scopeUnitIds(t.scope).includes(u.id)).length,
          note: occupied ? null : movedNote(u.id),
          open: tickets
            .filter((t) => OPEN_TICKET_STATUSES.includes(t.status) && scopeUnitIds(t.scope).includes(u.id))
            .map((t) => ({ key: t.key, title: viewOf.get(t.id)!.title, status: t.status })),
          fixie: fixieForOwner(fixieRulesOfUnit(u)),
        };
      }),
      awaitingApproval: views.filter((v) => v.approval?.status === "pending" && v.approval.ownerId === ownerId),
      recent: views.filter((v) => !(v.approval?.status === "pending" && v.approval.ownerId === ownerId)),
    };
  }

  /** What happens next, for the owner who just decided: the kept card says it. */
  async outcomeAfterDecision(ownerId: string, ticketId: string, now = new Date()): Promise<string | null> {
    return this.outcomeOrThrow(ownerId, ticketId, now).catch(() => null);
  }

  private async outcomeOrThrow(ownerId: string, ticketId: string, now: Date): Promise<string | null> {
    const em = this.em.fork();
    const t = await em.findOne(TicketSchema, ticketId.startsWith("SF-") ? { key: ticketId } : { id: ticketId });
    if (!t || approvalOf(t)?.ownerId !== ownerId) return null;
    const unit = await em.findOne(UnitSchema, scopeUnitIds(t.scope)[0]!);
    return outcomeOf(t, approvalOf(t), timeZoneOf(unit?.city ?? "Berlin"), now, { onHold: true });
  }

  private async views(
    em: EntityManager,
    tickets: Ticket[],
    units: { id: string; code: string; name?: string; city: string; building: { address: string }; manager: { name: string }; appliances: C.Appliance[] }[],
    viewer: { id: string; name: string },
    now: Date,
    stays: { unit: { id: string }; lifecycleState: string; checkInAt: Date; checkOutAt: Date }[],
  ): Promise<C.OwnerTicketView[]> {
    const viewerId = viewer.id;
    const ids = tickets.map((t) => t.id);
    const events = (
      await em.find(EventSchema, { ticketId: { $in: ids }, type: { $in: ["ticket.comment", "ticket.status_changed", "ticket.eta_set", "ticket.cost_estimated", "decision.requested", "decision.decided"] } }, { orderBy: { at: "asc" } })
    ).map((e) => e.payload);
    // The teams of these apartments' managers, and Arbio's (whose teams take what a partner has no team for).
    const managers = await em.find(UnitSchema, { id: { $in: units.map((u) => u.id) } }, { fields: ["manager"] });
    const teams = await loadTeams(em, { manager: { $in: [...new Set([...managers.map((u) => u.manager.id), "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f"])] } });
    // When a colleague last reminded the owner of that very request.
    const remindedAt = (t: Ticket) => t.ownerDecision?.remindedAt?.toISOString() ?? null;
    const caseIds = tickets.flatMap((t) => (t.case ? [t.case.id] : []));
    const cases = await em.find(CaseSchema, { id: { $in: caseIds } });
    const conversationIds = [...new Set(cases.map((c) => c.conversation.id))];
    const messages = await em.find(MessageSchema, { conversation: { $in: conversationIds }, role: "guest" }, { orderBy: MESSAGE_ORDER });
    const casesOfConversations = await em.find(CaseSchema, { conversation: { $in: conversationIds } }, { fields: ["id", "conversation", "createdAt"] });
    const photosOf = (c: (typeof cases)[number]) => {
      const others = casesOfConversations.filter((x) => x.conversation.id === c.conversation.id && x.id !== c.id);
      const from = Math.max(0, ...others.filter((x) => x.createdAt < c.createdAt).map((x) => x.createdAt.getTime()));
      const until = Math.min(Infinity, ...others.filter((x) => x.createdAt > c.createdAt).map((x) => x.createdAt.getTime()));
      return messages
        .filter((m) => m.conversation.id === c.conversation.id && m.createdAt.getTime() >= from && m.createdAt.getTime() < until)
        .flatMap((m) => m.attachments ?? []);
    };
    // Guests' names never reach the owner: in every field, the name of the guest of the ticket's own case or reservation.
    const reservationIdOf = (t: Ticket, c: (typeof cases)[number] | undefined) => c?.reservation?.id ?? (t.scope.kind === "reservation" ? t.scope.reservationId : null);
    const reservations = await em.find(ReservationSchema, {
      id: { $in: [...new Set(tickets.flatMap((t) => reservationIdOf(t, cases.find((x) => x.id === t.case?.id)) ?? []))] },
    });
    return tickets.map((t) => {
      const c = cases.find((x) => x.id === t.case?.id);
      const photos = c ? photosOf(c) : [];
      const reservationId = reservationIdOf(t, c);
      const guest = reservationId ? (reservations.find((r) => r.id === reservationId)?.guest.fullName ?? null) : null;
      const private_ = (text: string) => redact(text, [guest]);
      const unit = units.find((u) => scopeUnitIds(t.scope).includes(u.id));
      const tz = timeZoneOf(unit?.city ?? "Berlin");
      const mine = events.filter((e) => "ticketId" in e && e.ticketId === t.id);
      // The request's history is told only to the owner whose request it is (a building-wide job is seen by several owners).
      const a = approvalOf(t)?.ownerId === viewerId ? approvalOf(t) : null;
      // The current request starts after the owner's last answer on this job (earlier notes belong to that request).
      const lastAnswer = a ? mine.filter((e) => e.type === "decision.decided" && Date.parse(e.at) < Date.parse(a.requestedAt)).at(-1) : undefined;
      const since = lastAnswer ? Date.parse(lastAnswer.at) : 0;
      const earlier = a ? earlierDecisions(mine, a, tz).map(private_) : [];
      const estimate = a ? estimateOf(mine, a) : null;
      // Who is affected, without names, and the next arrival within 7 days: the ticket's
      // apartments among this owner's.
      const mineUnits = units.filter((u) => scopeUnitIds(t.scope).includes(u.id)).map((u) => u.id);
      const here = stays.filter((r) => mineUnits.includes(r.unit.id));
      const staying = here.some((r) => staysNow(r, now));
      const next = here.filter((r) => r.checkInAt > now && r.checkInAt.getTime() - now.getTime() <= 7 * DAY).sort((x, y) => x.checkInAt.getTime() - y.checkInAt.getTime())[0];
      const situation =
        a?.status === "pending" ? [staying ? "Guests are staying there now." : "Nobody is staying there right now.", ...(next ? [`The next guests arrive on ${dateAt(next.checkInAt, tz)}.`] : [])] : undefined;
      const onHold = onHoldOf(t, mine, viewerId, tz, now);
      return {
        id: t.id,
        key: t.key,
        title: private_(t.title),
        // The team's description, without the playbook's "Why:" reasoning (it can name the guest's situation).
        description: private_(t.description.split("\n\nWhy:")[0]!),
        // A building-wide job is about the building: its address, not one apartment.
        unitCode: t.scope.kind === "building" ? (units.find((u) => scopeUnitIds(t.scope).includes(u.id))?.building.address ?? "") : (units.find((u) => scopeUnitIds(t.scope).includes(u.id))?.code ?? ""),
        unitName: t.scope.kind === "building" ? null : (units.find((u) => scopeUnitIds(t.scope).includes(u.id))?.name ?? null),
        status: t.status,
        priority: t.priority,
        costEstimateEur: t.costEstimateEur ?? null,
        // Only the owner who was asked sees the request (another owner of a building job does not).
        approval: a ? { ...a, reason: private_(a.reason), note: a.note ? private_(a.note) : null, remindedAt: remindedAt(t) } : null,
        photos,
        // What people wrote about the current request for outside the team: never internal comments
        // (team notes), the system's lines, the owner's own decisions, or the request's reason said
        // again; through the strict redaction.
        notes: mine
          .filter((e): e is Extract<Ev, { type: "ticket.comment" }> => e.type === "ticket.comment")
          .filter((e) => !e.internal && (e.actor.type === "staff") && Date.parse(e.at) > since && (!a || flat(e.text) !== flat(a.reason)))
          .map((e) => ({ at: e.at, by: (e.actor as { name: string }).name, text: redact(e.text, [guest]) })),
        askedBy: a ? askedByOf(estimate) : null,
        askedByTeam: a ? askedByTeamOf(unit?.manager.name ?? "Arbio", estimate?.actor ?? null, t.team, teams) : null,
        earlier,
        timeZone: tz,
        situation,
        onHold,
        outcome: onHold ? null : outcomeOf(t, a, tz, now),
        history: historyOf(t, c?.createdAt ?? null, mine, viewerId, tz, private_),
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      };
    });
  }
}

/**
 * The owner's decisions on a job before its current request, in their words: "You declined €640
 * on Thursday at 18:36: “Too expensive.”" Each decision is paired with the request it answered,
 * both of the same owner.
 */
function earlierDecisions(events: Ev[], current: C.OwnerApproval, tz: string): string[] {
  const out: string[] = [];
  let asked: number | null = null;
  for (const e of events) {
    if (Date.parse(e.at) >= Date.parse(current.requestedAt) - 1_000) break;
    // Only this owner's requests and answers: another owner's decision is never "You …".
    if (e.type === "decision.requested") asked = e.ownerId === current.ownerId ? e.amountEur : null;
    else if (e.type === "decision.decided" && e.ownerId === current.ownerId && asked !== null) {
      const note = e.note?.trim();
      out.push(`You ${e.approved ? "approved" : "declined"} ${eur(asked)} on ${dayAt(e.at, tz)}${note ? `: “${note}”` : "."}`);
      asked = null;
    }
  }
  return out;
}

/** The estimate the current request is about. */
function estimateOf(events: Ev[], a: C.OwnerApproval): Extract<Ev, { type: "ticket.cost_estimated" }> | null {
  return ([...events].reverse().find((e) => e.type === "ticket.cost_estimated" && e.amountEur === a.amountEur && Date.parse(e.at) <= Date.parse(a.requestedAt) + 2_000) as Extract<Ev, { type: "ticket.cost_estimated" }> | undefined) ?? null;
}

/** Who gave that estimate: a person's name, else StayFix. */
function askedByOf(est: Extract<Ev, { type: "ticket.cost_estimated" }> | null): string {
  return est && (est.actor.type === "staff") ? est.actor.name : "StayFix";
}

const ownerUnitOf = (u: Unit) => ({ id: u.id, code: u.idReference, name: u.name, city: u.city, building: u.building, manager: u.manager, appliances: appliancesOfUnit(u) });

/** What Fixie may do in the apartment, for the owner's card: by group, devices only the ones it has. */
function fixieForOwner(rules: C.FixieRules): NonNullable<C.OwnerUnitView["fixie"]> {
  const has = new Set(rules.devices.map((d) => DEVICE_PERMISSION[d.kind]));
  return FIXIE_PERMISSION_GROUPS.map((g) => ({
    group: g.title,
    items: g.permissions.filter((p) => !p.startsWith("device_") || has.has(p)).map((p) => ({ label: FIXIE_PERMISSION_LABEL[p], on: rules.permissions[p].on })),
  })).filter((g) => g.items.length > 0);
}
