import { appliancesOfUnit } from "../domain/places.js";
import { DocumentSchema } from "../documents/document.entity.js";
import { approvalOf } from "../domain/decisions.js";
import { MESSAGE_ORDER } from "../domain/message-order.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import type * as C from "@stayfix/contracts";
import { maskNames, redact } from "../domain/privacy.js";
import { paperPrivacyProblems } from "../documents/documents.service.js";
import { loadCase } from "../documents/record.js";
import { timeZoneOf } from "../domain/time.js";
import { arrivesLater, staysNow, OFF_STATES } from "../domain/stays.js";
import { HANDOVER_STEP, scopeUnitIds } from "../domain/tickets.service.js";
import { CaseSchema, EventSchema, MessageSchema, OwnerSchema, ReservationSchema, TeamSchema, TicketSchema, UnitSchema, type Ticket, type Unit } from "../entities/index.js";
import { getPlaybook } from "@stayfix/playbook";
import { askedByTeamOf, dateAt, dayAt, historyOf, movedLine, onHoldOf, outcomeOf, warrantyOf, when } from "./owner-sentences.js";
import { loadTeams } from "../domain/people.js";

const DAY = 86_400_000;
/** A paper is the owner's to read once it was sent to them (and signed or declined since). */
const SENT_TO_OWNER = ["sent", "waiting_signature", "signed", "declined"] as const;
const sentAt = (d: { sentAt?: Date | null; createdAt: Date }) => (d.sentAt ?? d.createdAt).getTime();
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

  /** The mock sign-in's switcher: who, nothing more (no email, no approval limit: anyone can ask it). */
  async owners(): Promise<C.OwnerListItem[]> {
    const rows = await this.em.fork().find(OwnerSchema, { id: { $ne: "o_unknown" } }, { orderBy: { name: "asc" } });
    return rows.map((o) => ({ id: o.id, name: o.name }));
  }

  async overview(ownerId: string, now = new Date()): Promise<C.OwnerOverview> {
    const em = this.em.fork();
    const o = await em.findOne(OwnerSchema, ownerId);
    if (!o) throw new NotFoundException(`No owner ${ownerId}`);
    const units = await em.find(UnitSchema, { owner: ownerId }, { populate: ["building", "manager"], orderBy: { idReference: "asc" } });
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

    return {
      owner: { id: o.id, name: o.name, email: o.email, language: o.language, approvalLimitEur: o.approvalLimitEur },
      units: units.map((u) => {
        const mine = stays.filter((s) => s.unit.id === u.id);
        const occupied = mine.some((s) => staysNow(s, now));
        return {
          id: u.id,
          code: u.idReference,
          name: u.name,
          address: u.building.address,
          city: u.city,
          occupied,
          managedBy: u.manager.name,
          nextArrival: mine.find((s) => arrivesLater(s, now))?.checkInAt.toISOString() ?? null,
          timeZone: timeZoneOf(u.city),
          openIssues: tickets.filter((t) => OPEN_TICKET_STATUSES.includes(t.status) && scopeUnitIds(t.scope).includes(u.id)).length,
          note: occupied ? null : movedNote(u.id),
          open: tickets
            .filter((t) => OPEN_TICKET_STATUSES.includes(t.status) && scopeUnitIds(t.scope).includes(u.id))
            .map((t) => ({ key: t.key, title: viewOf.get(t.id)!.title, status: t.status })),
        };
      }),
      awaitingApproval: views.filter((v) => v.approval?.status === "pending" && v.approval.ownerId === ownerId),
      recent: views.filter((v) => !(v.approval?.status === "pending" && v.approval.ownerId === ownerId)),
    };
  }

  /**
   * One paper sent to this owner, read-only: the cost approval of a request made to this
   * owner (by its ref, the exact request, matched by owner id) or the incident report about their
   * apartment, once sent (and signed or declined since). Anything else — another owner's paper, a
   * paper for a guest, a supplier or the team, a draft, a dismissed one — is refused. Served as
   * written: a paper for the owner is written owner-safe and must pass the privacy check (the same
   * one a person's send must pass); one that does not is not served.
   */
  async paper(ownerId: string, docId: string): Promise<C.OwnerPaper> {
    const em = this.em.fork();
    const d = await em.findOne(DocumentSchema, docId, { populate: ["case"] });
    const refuse = () => new ForbiddenException("This paper was not sent to you");
    if (!d || !(await em.findOne(OwnerSchema, ownerId))) throw refuse();
    const mine = new Set((await em.find(UnitSchema, { owner: ownerId })).map((u) => u.id));
    const ticketId = d.kind === "cost_approval" ? d.ref.split("@")[0]! : null;
    const requests = ticketId ? (await em.find(EventSchema, { ticketId, type: "decision.requested" })).map((e) => e.payload) : [];
    if (!isForOwner(d, ownerId, mine, requests)) throw refuse();
    const rec = d.case ? await loadCase(em, d.case.id) : null;
    if (!rec || paperPrivacyProblems(d.body, rec).length) throw refuse();
    return { id: d.id, title: d.kind === "incident_report" ? "Incident report" : d.title, body: d.body };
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
    units: { id: string; code: string; city: string; building: { address: string }; manager: { name: string }; appliances: C.Appliance[] }[],
    viewer: { id: string; name: string },
    now: Date,
    stays: { unit: { id: string }; lifecycleState: string; checkInAt: Date; checkOutAt: Date }[],
  ): Promise<C.OwnerTicketView[]> {
    const viewerId = viewer.id;
    const ids = tickets.map((t) => t.id);
    const events = (
      await em.find(EventSchema, { ticketId: { $in: ids }, type: { $in: ["ticket.comment", "ticket.status_changed", "ticket.eta_set", "ticket.cost_estimated", "decision.requested", "decision.decided"] } }, { orderBy: { at: "asc" } })
    ).map((e) => e.payload);
    const caseIdsAll = [...new Set(tickets.flatMap((t) => (t.case ? [t.case.id] : [])))];
    // The case's warranty claim paper, while alive: what it says on the approval card, and once
    // sent, one line of status on its job.
    const claims = ids.length ? await em.find(DocumentSchema, { kind: "warranty_claim", ref: { $in: ids }, status: { $ne: "dismissed" } }, { orderBy: { serial: "desc" } }) : [];
    // Papers sent to this owner, matched by ids: the cost approvals of requests made to them
    // and the incident report about their apartment. Only the cases of these jobs are read.
    const myUnits = new Set(units.map((u) => u.id));
    const requestsOf = (ticketId: string) => events.filter((e) => e.type === "decision.requested" && e.ticketId === ticketId);
    const sentPapers = caseIdsAll.length
      ? (await em.find(DocumentSchema, { case: { $in: caseIdsAll }, kind: { $in: ["cost_approval", "incident_report"] }, audience: "owner", status: { $in: [...SENT_TO_OWNER] } }, { populate: ["case"], orderBy: { createdAt: "asc" } })).filter((d) =>
          isForOwner(d, viewerId, myUnits, d.kind === "cost_approval" ? requestsOf(d.ref.split("@")[0]!) : []),
        )
      : [];
    // The incident report belongs to the case's first job this owner sees (the repair it reports on).
    const firstOfCase = new Map<string, string>();
    for (const t of [...tickets].sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())) if (t.case && !firstOfCase.has(t.case.id)) firstOfCase.set(t.case.id, t.id);
    // The teams of these apartments' managers, and Arbio's (whose teams take what a partner has no team for).
    const managers = await em.find(UnitSchema, { id: { $in: units.map((u) => u.id) } }, { fields: ["manager"] });
    const teams = await loadTeams(em, { manager: { $in: [...new Set([...managers.map((u) => u.manager.id), "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f"])] } });
    // When a colleague last reminded the owner: the cost approval paper of that very request.
    const refs = tickets.flatMap((t) => (approvalOf(t) ? [`${t.id}@${approvalOf(t)!.requestedAt}`] : []));
    const approvals = refs.length ? await em.find(DocumentSchema, { kind: "cost_approval", ref: { $in: refs } }) : [];
    const remindedAt = (t: Ticket) => approvals.find((d) => approvalOf(t) && d.ref === `${t.id}@${approvalOf(t)!.requestedAt}`)?.remindedAt?.toISOString() ?? null;
    const caseIds = tickets.flatMap((t) => (t.case ? [t.case.id] : []));
    const cases = await em.find(CaseSchema, { id: { $in: caseIds } });
    const messages = await em.find(MessageSchema, { conversation: { $in: cases.map((c) => c.conversation.id) }, role: "guest" }, { orderBy: MESSAGE_ORDER });
    // Guests' names never reach the owner: in every field, the name of the guest of the ticket's own case.
    const reservations = await em.find(ReservationSchema, { id: { $in: cases.flatMap((c) => (c.reservation ? [c.reservation.id] : [])) } });
    return tickets.map((t) => {
      const c = cases.find((x) => x.id === t.case?.id);
      const photos = c ? messages.filter((m) => m.conversation.id === c.conversation.id).flatMap((m) => m.attachments ?? []) : [];
      const guest = c?.reservation ? (reservations.find((r) => r.id === c.reservation!.id)?.guest.fullName ?? null) : null;
      const private_ = (text: string) => maskNames(text, [guest]);
      const unit = units.find((u) => scopeUnitIds(t.scope).includes(u.id));
      const tz = timeZoneOf(unit?.city ?? "Berlin");
      const mine = events.filter((e) => "ticketId" in e && e.ticketId === t.id);
      // The request's history is told only to the owner whose request it is (a building-wide job is seen by several owners).
      const a = approvalOf(t)?.ownerId === viewerId ? approvalOf(t) : null;
      // The current request starts after the owner's last answer on this job (earlier notes belong to that request).
      const lastAnswer = a ? mine.filter((e) => e.type === "decision.decided" && Date.parse(e.at) < Date.parse(a.requestedAt)).at(-1) : undefined;
      const since = lastAnswer ? Date.parse(lastAnswer.at) : 0;
      const earlier = a ? earlierDecisions(mine, a, tz).map(private_) : [];
      // The warranty claim of this very job (a claim is about one repair, like the paper's own claimOn).
      const claim = claims.find((d) => d.ref === t.id);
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
        warranty: warrantyOf(claim, applianceOf(units, t, claim), tz),
        timeZone: tz,
        situation,
        onHold,
        outcome: onHold ? null : outcomeOf(t, a, tz, now),
        history: historyOf(t, c?.createdAt ?? null, mine, viewerId, tz, private_),
        papers: sentPapers
          .filter((d) => (d.kind === "cost_approval" ? d.ref.startsWith(`${t.id}@`) : !!c && d.case?.id === c.id && firstOfCase.get(c.id) === t.id))
          .sort((x, y) => sentAt(x) - sentAt(y))
          .map((d) => ({ id: d.id, title: d.kind === "incident_report" ? "Incident report" : d.title, when: when((d.signedAt ?? d.sentAt ?? d.updatedAt).toISOString(), tz) })),
        claim: claim?.status === "sent" ? `Warranty claim sent to ${claim.body.to.name}, no answer yet.` : null,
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

/**
 * Whether a paper was sent to this owner, by ids: a cost approval mirrors one request (its
 * ref is `<ticket>@<requestedAt>`), which must have been made to this owner on a job about their
 * apartment; an incident report goes to the owner of the case's apartment. Kind, audience and status
 * first: only those two kinds, for the owner, once sent.
 */
function isForOwner(
  d: { kind: string; audience: string; status: string; ref: string; case?: { unit: { id: string } } | null },
  ownerId: string,
  mine: Set<string>,
  requests: Ev[],
): boolean {
  if (d.audience !== "owner" || !(SENT_TO_OWNER as readonly string[]).includes(d.status)) return false;
  if (d.kind === "incident_report") return !!d.case && mine.has(d.case.unit.id);
  if (d.kind !== "cost_approval") return false;
  // The request this paper mirrors: the request event nearest to its `requestedAt` (written in the same
  // command, milliseconds apart); it must have been made to this owner.
  const requestedAt = Date.parse(d.ref.split("@")[1] ?? "");
  const asked = requests
    .filter((e): e is Extract<Ev, { type: "decision.requested" }> => e.type === "decision.requested")
    .map((e) => ({ e, gap: Math.abs(Date.parse(e.at) - requestedAt) }))
    .sort((x, y) => x.gap - y.gap)[0];
  return !!asked && asked.gap <= 2_000 && asked.e.ownerId === ownerId;
}

/** The appliance a warranty claim is about: the one on this job's apartment serviced by the company the claim asks. */
function applianceOf(units: { id: string; appliances: C.Appliance[] }[], t: Ticket, claim: { body: C.DocumentBody } | undefined): C.Appliance | null {
  if (!claim) return null;
  const here = units.filter((u) => scopeUnitIds(t.scope).includes(u.id)).flatMap((u) => u.appliances ?? []);
  return here.find((a) => a.servicedBy === claim.body.to.name && a.lastServicedAt) ?? null;
}

const ownerUnitOf = (u: Unit) => ({ id: u.id, code: u.idReference, city: u.city, building: u.building, manager: u.manager, appliances: appliancesOfUnit(u) });
