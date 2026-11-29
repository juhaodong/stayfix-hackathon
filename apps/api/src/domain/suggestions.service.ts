import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { ConflictException, Injectable } from "@nestjs/common";
import { OPEN_TICKET_STATUSES, TICKET_TRANSITIONS } from "@stayfix/contracts";
import type * as C from "@stayfix/contracts";
import { CaseSchema, EventSchema, SuggestionSchema, TicketSchema, UnitSchema, type Suggestion, type Ticket } from "../entities/index.js";
import { EventBus, makeEvent, type Uow } from "./event-bus.js";
import { newId } from "./ids.js";
import { endedByMove } from "./moves.js";
import { RelocationService } from "./relocation.service.js";
import { HANDOVER_STEP, TicketsService } from "./tickets.service.js";

const OPEN_STATUS = new Set<string>(OPEN_TICKET_STATUSES);

/**
 * Events after which (some of) a case's pending suggestions no longer hold: the owner decided
 * (either way), an estimate was made or replaced, a job went into or out of blocked, was done or
 * cancelled or reopened, was taken or given back, got a time or a new one, nobody was in for its
 * visit, the guest was moved.
 * Returns the case. How much of it is withdrawn: withdrawalScope. A run that read the case before
 * any of them is not stored (changedSince). A case resolved or closed expires them (apart). Pure.
 */
export function staleningCase(e: C.DomainEvent): string | null {
  switch (e.type) {
    case "decision.decided":
    case "decision.requested":
    case "ticket.cost_estimated":
    case "ticket.assigned":
    case "ticket.eta_set":
      return e.caseId;
    case "ticket.status_changed": {
      const reopened = (e.from === "done" || e.from === "cancelled") && OPEN_STATUS.has(e.to);
      return e.to === "blocked" || e.from === "blocked" || e.to === "done" || e.to === "cancelled" || reopened ? e.caseId : null;
    }
    case "reservation.relocated":
      return e.caseId;
    case "appointment.missed":
      return e.entered ? null : e.caseId;
    default:
      return null;
  }
}

/**
 * How much of the case an event withdraws: the whole case, or only what is about one job.
 * Taking or giving back a job withdraws only suggestions about that job (taking over the chat
 * assigns the guest communication job: the move the colleague is about to use stays); a time on a
 * job withdraws those about it, and a move only when it is the job the guest waits for.
 *
 * new work for the same team written while nobody had the job the guest waits for
 * ("Call a locksmith" while nobody had "Let guest into …") was about getting someone onto it: it has
 * no ticket, so it outlived the team accepting the job with a time. When a person takes that job (an
 * assignee, not a hand-back) or gives it a time (`sameTeamWork`), new-work suggestions for its team
 * written before the job was first taken are withdrawn too (sameTeamCutoff). Never for guest
 * communication's jobs (the chat side: answering the guest assigns them), never for a job that is
 * not the guest's (not guest-facing, the hand-over).
 *
 * moving the guest withdraws only what was about the guest waiting there (`moveOnly`,
 * moveScoped): the move and other moves, and on-site work for the guest's stay in the old apartment.
 * What is about the repair, the owner (a second quote), the next guests, the apartment, or guest
 * communication's work for the guest (a refund) stays: those facts did not change with the move.
 */
export type WithdrawalScope = { caseId: string; ticketId?: string; moveIfGuestFacing?: boolean; sameTeamWork?: boolean; moveOnly?: boolean };
export function withdrawalScope(e: C.DomainEvent): WithdrawalScope | null {
  const caseId = staleningCase(e);
  if (!caseId) return null;
  const byPerson = e.actor.type === "staff";
  if (e.type === "ticket.assigned") return { caseId, ticketId: e.ticketId, ...(e.assignee && byPerson ? { sameTeamWork: true } : {}) };
  if (e.type === "ticket.eta_set") return { caseId, ticketId: e.ticketId, moveIfGuestFacing: true, ...(byPerson ? { sameTeamWork: true } : {}) };
  if (e.type === "reservation.relocated") return { caseId, moveOnly: true };
  if (e.type === "appointment.missed") return { caseId, ticketId: e.ticketId };
  return { caseId };
}

/**
 * A suggestion a move of the guest makes moot, by kind and target, never by its words:
 * another move, or new work for the guest's stay in the old apartment by a team that goes on site
 * ("bring Mei a fan heater": accepted after the move it would send someone to an empty apartment).
 * Guest communication's work for the stay (a refund, a word with the guest) still holds for the guest
 * wherever they are; what is about the repair, the owner, the next guests or the apartment stays.
 */
export function moveScoped(change: C.SuggestedChange): boolean {
  if (change.kind === "relocate") return true;
  return change.kind === "create" && change.scope === "reservation" && change.team !== "guest_communication";
}

/**
 * When a job was first taken: its first assignment to someone or its first time, from its events
 * (oldest first). New work for its team written after that is not about getting someone onto it.
 */
export function firstTakenAt(events: Pick<C.DomainEvent, "type" | "at">[]): Date | null {
  const hit = [...events]
    .sort((a, b) => a.at.localeCompare(b.at))
    .find((e) => e.type === "ticket.eta_set" || (e.type === "ticket.assigned" && !!(e as Extract<C.DomainEvent, { type: "ticket.assigned" }>).assignee));
  return hit ? new Date(hit.at) : null;
}

/** The job is the one the guest waits for, and not guest communication's chat side or the hand-over. */
export const waitedForJob = (t: Pick<Ticket, "guestFacing" | "playbookStep" | "team">) => t.guestFacing && t.playbookStep !== HANDOVER_STEP && t.team !== "guest_communication";

/** The event types staleningCase may answer for: the log is searched by these first. */
const STALENING_TYPES: C.DomainEvent["type"][] = [
  "decision.decided",
  "decision.requested",
  "ticket.cost_estimated",
  "ticket.assigned",
  "ticket.eta_set",
  "ticket.status_changed",
  "reservation.relocated",
  "appointment.missed",
  "case.status_changed",
];

/**
 * A run that read the case this long before a withdrawing event is still taken to have read the old
 * facts: an event's time is taken inside its transaction, a moment before it commits. Shorter than
 * the dispatcher's debounce, so the event that asked for the run never drops it.
 */
export const COMMIT_MARGIN_MS = 1_000;

/** Kinds nothing proposes: never shown, never accepted. */
export const RETIRED_KINDS: C.SuggestedChange["kind"][] = ["priority"];

/** Starts the comment an accepted suggestion leaves; the dispatcher agent ignores those. */
export const ACCEPTED_PREFIX = "Fixie suggested:";

const WIDTH = { reservation: 0, unit: 1, building: 2 } as const;
const isoOrNull = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export const toSuggestionDto = (s: Suggestion): C.TicketSuggestion => ({
  id: s.id,
  caseId: s.case.id,
  ticketId: s.ticket?.id ?? null,
  change: s.change,
  reason: s.reason,
  status: s.status,
  createdBy: s.createdBy,
  createdAt: s.createdAt.toISOString(),
  resolvedBy: s.resolvedBy ?? null,
  resolvedAt: isoOrNull(s.resolvedAt),
  resultTicketId: s.resultTicket?.id ?? null,
});

/** Key order doesn't survive jsonb, so compare by sorted keys. */
const canonical = (o: object) => JSON.stringify(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

/** Same change, regardless of wording. Used to avoid proposing it twice. */
const sameChange = (a: C.SuggestedChange, b: C.SuggestedChange) =>
  a.kind === "create" && b.kind === "create" ? a.team === b.team && a.title.toLowerCase() === b.title.toLowerCase() : canonical(a) === canonical(b);

/**
 * The dispatcher agent proposes ticket changes the rules don't cover; a person accepts
 * or dismisses them. Accepting runs the change through TicketsService as that person, in one
 * transaction with the decision.
 */
@Injectable()
export class SuggestionsService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly tickets: TicketsService,
    private readonly relocation: RelocationService,
  ) {}

  /**
   * Store a proposal if it still makes sense for the case as it is now. Returns null (and
   * stores nothing) when it's a no-op, not allowed, or already pending. `readAt`: when the proposer
   * read the case; nothing is stored when the facts changed since, decided here under the
   * case's lock, so a withdrawing event cannot slip in between.
   */
  async propose(
    caseId: string,
    change: C.SuggestedChange,
    reason: string,
    actor: C.Actor,
    uow?: Uow,
    readAt?: Date,
    known: { openAfterMove?: boolean } = {},
  ): Promise<C.TicketSuggestion | null> {
    // No priority suggestions: nobody sees priorities, the SLA sweep raises them by rule.
    if (RETIRED_KINDS.includes(change.kind)) return null;
    return this.bus.within(uow, async ({ em, emit }) => {
      const c = await em.findOneOrFail(CaseSchema, caseId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      // A case closed by moving the guest still has the apartment's work: suggestions about it stay possible.
      if ((c.status === "resolved" || c.status === "closed") && !(known.openAfterMove ?? (await this.openAfterMove(caseId, em)))) return null;
      if (readAt && (await this.changedSince(caseId, readAt, em))) return null;
      let ticket: Ticket | null = null;
      if (change.kind === "relocate") {
        if (!(await this.relocation.options(caseId, new Date(), em)).some((o) => o.code === change.unitCode)) return null;
      } else if (change.kind !== "create") {
        ticket = await em.findOne(TicketSchema, { key: change.ticketKey });
        if (!ticket || !this.applies(ticket, change)) return null;
        // Only tickets of this case, or open tickets touching its apartment.
        if (ticket.case?.id !== caseId && !(await this.touchesUnit(em, ticket, c.unit.id))) return null;
      }
      // Not while the same change waits for a decision, nor after a person said no to it.
      const seen = await em.find(SuggestionSchema, { case: caseId, status: { $in: ["pending", "dismissed"] } });
      if (seen.some((p) => sameChange(p.change, change))) return null;

      const s = em.create(SuggestionSchema, {
        id: newId("sug"),
        case: caseId,
        ticket: ticket?.id ?? null,
        change,
        reason,
        status: "pending",
        createdBy: actor,
        resolvedBy: null,
        resolvedAt: null,
        resultTicket: null,
      });
      await em.flush();
      emit(makeEvent("suggestion.proposed", actor, { suggestionId: s.id, caseId, ticketId: s.ticket?.id ?? null }));
      return toSuggestionDto(s);
    });
  }

  /**
   * The case's facts changed after `readAt` (minus the commit margin): the log holds an event that
   * withdraws suggestions, or closed the case. Read in the caller's transaction.
   */
  async changedSince(caseId: string, readAt: Date, em: EntityManager = this.em.fork()): Promise<boolean> {
    const rows = await em.find(EventSchema, { caseId, type: { $in: STALENING_TYPES }, at: { $gt: new Date(readAt.getTime() - COMMIT_MARGIN_MS) } }, { fields: ["payload"] });
    return rows.some((r) => {
      const e = r.payload;
      return staleningCase(e) === caseId || (e.type === "case.status_changed" && (e.to === "resolved" || e.to === "closed"));
    });
  }

  /** Accept (run the change as the person deciding) or dismiss. 409 if already decided or no longer possible. */
  async resolve(id: string, input: C.ResolveSuggestion, actor: C.Actor): Promise<C.TicketSuggestion> {
    return this.bus.run(async (uow) => {
      const { em, emit } = uow;
      const s = await em.findOneOrFail(SuggestionSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE, populate: ["case"] });
      if (s.status !== "pending") throw new ConflictException(`This suggestion was already ${s.status}`);

      if (input.decision === "accept") {
        const ticket = s.ticket ? await em.findOneOrFail(TicketSchema, s.ticket.id) : null;
        if (ticket && !this.applies(ticket, s.change)) throw new ConflictException(`${ticket.key} has changed since; this no longer applies`);
        const result = await this.apply(s, actor, uow);
        s.resultTicket = result ? em.getReference(TicketSchema, result.id) : null;
      }
      s.status = input.decision === "accept" ? "accepted" : "dismissed";
      s.resolvedBy = actor;
      s.resolvedAt = new Date();
      await em.flush();
      emit(makeEvent("suggestion.resolved", actor, { suggestionId: s.id, caseId: s.case.id, ticketId: s.ticket?.id ?? null, to: s.status }));
      return toSuggestionDto(s);
    });
  }

  /**
   * The case was closed by moving the guest and the apartment still has open work: its
   * suggestions about the repair, the owner and the next guests still hold.
   */
  async openAfterMove(caseId: string, em: EntityManager = this.em.fork()): Promise<boolean> {
    // Only what endedByMove reads: the moves and the case's status changes.
    const events = (await em.find(EventSchema, { caseId, type: { $in: ["reservation.relocated", "case.status_changed"] } }, { orderBy: { at: "asc" }, fields: ["payload"] })).map((r) => r.payload);
    if (!endedByMove(events)) return false;
    return (await em.count(TicketSchema, { case: caseId, status: { $in: [...OPEN_TICKET_STATUSES] } })) > 0;
  }

  /** Pending suggestions of a closed case are no longer worth deciding. */
  async expireForCase(caseId: string, actor: C.Actor): Promise<number> {
    return this.bus.run(async ({ em, emit }) => {
      const pending = await em.find(SuggestionSchema, { case: caseId, status: "pending" }, { lockMode: LockMode.PESSIMISTIC_WRITE });
      for (const s of pending) {
        s.status = "stale";
        s.resolvedBy = actor;
        s.resolvedAt = new Date();
        emit(makeEvent("suggestion.resolved", actor, { suggestionId: s.id, caseId, ticketId: s.ticket?.id ?? null, to: "stale" }));
      }
      await em.flush();
      return pending.length;
    });
  }

  /**
   * The facts the case's pending suggestions were written from changed (the owner decided, a
   * job was blocked or unblocked, an estimate replaced, a job done or cancelled, the guest moved):
   * withdraw every one written before that moment, whatever it is about; they were written together
   * from one reading of the case, and one that no longer holds contradicts the others. Withdrawn
   * (`stale`) is not dismissed: the dispatcher may propose it again from the case as it is now.
   */
  async withdrawBefore(caseId: string, before: Date, actor: C.Actor, scope: Omit<WithdrawalScope, "caseId"> = {}): Promise<number> {
    return this.bus.run(async ({ em, emit }) => {
      let pending = await em.find(SuggestionSchema, { case: caseId, status: "pending", createdAt: { $lte: before } }, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (scope.moveOnly) pending = pending.filter((s) => moveScoped(s.change));
      if (scope.ticketId) {
        const job = scope.moveIfGuestFacing || scope.sameTeamWork ? await em.findOne(TicketSchema, scope.ticketId) : null;
        const moveToo = !!scope.moveIfGuestFacing && !!job?.guestFacing;
        // New work for the job's team written before the job was first taken.
        const cutoff =
          scope.sameTeamWork && job && waitedForJob(job)
            ? firstTakenAt((await em.find(EventSchema, { ticketId: job.id, type: { $in: ["ticket.assigned", "ticket.eta_set"] } }, { fields: ["payload"] })).map((r) => r.payload))
            : null;
        const teamWork = (s: Suggestion) => !!cutoff && s.change.kind === "create" && s.change.team === job!.team && s.createdAt.getTime() <= cutoff.getTime();
        pending = pending.filter((s) => s.ticket?.id === scope.ticketId || (moveToo && s.change.kind === "relocate") || teamWork(s));
      }
      for (const s of pending) {
        s.status = "stale";
        s.resolvedBy = actor;
        s.resolvedAt = new Date();
        emit(makeEvent("suggestion.resolved", actor, { suggestionId: s.id, caseId, ticketId: s.ticket?.id ?? null, to: "stale" }));
      }
      await em.flush();
      return pending.length;
    });
  }

  async list(filter: { status?: C.SuggestionStatus; caseId?: string } = {}): Promise<C.SuggestionView[]> {
    const em = this.em.fork();
    const rows = await em.find(
      SuggestionSchema,
      { ...(filter.status ? { status: filter.status } : {}), ...(filter.caseId ? { case: filter.caseId } : {}) },
      { populate: ["case.unit", "ticket"], orderBy: { createdAt: "desc" }, limit: 100 },
    );
    return rows.map((s) => ({
      ...toSuggestionDto(s),
      caseSummary: s.case.summary,
      unitCode: s.case.unit.idReference,
      managerId: s.case.unit.manager.id,
      ticketKey: s.ticket?.key ?? null,
      ticketTitle: s.ticket?.title ?? null,
    }));
  }

  /** Whether the change would still do something to the ticket as it is now. */
  private applies(t: Ticket, change: C.SuggestedChange): boolean {
    switch (change.kind) {
      case "priority":
        return OPEN_TICKET_STATUSES.includes(t.status) && t.priority !== change.to;
      case "status":
        return t.status !== change.to && TICKET_TRANSITIONS[t.status].includes(change.to);
      case "widen":
        return OPEN_TICKET_STATUSES.includes(t.status) && WIDTH[change.to] > WIDTH[t.scope.kind];
      case "create":
      case "relocate":
        return true;
    }
  }

  /** Run the change as the person who accepted it. Returns the ticket it created or changed (none for a move). */
  private async apply(s: Suggestion, actor: C.Actor, uow: Uow): Promise<C.Ticket | null> {
    const change = s.change;
    const why = `${ACCEPTED_PREFIX} ${s.reason}`;
    switch (change.kind) {
      case "relocate": {
        const option = (await this.relocation.options(s.case.id, new Date(), uow.em)).find((o) => o.code === change.unitCode);
        if (!option) throw new ConflictException(`${change.unitCode} isn't free for the rest of this stay any more`);
        await this.relocation.relocate(s.case.id, { unitId: option.unitId, note: undefined }, actor, uow);
        return null;
      }
      case "priority":
        return this.tickets.changePriority(s.ticket!.id, { to: change.to, reason: why }, actor, uow);
      case "status":
        return this.tickets.changeStatus(s.ticket!.id, { to: change.to, reason: why }, actor, uow);
      case "widen":
        return this.tickets.changeScope(s.ticket!.id, { scope: await this.scope(uow.em, s.case.id, change.to), reason: why }, actor, uow);
      case "create":
        return this.tickets.create(
          {
            caseId: s.case.id,
            title: change.title,
            description: `${change.description}\n\nWhy:\n- ${s.reason}`.trim(),
            team: change.team,
            scope: await this.scope(uow.em, s.case.id, change.scope),
            priority: change.priority,
            slaMinutes: null,
            playbookStep: null,
            guestFacing: false,
          },
          actor,
          uow,
        );
    }
  }

  private async scope(em: EntityManager, caseId: string, kind: "reservation" | "unit" | "building"): Promise<C.TicketScope> {
    const c = await em.findOneOrFail(CaseSchema, caseId, { populate: ["unit.building", "reservation"] });
    // A team case has no stay: "this stay" means the apartment.
    if (kind === "reservation" && c.reservation) return { kind, reservationId: c.reservation.id, unitId: c.unit.id };
    if (kind === "reservation") return { kind: "unit", unitId: c.unit.id };
    if (kind === "unit") return { kind, unitId: c.unit.id };
    const unitIds = (await em.find(UnitSchema, { building: c.unit.building.id }, { fields: ["id"] })).map((u) => u.id);
    return { kind, buildingId: c.unit.building.id, unitIds };
  }

  private async touchesUnit(_em: EntityManager, t: Ticket, unitId: string): Promise<boolean> {
    if (!OPEN_TICKET_STATUSES.includes(t.status)) return false;
    return t.scope.kind === "building" ? t.scope.unitIds.includes(unitId) : t.scope.unitId === unitId;
  }
}
