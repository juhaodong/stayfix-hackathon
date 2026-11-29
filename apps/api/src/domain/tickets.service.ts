import { isOff } from "./stays.js";
import { roomOf } from "./room.js";
import { MONEY_LEAD_KINDS } from "./people.js";
import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { OPEN_TICKET_STATUSES, TICKET_TRANSITIONS, holdText } from "@stayfix/contracts";
import type * as C from "@stayfix/contracts";
import { AppointmentSchema, CaseSchema, ConversationSchema, DecisionSchema, EventSchema, ReservationChargeSchema, ReservationSchema, PersonSchema, TeamMemberSchema, TicketSchema, UnitSchema, type Person, type Ticket } from "../entities/index.js";
import { answerDecision, approvalOf, askDecision, withdrawDecision } from "./decisions.js";
import { FALLBACK_PLAYBOOK_ID } from "@stayfix/playbook";
import { CasesService } from "./cases.service.js";
import { euroInText } from "./money.js";
import { EventBus, makeEvent, type Uow } from "./event-bus.js";
import { newId } from "./ids.js";
import { toEventDto, toTicketDto } from "./mappers.js";
import { actorStaffId, assignablePool, colleagueNamed, loadTeams } from "./people.js";
import { routedScope, teamFor } from "./routing.js";

/** Unit ids a scope touches. Used to find tickets "about" a unit. */
export function scopeUnitIds(scope: C.TicketScope): string[] {
  switch (scope.kind) {
    case "reservation":
    case "unit":
      return [scope.unitId];
    case "building":
      return scope.unitIds;
  }
}

/** The catch-all playbook's one job: a person reads the conversation and decides the next step. */
export const CATCH_ALL_REVIEW = "human_review";

/** playbookStep of the "guest asked for a person" ticket (not a playbook template; one per case). */
export const HANDOVER_STEP = "guest_asked_for_person";

/** Work the guest waits for that someone comes to do, as the guest's group shows it in its event lines: not the hand-over, not work done in the chat. */
export const guestWork = (t: { guestFacing: boolean; playbookStep?: string | null; team: C.TeamKind }) => t.guestFacing && t.playbookStep !== HANDOVER_STEP && t.team !== "guest_communication";
/**
 * Work still open on a case: an open ticket that is not the "asked for a person" one (that is the
 * chat). The board's `closed` is a closed case with none of it left; the closing papers wait only
 * while nothing of the team's work is done yet (`workGoesOn` in documents/record.ts).
 */
export const isOpenWork = (t: { status: C.TicketStatus; playbookStep?: string | null }) => OPEN_TICKET_STATUSES.includes(t.status) && t.playbookStep !== HANDOVER_STEP;

/** The manager that runs a job's apartment (its first unit's). */
async function managerOfTicket(em: EntityManager, t: Pick<Ticket, "scope">): Promise<string | null> {
  const unitId = scopeUnitIds(t.scope)[0];
  const unit = unitId ? await em.findOne(UnitSchema, unitId, { fields: ["manager"] }) : null;
  return unit?.manager.id ?? null;
}

/** A building's job names apartments of that building; a stay's job names the stay's apartment, now or before a move. */
async function checkScope(em: EntityManager, scope: C.TicketScope): Promise<void> {
  if (scope.kind === "reservation") {
    const r = await em.findOne(ReservationSchema, scope.reservationId, { fields: ["unit"] });
    if (!r) throw new BadRequestException("A stay's job is in the stay's apartment.");
    if (r.unit.id !== scope.unitId) {
      const moves = await em.find(EventSchema, { type: "reservation.relocated", payload: { reservationId: scope.reservationId } }, { fields: ["payload"] });
      if (!moves.some((e) => e.payload.type === "reservation.relocated" && e.payload.fromUnitId === scope.unitId)) throw new BadRequestException("A stay's job is in the stay's apartment.");
    }
  }
  if (scope.kind === "building") {
    const ids = [...new Set(scope.unitIds)];
    const inBuilding = ids.length ? await em.count(UnitSchema, { id: { $in: ids }, building: scope.buildingId }) : 0;
    if (!ids.length || inBuilding !== ids.length) throw new BadRequestException("A building's job names apartments of that building.");
  }
}

/** Tickets are addressed by id (job-…) or by key (SF-123). */
export const byIdOrKey = (idOrKey: string) => (idOrKey.startsWith("SF-") ? { key: idOrKey } : { id: idOrKey });

const P1_SLA_MINUTES = 30;
const RAISE: Record<C.Priority, C.Priority | null> = { p4: "p3", p3: "p2", p2: "p1", p1: null };

/**
 * Accepted or not, not started and not on hold: the statuses in which a passed time is a missed one
 *. A job on hold is not swept: its promise is void already and the guest reads the hold line.
 */
const NOT_STARTED: C.TicketStatus[] = ["todo", "acknowledged"];
const sameTime = (a: Date | null | undefined, b: Date | null | undefined) => !!a && !!b && a.getTime() === b.getTime();
/** A job the guest waits for, with a time that has passed, and the work not started. */
const etaMissable = (t: Pick<Ticket, "guestFacing" | "eta" | "status">, now: Date) => t.guestFacing && !!t.eta && t.eta <= now && NOT_STARTED.includes(t.status);

/**
 * The time given for this job has passed and the work has not started: marked by the
 * sweeper for exactly the time it has now. The guest's line, the guest's ETA, the copilot and the
 * team lines read this, never the clock.
 */
export const etaMissed = (t: { eta?: Date | string | null; etaMissedFor?: Date | string | null; status: C.TicketStatus }): boolean =>
  sameTime(asDate(t.etaMissedFor), asDate(t.eta)) && NOT_STARTED.includes(t.status);
const asDate = (d: Date | string | null | undefined) => (d ? (typeof d === "string" ? new Date(d) : d) : null);

/**
 * The job the guest waits for, among a case's tickets: the newest guest-facing one, open or
 * done (a done one is what the guest is asked about), unless it was cancelled: then none, never an
 * older one the guest was already asked about. A case has at most one open such job (`create`
 * refuses a second). The one definition the guest's line, the sweep, the board, the papers and the
 * copilot use.
 */
export function waitedForOf<T extends { guestFacing: boolean; status: C.TicketStatus; createdAt: Date | string }>(tickets: readonly T[]): T | null {
  const at = (d: Date | string) => (typeof d === "string" ? Date.parse(d) : d.getTime());
  const newest = tickets.filter((t) => t.guestFacing).sort((a, b) => at(b.createdAt) - at(a.createdAt))[0];
  return newest && newest.status !== "cancelled" ? newest : null;
}

/**
 * The job the guest of this case waits for right now (the guest's line follows it), of a case that
 * is open and has a guest (`waitedForOf`). Null otherwise.
 */
export async function waitedFor(em: EntityManager, caseId: string): Promise<Ticket | null> {
  const c = await em.findOne(CaseSchema, caseId, { fields: ["status", "reservation"] });
  if (!c || !c.reservation || c.status === "resolved" || c.status === "closed") return null;
  return waitedForOf(await em.find(TicketSchema, { case: caseId, guestFacing: true }));
}

/** The guest's line is the "running late" one right now: their job, its time marked as missed. From state, never assumed. */
export async function guestReadsLate(em: EntityManager, ticketId: string): Promise<boolean> {
  const t = await em.findOne(TicketSchema, ticketId, { fields: ["case"] });
  if (!t?.case) return false;
  const visit = await waitedFor(em, t.case.id);
  return !!visit && visit.id === ticketId && etaMissed(visit);
}

const keys = (t: Ticket) => ({ ticketId: t.id, caseId: t.case?.id ?? null });

/** A cancelled refund payment stays cancelled: its charge went with it. The system itself may (a demo reset). */
function mayRevive(t: Ticket, actor: C.Actor) {
  if (t.status === "cancelled" && t.playbookStep?.startsWith("pay_refund:") && actor.type !== "system") {
    throw new UnprocessableEntityException(`${t.key} paid a refund that was cancelled: it does not come back.`);
  }
}

@Injectable()
export class TicketsService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly cases: CasesService,
  ) {}

  /**
   * Every ticket belongs to a case: one that comes without a case (a team found the problem)
   * opens a team case first, in the same unit of work.
   */
  /** `opts.dueAt` replaces now + SLA (a follow-up due before the next arrival). */
  async create(input: Omit<C.CreateTicket, "parentId" | "blocksParent"> & Partial<Pick<C.CreateTicket, "parentId" | "blocksParent">>, actor: C.Actor, uow?: Uow, opts: { dueAt?: Date | null } = {}): Promise<C.Ticket> {
    return this.bus.within(uow, async (u) => {
      const { em, emit } = u;
      await checkScope(em, input.scope);
      const parent = input.parentId ? await em.findOne(TicketSchema, byIdOrKey(input.parentId), { populate: ["case"] }) : null;
      if (input.parentId && !parent) throw new NotFoundException(`No job ${input.parentId}`);
      if (parent && !parent.case) throw new UnprocessableEntityException("A sub-job's parent must belong to a case.");
      if (parent?.parentId) throw new UnprocessableEntityException("A sub-job cannot have sub-jobs of its own.");
      if (parent && !OPEN_TICKET_STATUSES.includes(parent.status)) throw new UnprocessableEntityException(`${parent.key} is ${parent.status}: reopen it before adding a sub-job.`);
      if (parent && input.caseId && parent.case?.id !== input.caseId) throw new UnprocessableEntityException("A sub-job joins its parent's case.");
      const caseId =
        parent?.case?.id ??
        input.caseId ??
        (
          await this.cases.openTeam(
            { playbookId: FALLBACK_PLAYBOOK_ID, summary: input.title, unitId: scopeUnitIds(input.scope)[0] ?? "", wholeBuilding: input.scope.kind === "building" },
            actor,
            u,
          )
        ).id;
      const kase = await em.findOne(CaseSchema, caseId, { populate: ["conversation", "reservation"] });
      // Only a guest waits for a ticket: on a team case (no reservation) none is guest-facing.
      const guestFacing = input.guestFacing && !!kase?.reservation;
      // A job a person adds for the guest: one per case, and only while the guest is here.
      if (guestFacing && !input.playbookStep && (actor.type === "staff")) await this.mayWaitFor(em, kase!, null);
      // Guest-communication work opened while a colleague answers the guest is theirs from the start.
      // The conversation is read under a share lock, so a takeover running now finishes first (and
      // then sees this ticket) or waits for it.
      const answering =
        kase && input.team === "guest_communication" && input.playbookStep !== HANDOVER_STEP
          ? await em.findOne(ConversationSchema, kase.conversation.id, { lockMode: LockMode.PESSIMISTIC_READ })
          : null;
      const by: C.Actor | null =
        ((r) => (r?.assigneeId ? { type: "staff" as const, staffId: r.assigneeId, name: r.assigneeName ?? r.assigneeId } : null))(answering ? roomOf(answering) : null);
      const [{ n }] = await em.getConnection().execute<{ n: string }[]>("select nextval('ticket_key_seq') as n", [], "all", em.getTransactionContext());
      const t = em.create(TicketSchema, {
        id: newId("job"),
        key: `SF-${n}`,
        case: caseId,
        title: input.title,
        description: input.description,
        team: input.team,
        assignee: null,
        scope: input.scope,
        status: "todo",
        priority: input.priority,
        dueAt: opts.dueAt ?? (input.slaMinutes ? new Date(Date.now() + input.slaMinutes * 60_000) : null),
        slaBreachedAt: null,
        eta: null,
        etaMissedFor: null,
        playbookStep: input.playbookStep,
        guestFacing,
        handoverKind: input.playbookStep === HANDOVER_STEP ? (input.handoverKind ?? "asked_for_person") : null,
        parentId: parent?.id ?? null,
        blocksParent: !!(parent && input.blocksParent),
        department: input.team === "cleaning" ? "housekeeping" : "maintenance",
        createdBy: actor,
      });
      // The person answering takes it, when they may (a colleague of this job's manager).
      if (by?.type === "staff") {
        const pool = await this.poolFor(em, t, by);
        if (pool.has(by.staffId)) t.assignee = await em.findOneOrFail(PersonSchema, { id: by.staffId });
      }
      await em.flush();
      emit(makeEvent("ticket.created", actor, { ...keys(t), ...(t.parentId ? { parentId: t.parentId, blocksParent: t.blocksParent } : {}) }));
      if (by) emit(makeEvent("ticket.assigned", by, { ...keys(t), assignee: t.assignee?.name ?? null }));
      // A person added the job a case without a playbook needed: the catch-all's "read the
      // conversation and decide the next step" is done, by them. It is no longer work that
      // waits for anyone, on the board or in the papers.
      // Only when the added job is the one the guest waits for, and only a review nobody has or the
      // adder's own; otherwise the review stays and gets a note of what was added.
      if (kase?.playbookId === FALLBACK_PLAYBOOK_ID && !input.playbookStep && (actor.type === "staff")) {
        const review = await em.find(TicketSchema, { case: caseId, playbookStep: CATCH_ALL_REVIEW, status: { $in: ["todo", "acknowledged", "in_progress"] } });
        const me = actor.name;
        const myId = actorStaffId(actor);
        for (const r of review) {
          if (guestFacing && (!r.assignee || r.assignee.id === myId)) await this.changeStatus(r.id, { to: "done", reason: `Next step decided: “${t.title}”` }, actor, u);
          else await this.comment(r.id, { text: `${me} added “${t.title}”.`, internal: true }, actor, u);
        }
      }
      return toTicketDto(t);
    });
  }

  /**
   * Whether the guest waits for this job: turned on under the same rule as "Add a job" (one
   * job the guest waits for per case, the guest still here), off at any time. The guest's line
   * follows (GuestStatusReaction).
   */
  async setGuestFacing(id: string, input: C.SetGuestFacing, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.bus.within(uow, async (u) => {
      const t = await u.em.findOneOrFail(TicketSchema, byIdOrKey(id), { lockMode: LockMode.PESSIMISTIC_WRITE, populate: ["case", "case.reservation"] });
      if (t.guestFacing === input.guestFacing) return toTicketDto(t);
      if (input.guestFacing) {
        if (!t.case?.reservation) throw new BadRequestException(`Ticket ${t.key} belongs to a case without a guest`);
        if (!OPEN_TICKET_STATUSES.includes(t.status)) throw new BadRequestException(`Ticket ${t.key} is ${t.status}: nobody waits for it`);
        await this.mayWaitFor(u.em, t.case, t.id);
      }
      t.guestFacing = input.guestFacing;
      await u.em.flush();
      u.emit(makeEvent("ticket.guest_facing_changed", actor, { ...keys(t), guestFacing: input.guestFacing }));
      return toTicketDto(t);
    });
  }

  /**
   * The guest may wait for one more job: they are still here (not checked out, not moved),
   * and no other job is the one they wait for (`waitedForOf`: also a done one they are asked about).
   * Throws with the sentence the console shows otherwise.
   */
  private async mayWaitFor(em: EntityManager, kase: { id: string; status: C.CaseStatus; reservation?: { id: string } | null }, except: string | null): Promise<void> {
    const r = kase.reservation ? await em.findOne(ReservationSchema, kase.reservation.id, { populate: ["unit"] }) : null;
    const c = await em.findOne(CaseSchema, kase.id, { fields: ["unit", "status"] });
    const first = r?.guest.fullName.split(" ")[0] ?? "The guest";
    const left = !r || isOff(r.lifecycleState) || r.checkOutAt <= new Date() || (!!c && r.unit.id !== c.unit.id) || c?.status === "resolved" || c?.status === "closed";
    if (left) throw new BadRequestException(`${first} is no longer in the apartment: nobody waits for this job`);
    const waited = waitedForOf((await em.find(TicketSchema, { case: kase.id, guestFacing: true })).filter((x) => x.id !== except));
    if (waited) throw new BadRequestException(`${first} already waits for “${waited.title}”.`);
  }

  async get(idOrKey: string): Promise<C.Ticket> {
    return toTicketDto(await this.em.fork().findOneOrFail(TicketSchema, byIdOrKey(idOrKey)));
  }

  async list(filter: C.TicketFilter = {}): Promise<C.Ticket[]> {
    const status = filter.status === "open" ? { $in: [...OPEN_TICKET_STATUSES] } : filter.status;
    const rows = await this.em.fork().find(
      TicketSchema,
      {
        ...(filter.caseId ? { case: filter.caseId } : {}),
        ...(filter.team ? { team: filter.team } : {}),
        ...(status ? { status } : {}),
      },
      { orderBy: { createdAt: "desc" } },
    );
    // Scope is JSON; filter by unit in memory (small data, hackathon).
    const unitId = filter.unitId;
    return rows.filter((t) => !unitId || scopeUnitIds(t.scope).includes(unitId)).map(toTicketDto);
  }

  async timeline(idOrKey: string): Promise<C.DomainEvent[]> {
    const em = this.em.fork();
    const t = await em.findOneOrFail(TicketSchema, byIdOrKey(idOrKey));
    const rows = await em.find(EventSchema, { ticketId: t.id }, { orderBy: { at: "asc" } });
    return rows.map(toEventDto);
  }

  async changeStatus(id: string, input: C.ChangeTicketStatus, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    if (input.to !== "cancelled" && input.to !== "done") return this.applyStatus(id, input, actor, uow);
    return this.bus.within(uow, async (u) => {
      if (input.to === "cancelled") await this.mayCancel(id, actor, u.em);
      const out = await this.applyStatus(id, input, actor, u);
      if (input.to === "cancelled") await this.afterCancel(out, actor, u);
      await this.settleRefundCharge(out, u.em);
      return out;
    });
  }

  /**
   * The job that pays an approved refund is done or cancelled: the stay's refund charge
   * is paid, or cancelled, with it. The job's step names the refund's decision ("pay_refund:dec-…").
   */
  private async settleRefundCharge(t: C.Ticket, em: EntityManager): Promise<void> {
    const decisionId = t.playbookStep?.startsWith("pay_refund:") ? t.playbookStep.slice("pay_refund:".length) : null;
    if (!decisionId || (t.status !== "done" && t.status !== "cancelled")) return;
    const charge = await em.findOne(ReservationChargeSchema, { decisionId, kind: "refund", status: "pending" });
    if (!charge) return;
    charge.status = t.status === "done" ? "paid" : "cancelled";
    await em.flush();
  }

  /**
   * A job a person added to a case without a playbook was cancelled and nothing else is open:
   * the case is someone's again. The catch-all's "decide the next step" job comes back.
   */
  private async afterCancel(t: C.Ticket, actor: C.Actor, u: Uow): Promise<void> {
    if (!t.caseId || t.playbookStep) return;
    const kase = await u.em.findOne(CaseSchema, t.caseId, { fields: ["playbookId", "status", "reservation"] });
    if (!kase || kase.playbookId !== FALLBACK_PLAYBOOK_ID || !kase.reservation || kase.status === "resolved" || kase.status === "closed") return;
    const all = await u.em.find(TicketSchema, { case: t.caseId });
    if (all.some((x) => isOpenWork(x) && x.playbookStep !== CATCH_ALL_REVIEW)) return;
    const review = all.find((x) => x.playbookStep === CATCH_ALL_REVIEW && (x.status === "done" || x.status === "cancelled"));
    if (review) await this.reopen(review.id, { reason: `“${t.title}” was cancelled: decide the next step again`, slaMinutes: 30 }, actor, u);
  }

  /**
   * The job that pays an approved refund: only a lead of its apartment's manager cancels it, whichever
   * way the cancel comes (the console, an accepted suggestion of the dispatcher's). The system
   * itself may (a demo reset, a test's setup).
   */
  private async mayCancel(id: string, actor: C.Actor, em: EntityManager) {
    const t = await em.findOne(TicketSchema, byIdOrKey(id), { populate: ["case", "case.unit"] });
    if (!t?.playbookStep?.startsWith("pay_refund:") || actor.type === "system") return;
    const manager = t.case?.unit.manager.id;
    const lead = actor.type === "staff" && !!manager && (await em.count(TeamMemberSchema, { team: { manager, kind: { $in: [...MONEY_LEAD_KINDS] } }, person: actor.staffId, role: "lead" })) > 0;
    if (!lead) throw new ForbiddenException("Only a lead cancels the job to pay a refund");
  }

  private async applyStatus(id: string, input: C.ChangeTicketStatus, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, async (t, emit, em) => {
      const from = t.status;
      if (from === input.to) return;
      if (!TICKET_TRANSITIONS[from].includes(input.to)) {
        throw new BadRequestException(`Ticket ${t.key} can't go from ${from} to ${input.to}`);
      }
      mayRevive(t, actor);
      if (input.to === "in_progress" && actor.type !== "system") {
        const visit = await em.findOne(AppointmentSchema, { ticket: t.id }, { fields: ["status"], refresh: true });
        if (visit?.status === "missed") throw new UnprocessableEntityException("Nobody was in and the guest did not allow the key: a colleague books a new time first.");
      }
      t.status = input.to;
      // Back from done or cancelled: an old time is no promise any more (as reopen does).
      if (from === "done" || from === "cancelled") {
        t.eta = null;
        t.etaMissedFor = null;
      }
      const owner = approvalOf(t);
      if (input.hold?.kind === "owner" && actor.type !== "system") throw new UnprocessableEntityException("A job waits for the owner's OK only through a cost estimate above their limit.");
      if (from === "blocked" && owner?.status === "pending" && input.to !== "cancelled" && actor.type !== "owner" && actor.type !== "system") {
        throw new ConflictException(`${t.key} waits for the owner's OK on €${owner.amountEur}: it goes on when they answer.`);
      }
      if (from === "blocked" && OPEN_TICKET_STATUSES.includes(input.to) && t.hold?.kind === "job") {
        const waits = await em.findOne(TicketSchema, { parentId: t.id, blocksParent: true, status: { $in: [...OPEN_TICKET_STATUSES] } }, { fields: ["key"], orderBy: { createdAt: "asc" } });
        if (waits) throw new UnprocessableEntityException(`${t.key} waits for ${waits.key}: finish or cancel it first.`);
      }
      const hold = input.to === "blocked" ? await this.holdOf(input.hold, t, em) : undefined;
      t.hold = hold ?? null;
      if (input.to === "blocked") t.heldFrom = from;
      else if (from === "blocked") t.heldFrom = null;
      if (input.to !== "todo" && input.to !== "acknowledged") t.visitEndedAt = null;
      emit(makeEvent("ticket.status_changed", actor, { ...keys(t), from, to: input.to, ...(hold ? { hold } : {}) }));
      if (from === "in_progress" && input.to === "acknowledged" && t.team !== "guest_communication") {
        t.visitEndedAt = new Date();
        t.eta = null;
        t.etaMissedFor = null;
        emit(makeEvent("ticket.visit_ended", actor, { ...keys(t), note: null }));
      }
      const reason = input.reason ?? (hold ? holdText(hold) : undefined);
      if (reason) emit(makeEvent("ticket.comment", actor, { ...keys(t), text: reason, internal: true }));
    });
  }

  /** A hold on another job names a different job of the same manager by key; the id is filled in. */
  private async holdOf(hold: C.Hold | undefined, t: Ticket, em: EntityManager): Promise<C.Hold | undefined> {
    if (hold?.kind !== "job") return hold;
    const other = await em.findOne(TicketSchema, byIdOrKey(hold.ticketKey), { fields: ["id", "key", "scope"] });
    if (!other || (await managerOfTicket(em, other)) !== (await managerOfTicket(em, t))) throw new NotFoundException(`No job ${hold.ticketKey}`);
    if (other.id === t.id) throw new BadRequestException("A job cannot wait for itself");
    return { kind: "job", ticketKey: other.key, ticketId: other.id };
  }

  /** A job on hold for another job now waits for a different one (the first still open). */
  async waitForOtherJob(id: string, ticketKey: string, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, async (t, emit, em) => {
      if (t.status !== "blocked" || t.hold?.kind !== "job") return;
      const hold = await this.holdOf({ kind: "job", ticketKey }, t, em);
      t.hold = hold ?? null;
      emit(makeEvent("ticket.comment", actor, { ...keys(t), text: `Now waits for ${ticketKey}.`, internal: true }));
    });
  }

  /** The person leaves with the job still open: it stays as it is, and every surface says the visit ended. */
  async endVisit(id: string, input: C.EndVisit, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      // Put on hold on site (a part to order), then leaving: the job stays on hold and comes back accepted, not under way.
      const heldOnSite = t.status === "blocked" && t.heldFrom === "in_progress" && !t.visitEndedAt;
      if (t.status !== "in_progress" && !heldOnSite) throw new BadRequestException(`Ticket ${t.key} is ${t.status}: only a visit under way can end`);
      if (heldOnSite) t.heldFrom = "acknowledged";
      else {
        emit(makeEvent("ticket.status_changed", actor, { ...keys(t), from: t.status, to: "acknowledged" }));
        t.status = "acknowledged";
      }
      t.visitEndedAt = new Date();
      t.eta = null;
      t.etaMissedFor = null;
      emit(makeEvent("ticket.visit_ended", actor, { ...keys(t), note: input.note?.trim() || null }));
    });
  }

  /**
   * Bring a finished ticket back (the guest says it's still broken): back to To do, with a fresh
   * SLA from now, no ETA and the reason on the timeline.
   */
  /** `input.dueAt` replaces now + SLA (work due before the next arrival). */
  /** `handover`: the "asked for a person" ticket comes back for this reason, its title with it. */
  async reopen(
    id: string,
    input: { reason: string; slaMinutes: number | null; dueAt?: Date | null; cause?: "guest_not_fixed"; handover?: { kind: C.HandoverKind; title: string } },
    actor: C.Actor,
    uow?: Uow,
  ): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      if (t.status !== "done" && t.status !== "cancelled") return;
      const from = t.status;
      mayRevive(t, actor);
      if (input.handover && t.playbookStep === HANDOVER_STEP) {
        t.handoverKind = input.handover.kind;
        t.title = input.handover.title;
      }
      t.status = "todo";
      t.eta = null;
      t.etaMissedFor = null;
      t.slaBreachedAt = null;
      t.dueAt = input.dueAt ?? (input.slaMinutes ? new Date(Date.now() + input.slaMinutes * 60_000) : null);
      emit(makeEvent("ticket.status_changed", actor, { ...keys(t), from, to: "todo", ...(input.cause ? { cause: input.cause } : {}) }));
      emit(makeEvent("ticket.comment", actor, { ...keys(t), text: `Reopened: ${input.reason}`, internal: true }));
      // Still waiting for the owner's OK: it comes back on hold, never straight to work.
      if (approvalOf(t)?.status === "pending") {
        t.status = "blocked";
        t.heldFrom = "todo";
        emit(makeEvent("ticket.status_changed", { type: "system" }, { ...keys(t), from: "todo", to: "blocked" }));
      }
    });
  }

  async changePriority(id: string, input: C.ChangeTicketPriority, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      const from = t.priority;
      if (from === input.to) return;
      t.priority = input.to;
      // P1 means within half an hour, whatever the original SLA said.
      const p1Due = new Date(Date.now() + P1_SLA_MINUTES * 60_000);
      if (input.to === "p1" && (!t.dueAt || t.dueAt > p1Due)) t.dueAt = p1Due;
      emit(makeEvent("ticket.priority_changed", actor, { ...keys(t), from, to: input.to }));
      if (input.reason) emit(makeEvent("ticket.comment", actor, { ...keys(t), text: input.reason, internal: true }));
    });
  }

  async setEta(id: string, input: C.SetTicketEta, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      if (!OPEN_TICKET_STATUSES.includes(t.status)) throw new BadRequestException(`Ticket ${t.key} is ${t.status}; no ETA needed`);
      t.eta = new Date(input.eta);
      // A new time is a new promise: it can be missed again.
      t.etaMissedFor = null;
      emit(makeEvent("ticket.eta_set", actor, { ...keys(t), eta: input.eta }));
    });
  }

  /**
   * Move a job's due time (a check before the next arrival follows the repair's time). A due
   * time still to come may be missed again, so an earlier SLA miss is cleared.
   */
  async setDue(id: string, input: { dueAt: Date; reason: string }, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      if (!OPEN_TICKET_STATUSES.includes(t.status)) return;
      if (t.dueAt && Math.abs(t.dueAt.getTime() - input.dueAt.getTime()) < 60_000) return;
      t.dueAt = input.dueAt;
      if (input.dueAt.getTime() > Date.now()) t.slaBreachedAt = null;
      emit(makeEvent("ticket.due_set", actor, { ...keys(t), dueAt: input.dueAt.toISOString(), reason: input.reason }));
    });
  }

  /** Moves a planned job to another local date and time (a departure cleaning after a changed check-out). */
  async reschedule(id: string, to: C.LocalSlot, reason: string, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      if (!OPEN_TICKET_STATUSES.includes(t.status) || !t.scheduledDate) return;
      if (t.scheduledDate === to.date && t.scheduledTime === to.time) return;
      const from = { date: t.scheduledDate, time: t.scheduledTime ?? "" };
      t.scheduledDate = to.date;
      t.scheduledTime = to.time;
      emit(makeEvent("ticket.rescheduled", actor, { ...keys(t), from, to, reason }));
    });
  }

  async changeScope(id: string, input: C.ChangeTicketScope, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, async (t, emit, em) => {
      await checkScope(em, input.scope);
      const from = t.scope;
      t.scope = input.scope;
      emit(makeEvent("ticket.scope_changed", actor, { ...keys(t), from, to: input.scope, reason: input.reason }));
    });
  }

  async assign(id: string, input: C.AssignTicket, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, async (t, emit, em) => {
      // The job holds the colleague: by id (the console), or a free-text name (agents),
      // only among the people it may go to. Nobody unknown or ambiguous, nobody is created.
      const next = await this.colleagueFor(em, t, input, actor);
      if (next === undefined) return;
      if ((t.assignee?.id ?? null) === (next?.id ?? null)) return;
      // A time given while someone had the job was their promise: it goes when they are taken off
      //. A time set while nobody had it stays.
      const etaCleared = !!t.assignee && !!t.eta;
      if (etaCleared) t.eta = null;
      // Accepted (or under way) by the person who had it: passed to someone else, or given back, it is
      // to do again: nobody has accepted it now (from in progress too). The new person
      // accepts it themselves. A hold stays a hold; its acceptance went with the person.
      const from = t.status;
      const unaccept = (from === "acknowledged" || from === "in_progress") && !!t.assignee;
      t.assignee = next;
      t.visitEndedAt = null;
      emit(makeEvent("ticket.assigned", actor, { ...keys(t), assignee: next?.name ?? null, ...(etaCleared ? { etaCleared: true } : {}) }));
      if (unaccept) {
        t.status = "todo";
        emit(makeEvent("ticket.status_changed", actor, { ...keys(t), from, to: "todo" }));
      }
    });
  }

  /** Who this job may be given to by this actor (`assignablePool`). */
  private async poolFor(em: EntityManager, t: Ticket, actor: C.Actor) {
    const unitId = scopeUnitIds(t.scope)[0];
    const unit = unitId ? await em.findOne(UnitSchema, { id: unitId }, { populate: ["manager"] }) : null;
    const teams = await loadTeams(em);
    const kase = t.case ? await em.findOne(CaseSchema, { id: t.case.id }) : null;
    const owning = unit ? teamFor(teams, t.team, unit.city, unit.manager.id, routedScope(t, kase ?? undefined)) : undefined;
    return assignablePool(teams, actorStaffId(actor), unit?.manager.id ?? null, owning?.id ?? null, unit?.manager.kind === "third_party");
  }

  /**
   * The colleague `input` names, or null to take the job off whoever has it; undefined: nothing was
   * said. Refused with 422 "Who is X? Pick a colleague." when it is nobody this job may go to, or more
   * than one.
   */
  private async colleagueFor(em: EntityManager, t: Ticket, input: C.AssignTicket, actor: C.Actor): Promise<Person | null | undefined> {
    const said = input.assigneeId !== undefined ? input.assigneeId : input.assignee;
    if (said === undefined) return undefined;
    if (said === null) return null;
    const pool = await this.poolFor(em, t, actor);
    const id = input.assigneeId !== undefined ? (pool.has(said) ? said : null) : colleagueNamed(pool, said, actorStaffId(actor), "name" in actor ? actor.name : undefined);
    if (!id) throw new UnprocessableEntityException(`Who is ${said}? Pick a colleague.`);
    return em.findOneOrFail(PersonSchema, { id });
  }

  /**
   * One click: take the job (assign to them, accept it when it is to do or on hold)
   * and, with `eta`, give the time, in one transaction. The guest's line and its chat message follow
   * the end state once, not each step.
   */
  async take(id: string, input: { assignee: string; eta?: string }, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.bus.within(uow, async (u) => {
      const t = await u.em.findOneOrFail(TicketSchema, byIdOrKey(id), { lockMode: LockMode.PESSIMISTIC_WRITE });
      await this.assign(t.id, { assignee: input.assignee }, actor, u);
      if (t.status === "todo" || t.status === "blocked") await this.changeStatus(t.id, { to: "acknowledged" }, actor, u);
      return input.eta ? this.setEta(t.id, { eta: input.eta }, actor, u) : toTicketDto(t);
    });
  }

  /**
   * The "asked for a person" ticket's reason changes while it is open (the guest who waited for
   * an answer now asks for a refund). The comment says why; the title follows the kind.
   */
  async setHandoverKind(id: string, input: { kind: C.HandoverKind; title: string; reason: string }, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      if (t.playbookStep !== HANDOVER_STEP || t.handoverKind === input.kind) return;
      t.handoverKind = input.kind;
      t.title = input.title;
      t.description = /^Why: .*$/m.test(t.description) ? t.description.replace(/^Why: .*$/m, () => `Why: ${input.reason}`) : `${t.description}\n\nWhy: ${input.reason}`;
      emit(makeEvent("ticket.comment", actor, { ...keys(t), text: input.reason, internal: true, handoverKind: input.kind }));
    });
  }

  async comment(id: string, input: C.AddTicketComment, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      emit(makeEvent("ticket.comment", actor, { ...keys(t), text: input.text, internal: input.internal }));
    });
  }

  /** The team's estimate of what the fix costs (EUR). OwnersService decides whether the owner must agree. */
  async setCostEstimate(id: string, input: C.EstimateCost, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      t.costEstimateEur = input.amountEur;
      emit(makeEvent("ticket.cost_estimated", actor, { ...keys(t), amountEur: input.amountEur, note: input.note ?? null }));
    });
  }

  /**
   * Ask the owner to approve the job's cost (a decision, held by the job). OwnersService holds
   * the rules; this writes the ask and its event.
   */
  async askOwner(id: string, ask: { ownerId: string; amountEur: number; reason: string; limitEur: number }, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const t = await em.findOneOrFail(TicketSchema, byIdOrKey(id), { lockMode: LockMode.PESSIMISTIC_WRITE });
      const before = t.ownerDecision ? await em.findOne(DecisionSchema, t.ownerDecision.id, { lockMode: LockMode.PESSIMISTIC_WRITE }) : null;
      if (before?.status === "open") {
        withdrawDecision(before);
        emit(makeEvent("decision.withdrawn", actor, { decisionId: before.id, kind: before.kind, caseId: before.case?.id ?? null }));
      }
      const d = askDecision(em, {
        kind: "owner_cost",
        caseId: t.case?.id ?? null,
        ticketId: t.id,
        title: `${t.title} ${euroInText(ask.amountEur * 100)}`,
        decider: "owner",
        deciderId: ask.ownerId,
        askedBy: actor,
        askedAt: new Date(),
        limitCents: ask.limitEur * 100,
        amountCents: ask.amountEur * 100,
        reason: ask.reason,
      });
      t.ownerDecision = d;
      await em.flush();
      emit(makeEvent("decision.requested", actor, { decisionId: d.id, kind: "owner_cost", caseId: t.case?.id ?? null, ticketId: t.id, ownerId: ask.ownerId, amountEur: ask.amountEur, reason: ask.reason }));
      return toTicketDto(t);
    });
  }

  /**
   * The owner's answer on the job's open ask. `clearEta` (OwnersService decides when): the decision
   * also clears the arrival time, and its event says so.
   */
  async answerOwner(id: string, input: { approved: boolean; note: string | null }, actor: C.Actor, uow?: Uow, opts: { clearEta?: boolean } = {}): Promise<C.Ticket> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const t = await em.findOneOrFail(TicketSchema, byIdOrKey(id), { lockMode: LockMode.PESSIMISTIC_WRITE });
      const d = t.ownerDecision ? await em.findOneOrFail(DecisionSchema, t.ownerDecision.id, { lockMode: LockMode.PESSIMISTIC_WRITE }) : null;
      if (!d || d.status !== "open") throw new BadRequestException("This job does not wait for the owner");
      answerDecision(d, input.approved, input.note, actor, new Date());
      const etaCleared = !!opts.clearEta && t.eta !== null && t.eta !== undefined;
      if (etaCleared) t.eta = null;
      await em.flush();
      emit(
        makeEvent("decision.decided", actor, {
          decisionId: d.id,
          kind: "owner_cost",
          caseId: t.case?.id ?? null,
          ticketId: t.id,
          ownerId: d.deciderId ?? null,
          approved: input.approved,
          note: input.note,
          ...(etaCleared ? { etaCleared: true } : {}),
        }),
      );
      return toTicketDto(t);
    });
  }

  /** Nobody waits on this ticket any more (the guest moved): it stops driving the guest's status line. */
  async release(id: string, reason: string, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      if (!t.guestFacing) return;
      t.guestFacing = false;
      emit(makeEvent("ticket.comment", actor, { ...keys(t), text: reason, internal: true }));
    });
  }

  /**
   * The SLA was missed: record it once and raise the priority one step. Locked and idempotent, so
   * the sweeper can call it as often as it likes.
   */
  async markSlaBreached(id: string, actor: C.Actor, now = new Date(), uow?: Uow): Promise<C.Ticket> {
    return this.mutate(id, uow, (t, emit) => {
      if (t.slaBreachedAt || !t.dueAt || t.dueAt > now || !OPEN_TICKET_STATUSES.includes(t.status)) return;
      t.slaBreachedAt = now;
      emit(makeEvent("ticket.sla_breached", actor, { ...keys(t), dueAt: t.dueAt.toISOString() }));
      const raised = RAISE[t.priority];
      if (raised) {
        emit(makeEvent("ticket.priority_changed", actor, { ...keys(t), from: t.priority, to: raised }));
        emit(makeEvent("ticket.comment", actor, { ...keys(t), text: `SLA missed: raised to ${raised.toUpperCase()}`, internal: true }));
        t.priority = raised;
      }
    });
  }

  /**
   * The time on a job the guest waits for has passed and the work has not started: record
   * it once for this time and say so (`ticket.eta_missed`); the guest's line follows from the state
   * (syncGuestStatus). Locked and re-checked under the lock like markSlaBreached, so the sweeper can
   * call it as often as it likes; a new time (setEta) re-arms it.
   */
  async markEtaMissed(id: string, actor: C.Actor, now = new Date(), uow?: Uow): Promise<C.Ticket> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const t = await em.findOneOrFail(TicketSchema, byIdOrKey(id), { lockMode: LockMode.PESSIMISTIC_WRITE });
      // Only the job the guest waits for right now, of an open case (the guest's line follows it).
      const visit = t.case && etaMissable(t, now) && !sameTime(t.etaMissedFor, t.eta) ? await waitedFor(em, t.case.id) : null;
      if (visit?.id === t.id) {
        t.etaMissedFor = t.eta;
        emit(makeEvent("ticket.eta_missed", actor, { ...keys(t), eta: t.eta!.toISOString() }));
        await em.flush();
      }
      return toTicketDto(t);
    });
  }

  /** The jobs guests wait for whose time has passed with the work not started, not marked for that time yet (for the sweeper). */
  async etaMissedDue(now = new Date()): Promise<string[]> {
    const em = this.em.fork();
    const rows = await em.find(TicketSchema, { guestFacing: true, eta: { $lt: now }, status: { $in: [...NOT_STARTED] } }, { fields: ["id", "eta", "etaMissedFor", "status", "guestFacing", "case"] });
    const out: string[] = [];
    for (const t of rows) {
      if (!t.case || !etaMissable(t, now) || sameTime(t.etaMissedFor, t.eta)) continue;
      if ((await waitedFor(em, t.case.id))?.id === t.id) out.push(t.id);
    }
    return out;
  }

  /** Open tickets past their due time that haven't been marked yet (for the sweeper). */
  async overdue(now = new Date()): Promise<string[]> {
    const rows = await this.em.fork().find(
      TicketSchema,
      { dueAt: { $lt: now }, slaBreachedAt: null, status: { $in: [...OPEN_TICKET_STATUSES] } },
      { fields: ["id"] },
    );
    return rows.map((t) => t.id);
  }

  /**
   * Load with a row lock, apply, flush. Two clicks on the same ticket run one after the
   * other, so the second sees the first one's status.
   */
  private async mutate(id: string, uow: Uow | undefined, apply: (t: Ticket, emit: Uow["emit"], em: EntityManager) => void | Promise<void>): Promise<C.Ticket> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const t = await em.findOneOrFail(TicketSchema, byIdOrKey(id), { lockMode: LockMode.PESSIMISTIC_WRITE });
      await apply(t, emit, em);
      await em.flush();
      return toTicketDto(t);
    });
  }
}
