import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { AssistantAsker, NotAvailable, ProposedRefund } from "@stayfix/agents";
import type * as C from "@stayfix/contracts";
import { REFUND_TERMS } from "@stayfix/contracts";
import { CaseSchema, DecisionSchema, ReservationChargeSchema, ReservationSchema, TicketSchema, type Decision } from "../entities/index.js";
import { DecidersService } from "./deciders.js";
import { HANDOVER_STEP } from "./case-workflow.service.js";
import { CasesService } from "./cases.service.js";
import { ConversationsService } from "./conversations.service.js";
import { answerDecision, askDecision, REFUND_DECISION_MINUTES, toDecisionDto, withdrawDecision } from "./decisions.js";
import { EventBus, makeEvent, type Uow } from "./event-bus.js";
import { dayLabel } from "./day-label.js";
import { addWorkingDays, euroInText, suggestedRefundEur } from "./money.js";
import { actorStaffId } from "./people.js";
import { refundUndecidedSince } from "./refund-ask.js";
import { staysNow } from "./stays.js";
import { TicketsService } from "./tickets.service.js";

const FIXIE_MEMBER: C.RoomMember = { id: "fixie", name: "Fixie" };
const FIXIE: C.Actor = { type: "agent", agentId: "fixie" };

class StayChanged extends Error {
  constructor(
    readonly decisionId: string,
    readonly alreadyCents: number,
  ) {
    super("stay changed");
  }
}
const firstName = (name: string) => name.split(" ")[0]!;

/** The job that pays an approved refund names its decision. */
export const payRefundStep = (decisionId: string) => `pay_refund:${decisionId}`;
export const refundOfPayStep = (step: string | null | undefined) => (step?.startsWith("pay_refund:") ? step.slice("pay_refund:".length) : null);

/**
 * A refund is a decision on the case's stay. Anyone in the team or an agent proposes one; a
 * colleague who may give that much decides it: within the manager's limit for the stay anyone in the
 * team, above it a lead (`DecidersService`). Approved, the guest is told in the chat, the stay gets a
 * pending refund charge and Guest Communication a job to pay it.
 */
@Injectable()
export class RefundsService {
  private readonly log = new Logger(RefundsService.name);

  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly conversations: ConversationsService,
    private readonly cases: CasesService,
    private readonly tickets: TicketsService,
    private readonly deciders: DecidersService,
  ) {}

  async propose(caseId: string, input: C.ProposeRefund, actor: C.Actor, now = new Date()): Promise<C.Decision> {
    if (actor.type !== "staff" && actor.type !== "agent") throw new ForbiddenException("Only a colleague or Fixie proposes a refund");
    const c = await this.em.fork().findOne(CaseSchema, caseId, { populate: ["reservation", "unit"] });
    if (!c) throw new NotFoundException(`No case ${caseId}`);
    const r = c.reservation;
    if (!r) throw new UnprocessableEntityException("This case has no guest booking to refund.");
    const managerId = c.unit.manager.id;
    const limit = await this.deciders.refundLimitCents(managerId);
    const leads = await this.deciders.leadsOf(managerId);
    const first = firstName(r.guest.fullName);
    const decision = await this.bus.run(async (uow) => {
      await uow.em.findOneOrFail(ReservationSchema, r.id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      const open = await uow.em.findOne(DecisionSchema, { case: caseId, kind: "refund", status: "open" });
      if (open) throw new ConflictException(`A refund of ${euroInText(open.amountCents)} for ${first} already waits to be decided.`);
      const already = await this.stayRefundCents(uow.em, r.id);
      const aboveLimit = already + input.amountCents > limit;
      if (aboveLimit && !leads.length) throw new ConflictException(`Nobody leads the manager's people: a refund above ${euroInText(limit)} for this stay cannot be approved.`);
      const d = askDecision(uow.em, {
        kind: "refund",
        caseId,
        reservationId: r.id,
        title: `Refund ${euroInText(input.amountCents)} for ${first}`,
        decider: aboveLimit ? "lead" : "team",
        waitingFor: aboveLimit ? leads : [],
        askedBy: actor,
        askedAt: now,
        limitCents: limit,
        amountCents: input.amountCents,
        alreadyCents: already,
        reason: input.reason,
        facts: `${first} stays at ${c.unit.name} until ${dayLabel(r.departureDate)}.${already ? ` ${euroInText(already)} already given or waiting for this stay.` : ""}`,
        dueAt: new Date(now.getTime() + REFUND_DECISION_MINUTES * 60_000),
      });
      uow.emit(makeEvent("decision.requested", actor, { decisionId: d.id, kind: "refund", caseId, ticketId: null, ownerId: null, amountEur: input.amountCents / 100, reason: input.reason }));
      return d;
    });
    await this.takeMoneyHandover(caseId, actor, false);
    return toDecisionDto(decision);
  }

  /**
   * Fixie's proposal, asked in a case's room (or with the case open in the console): the amount given,
   * else Fixie's suggestion (a quarter of one night) kept within what the asker may approve for the stay.
   * Proposed by Fixie, for a person to approve on the case's card. Another manager's case is not found.
   */
  async proposeForAsker(input: { amountEur?: number; reason: string }, asker: AssistantAsker): Promise<ProposedRefund | NotAvailable> {
    if (!asker.conversationId) return { ok: false, reason: "Ask in the case's room: a refund belongs to a guest's stay." };
    const caseId = await this.caseForMoneyAsk(asker.conversationId);
    if (!caseId) return { ok: false, reason: "This room has no guest case to refund." };
    const c = await this.em.fork().findOneOrFail(CaseSchema, caseId, { populate: ["unit", "reservation"] });
    if (asker.managers && !asker.managers.includes(c.unit.manager.id)) return { ok: false, reason: "This case is not one you may see." };
    if (!c.reservation) return { ok: false, reason: "This case has no guest booking to refund." };
    const staff: C.Actor | null = asker.staffId ? { type: "staff", staffId: asker.staffId, name: asker.name ?? asker.staffId } : null;
    const already = await this.stayRefundCents(this.em.fork(), c.reservation.id);
    const lead = staff ? await this.deciders.isLead(staff, c.unit.manager.id) : false;
    const room = lead ? Infinity : (await this.deciders.refundLimitCents(c.unit.manager.id)) - already;
    const asked = input.amountEur !== undefined ? Math.round(input.amountEur * 100) : Math.min(suggestedRefundEur(c.unit.bedrooms) * 100, room >= 100 ? room : Infinity);
    const d = await this.propose(caseId, { amountCents: asked, reason: input.reason }, FIXIE);
    const waitsFor = d.decider === "lead" ? d.waitingFor.map((l) => l.name).join(" or ") : "anyone in the team";
    const yours = !!staff && (await this.deciders.may(staff, "refund", c.unit.manager.id, { amountCents: already + d.amountCents }));
    return { ok: true, title: d.title, amountEur: d.amountCents / 100, waitsFor, yours };
  }

  /** Whether this caller may decide this refund now: within the limit for the stay anyone in the team, above it a lead. */
  async mayDecide(d: Decision, actor: C.Actor): Promise<boolean> {
    const managerId = await this.managerOf(d);
    if (!managerId || !d.reservationId) return false;
    const others = await this.stayRefundCents(this.em.fork(), d.reservationId, d.id);
    return this.deciders.may(actor, "refund", managerId, { amountCents: others + d.amountCents });
  }

  async decide(id: string, input: C.DecideDecision, actor: C.Actor, now = new Date()): Promise<C.Decision> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a colleague decides a refund");
    const found = await this.em.fork().findOne(DecisionSchema, { id, kind: "refund" }, { populate: ["case"] });
    if (!found?.reservationId || !found.case) throw new NotFoundException(`No decision ${id}`);
    if (found.status !== "open") throw new ConflictException("This refund was decided or taken back meanwhile. Read it again.");
    const approve = input.outcome === "approve";
    if (!approve && !input.note) throw new BadRequestException("Say in one sentence why (note): the person who asked reads it");
    const managerId = await this.managerOf(found);
    const limit = managerId ? await this.deciders.refundLimitCents(managerId) : 0;
    const reservationId = found.reservationId;
    const caseId = found.case.id;
    const decided = await this.bus.run(async (uow) => {
      await uow.em.findOneOrFail(ReservationSchema, reservationId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      const d = await uow.em.findOneOrFail(DecisionSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (d.status !== "open") throw new ConflictException("This refund was decided or taken back meanwhile. Read it again.");
      if (approve) {
        const others = await this.stayRefundCents(uow.em, reservationId, d.id);
        if (d.alreadyCents !== null && d.alreadyCents !== undefined && others !== d.alreadyCents) throw new StayChanged(d.id, others);
        const amount = input.amountCents ?? d.amountCents;
        if (!managerId || !(await this.deciders.may(actor, "refund", managerId, { amountCents: others + amount })))
          throw new ForbiddenException(`Above ${euroInText(limit)} for this stay only a lead of Guest Experience or FinOps approves a refund.`);
        if (amount !== d.amountCents) {
          d.amountCents = amount;
          d.title = d.title.replace(/^Refund \S+/, `Refund ${euroInText(amount)}`);
        }
      } else if (!managerId || !(await this.deciders.may(actor, "refund", managerId, { amountCents: d.amountCents }))) {
        throw new ForbiddenException(`Only a lead of Guest Experience or FinOps decides a refund above ${euroInText(limit)}.`);
      }
      answerDecision(d, approve, input.note ?? null, actor, now);
      uow.emit(makeEvent("decision.decided", actor, { decisionId: d.id, kind: "refund", caseId, ticketId: null, ownerId: null, approved: approve, note: input.note ?? null }));
      if (approve) {
        uow.em.create(ReservationChargeSchema, { id: `chg-${d.id.slice(4)}`, reservation: reservationId, kind: "refund", title: "Refund", amountCents: d.amountCents, status: "pending", decisionId: d.id, at: now });
        await this.openPayJob(d, caseId, actor, now, uow);
      }
      return d;
    }).catch(async (err: unknown) => {
      if (!(err instanceof StayChanged)) throw err;
      // What the decider read is out of date: the row says the stay as it is now, and they read it again.
      await this.em.fork().nativeUpdate(DecisionSchema, { id: err.decisionId }, { alreadyCents: err.alreadyCents });
      throw new ConflictException({ statusCode: 409, message: `This stay's refunds changed meanwhile: ${euroInText(err.alreadyCents)} given or waiting besides this one. Read it again.`, reread: true });
    });
    await this.afterDecision(decided, caseId, actor, now);
    return toDecisionDto(decided);
  }

  /** The person who asked, or a colleague who may decide it, takes an open refund back. */
  async withdraw(id: string, actor: C.Actor): Promise<C.Decision> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a colleague takes a refund back");
    const found = await this.em.fork().findOne(DecisionSchema, { id, kind: "refund" });
    if (!found) throw new NotFoundException(`No decision ${id}`);
    const asker = found.askedBy.type === "staff" && found.askedBy.staffId === actor.staffId;
    if (!asker && !(await this.mayDecide(found, actor))) throw new ForbiddenException("Only the person who asked or someone who may decide it takes a refund back");
    const d = await this.bus.run(async (uow) => {
      const row = await uow.em.findOneOrFail(DecisionSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (row.status !== "open") throw new ConflictException("This refund was decided or taken back meanwhile. Read it again.");
      withdrawDecision(row);
      uow.emit(makeEvent("decision.withdrawn", actor, { decisionId: row.id, kind: "refund", caseId: row.case?.id ?? null }));
      return row;
    });
    return toDecisionDto(d);
  }

  /**
   * "No refund" or "Not a refund request" for the guest's money request: any open refund of the
   * case is taken back, so nothing can be approved afterwards. The colleague sends their sentence to
   * the guest themselves.
   */
  async settleRefundRequest(caseId: string, input: C.SettleRefundRequest, actor: C.Actor): Promise<void> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a colleague decides on a refund");
    const c = await this.em.fork().findOne(CaseSchema, caseId);
    if (!c) throw new NotFoundException(`No case ${caseId}`);
    await this.bus.run(async (uow) => {
      for (const d of await uow.em.find(DecisionSchema, { case: caseId, kind: "refund", status: "open" }, { lockMode: LockMode.PESSIMISTIC_WRITE })) {
        withdrawDecision(d);
        uow.emit(makeEvent("decision.withdrawn", actor, { decisionId: d.id, kind: "refund", caseId }));
      }
    });
    if (input.decision === "not_a_request") {
      const said = (await this.conversations.messages(c.conversation.id, { includeInternal: false })).filter((m) => m.role === "guest").at(-1)?.text ?? "";
      const words = said.length > 120 ? `${said.slice(0, 117).trimEnd()}…` : said;
      await this.conversations.post(c.conversation.id, { role: "system", text: `${firstName(actor.name)}: not a refund request${words ? ` — “${words}”` : ""}`, audience: "team" }, actor);
    }
    await this.cases.settleRefundRequest(caseId, input.decision, input.decision === "no_refund" ? input.text : "", actor);
    await this.takeMoneyHandover(caseId, actor, true);
  }

  /**
   * Where a guest's money ask belongs while a colleague answers: the open case; else the latest
   * case of the conversation while its refund is undecided or the guest is still staying. Null: none.
   */
  async caseForMoneyAsk(conversationId: string): Promise<string | null> {
    const open = await this.cases.openCaseOf(conversationId);
    if (open) return open.id;
    const latest = await this.cases.latestCaseOf(conversationId);
    if (!latest) return null;
    if (await this.refundUndecided(latest.id)) return latest.id;
    const c = await this.em.fork().findOne(CaseSchema, latest.id, { populate: ["reservation"] });
    return !!c?.reservation && staysNow(c.reservation, new Date()) ? latest.id : null;
  }

  /** Why a case cannot be closed yet: its guest's refund is not decided. Null when it can. */
  async refundUndecided(caseId: string): Promise<string | null> {
    const em = this.em.fork();
    const c = await em.findOne(CaseSchema, caseId, { populate: ["reservation"] });
    if (!c?.reservation) return null;
    return (await refundUndecidedSince(em, caseId)) ? `${firstName(c.reservation.guest.fullName)}'s refund is not decided yet.` : null;
  }

  /** The case's refunds, newest first. */
  async ofCase(caseId: string): Promise<C.Decision[]> {
    return (await this.em.fork().find(DecisionSchema, { case: caseId, kind: "refund" }, { orderBy: { askedAt: "desc" } })).map(toDecisionDto);
  }

  /** Each refund as this viewer reads it: whether they may decide it now, whether they lead, their limit, the stay's other refunds. */
  async forViewer(refunds: C.Decision[], viewer: C.Actor): Promise<C.Decision[]> {
    const em = this.em.fork();
    const out: C.Decision[] = [];
    for (const r of refunds) {
      const row = await em.findOne(DecisionSchema, r.id);
      const managerId = row ? await this.managerOf(row) : null;
      if (!row?.reservationId || !managerId) {
        out.push(r);
        continue;
      }
      const alreadyCents = await this.stayRefundCents(em, row.reservationId, row.id);
      const lead = await this.deciders.isLead(viewer, managerId);
      const limitCents = lead ? null : await this.deciders.refundLimitCents(managerId);
      const you = r.status === "open" && (await this.deciders.may(viewer, "refund", managerId, { amountCents: alreadyCents + r.amountCents }));
      out.push({ ...r, decide: { you, lead, limitCents, alreadyCents } });
    }
    return out;
  }

  /** What the stay has given or has waiting, apart from `exceptId`. */
  private async stayRefundCents(em: EntityManager, reservationId: string, exceptId?: string): Promise<number> {
    const rows = await em.find(DecisionSchema, { reservationId, kind: "refund", $or: [{ status: "open" }, { status: "decided", outcome: "approved" }], ...(exceptId ? { id: { $ne: exceptId } } : {}) }, { fields: ["amountCents"] });
    return rows.reduce((n, d) => n + d.amountCents, 0);
  }

  private async managerOf(d: Decision): Promise<string | null> {
    if (!d.case) return null;
    const c = await this.em.fork().findOne(CaseSchema, d.case.id, { populate: ["unit"] });
    return c?.unit.manager.id ?? null;
  }

  private async openPayJob(d: Decision, caseId: string, actor: C.Actor, now: Date, uow: Uow): Promise<void> {
    const r = await uow.em.findOneOrFail(ReservationSchema, d.reservationId!, { populate: ["unit"] });
    const due = addWorkingDays(now, REFUND_TERMS.workingDays);
    const first = firstName(r.guest.fullName);
    await this.tickets.create(
      {
        caseId,
        title: `Pay refund ${euroInText(d.amountCents)} to ${first} (${r.unit.name})`,
        description: `To ${REFUND_TERMS.paidTo(first)} (booking ${r.externalId}), within ${REFUND_TERMS.workingDays} working days. ${d.reason}`,
        team: "guest_communication",
        scope: { kind: "reservation", reservationId: r.id, unitId: r.unit.id },
        priority: "p3",
        slaMinutes: Math.max(1, Math.round((due.getTime() - now.getTime()) / 60_000)),
        playbookStep: payRefundStep(d.id),
        guestFacing: false,
      },
      actor,
      uow,
    );
  }

  /** The guest hears an approved refund from Fixie; the asker reads a declined one as a team note. The decision stands either way. */
  private async afterDecision(d: Decision, caseId: string, actor: C.Actor & { type: "staff" }, _now: Date): Promise<void> {
    try {
      const c = await this.em.fork().findOneOrFail(CaseSchema, caseId, { populate: ["reservation"] });
      const first = c.reservation ? firstName(c.reservation.guest.fullName) : "the guest";
      if (d.outcome === "approved") {
        const text = `${first}, we are refunding ${euroInText(d.amountCents)} to the card you booked with. It reaches you within ${REFUND_TERMS.workingDays} working days.`;
        await this.conversations.post(c.conversation.id, { role: "agent", text, audience: "everyone", author: FIXIE_MEMBER }, actor);
        await this.takeMoneyHandover(caseId, actor, true);
      } else {
        await this.conversations.post(c.conversation.id, { role: "system", text: `${firstName(actor.name)} declined the refund of ${euroInText(d.amountCents)} for ${first}: “${d.note ?? ""}”`, audience: "team" }, actor);
      }
    } catch (err) {
      this.log.warn(`after the refund ${d.id}: ${(err as Error).message}`);
    }
  }

  /**
   * Whoever proposes or decides the refund has the money hand-over: it is assigned to them and, once
   * the refund is decided, marked done. A hand-over called for another reason stays as it is.
   */
  private async takeMoneyHandover(caseId: string, actor: C.Actor, done: boolean): Promise<void> {
    if (actor.type !== "staff") return;
    try {
      const t = await this.em.fork().findOne(TicketSchema, { case: caseId, playbookStep: HANDOVER_STEP, handoverKind: "money", status: { $in: ["todo", "acknowledged", "in_progress", "blocked"] } });
      if (!t) return;
      if (!t.assignee) await this.tickets.assign(t.id, { assigneeId: actorStaffId(actor) }, actor);
      if (done) await this.tickets.changeStatus(t.id, { to: "done", reason: "The refund was decided" }, actor);
    } catch (err) {
      this.log.warn(`money hand-over of ${caseId}: ${(err as Error).message}`);
    }
  }
}
