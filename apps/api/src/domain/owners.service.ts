import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import type * as C from "@stayfix/contracts";
import { fill, FALLBACK_PLAYBOOK_ID, getPlaybook } from "@stayfix/playbook";
import { CaseSchema, EventSchema, TicketSchema, UnitSchema, type Ticket } from "../entities/index.js";
import { EventBus, type Uow } from "./event-bus.js";
import { approvalOf } from "./decisions.js";
import { withNote } from "./text.js";
import { scopeUnitIds, TicketsService } from "./tickets.service.js";

const eur = (n: number) => `€${n.toLocaleString("en-GB")}`;

/** The system's note on a cost the owner need not approve ("Cost €450: within …, go ahead."); the job's room line knows it by this. */
export const COST_OK_PREFIX = "Cost €";

/**
 * Arbio manages apartments for their owners; a repair that costs more than the owner's
 * approval limit waits for their OK. The ticket is blocked meanwhile, and the owner decides in the
 * owner portal. Everything is a ticket event, so the board, the room and the timeline follow.
 */
@Injectable()
export class OwnersService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly tickets: TicketsService,
  ) {}

  /**
   * The owner of the apartment a ticket is about: the first unit of its scope (a person who opens or
   * widens a building job puts the apartment it is about first). A job a playbook opens building-wide
   * from a guest's case (a water leak) is about the case's apartment: its owner is asked, not
   * the owner of the building's first apartment.
   */
  async ownerOf(em: EntityManager, t: Ticket): Promise<C.Owner> {
    const kase = t.case && t.playbookStep ? await em.findOne(CaseSchema, t.case.id, { fields: ["unit", "playbookId", "reservation"] }) : null;
    const fromCase = !!kase?.reservation && getPlaybook(kase.playbookId)?.tickets.find((x) => x.id === t.playbookStep)?.scope === "building";
    const unit = await em.findOneOrFail(UnitSchema, fromCase ? kase!.unit.id : scopeUnitIds(t.scope)[0]!, { populate: ["owner"] });
    const o = unit.owner;
    return { id: o.id, name: o.name, email: o.email, language: o.language, approvalLimitEur: o.approvalLimitEur };
  }

  /**
   * The team says what the fix costs. Above the owner's limit: ask the owner and block the ticket
   * until they answer. Within it: note that and carry on.
   */
  async estimate(ticketId: string, input: C.EstimateCost, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.bus.within(uow, async (u) => {
      let ticket = await this.tickets.setCostEstimate(ticketId, input, actor, u);
      const t = await u.em.findOneOrFail(TicketSchema, ticket.id);
      const owner = await this.ownerOf(u.em, t);
      const prior = approvalOf(t);
      const covered = prior?.status === "approved" && prior.amountEur >= input.amountEur;
      if (input.amountEur <= owner.approvalLimitEur || covered) {
        const why = covered ? `already approved by ${owner.name}` : `within ${owner.name}'s ${eur(owner.approvalLimitEur)} limit`;
        // The system's line, not the colleague's who entered the cost (it would read as their words).
        return this.tickets.comment(ticket.id, { text: `Cost ${eur(input.amountEur)}: ${why}, go ahead.`, internal: true }, { type: "system" }, u);
      }
      // Without a note, the work by the playbook's name for it, never the raw title (it can name the guest).
      const reason = input.note?.trim() || `Estimated ${eur(input.amountEur)} for ${await this.workOf(u.em, t)}`;
      ticket = await this.tickets.askOwner(ticket.id, { ownerId: owner.id, amountEur: input.amountEur, reason, limitEur: owner.approvalLimitEur }, actor, u);
      if (OPEN_TICKET_STATUSES.includes(ticket.status) && ticket.status !== "blocked") {
        ticket = await this.tickets.changeStatus(ticket.id, { to: "blocked" }, actor, u);
        // The system writes why, not the colleague who estimated (it would read as their words).
        ticket = await this.tickets.comment(ticket.id, { text: `Waiting for ${owner.name}'s OK: ${eur(input.amountEur)} is above their ${eur(owner.approvalLimitEur)} limit.`, internal: true }, { type: "system" }, u);
      }
      return ticket;
    });
  }

  /**
   * On hold with what the fix costs (the Board's hold): the hold and the estimate in one
   * unit of work, so a job is never left on hold without the cost that should ask its owner.
   */
  async holdWithCost(ticketId: string, input: { reason?: string; hold?: C.Hold; costEur: number }, actor: C.Actor, uow?: Uow): Promise<C.Ticket> {
    return this.bus.within(uow, async (u) => {
      const held = await this.tickets.changeStatus(ticketId, { to: "blocked", reason: input.reason, ...(input.hold ? { hold: input.hold } : {}) }, actor, u);
      return this.estimate(held.id, { amountEur: input.costEur }, actor, u);
    });
  }

  /** The ticket's latest time was given before its latest move into blocked. */
  private async etaBeforeBlock(em: EntityManager, ticketId: string): Promise<boolean> {
    const block = (await em.find(EventSchema, { ticketId, type: "ticket.status_changed" }, { orderBy: { at: "desc" }, limit: 20 })).find(
      (e) => e.payload.type === "ticket.status_changed" && e.payload.to === "blocked",
    );
    const eta = await em.findOne(EventSchema, { ticketId, type: "ticket.eta_set" }, { orderBy: { at: "desc" } });
    return !!block && (!eta || eta.at.getTime() < block.at.getTime());
  }

  /** What a ticket's work is called for the owner: the playbook template's title, else the problem's. */
  private async workOf(em: EntityManager, t: Ticket): Promise<string> {
    const c = t.case ? await em.findOne(CaseSchema, t.case.id, { populate: ["unit"] }) : null;
    const playbook = c ? getPlaybook(c.playbookId) : undefined;
    const template = playbook?.tickets.find((x) => x.id === t.playbookStep);
    if (template) return fill(template.title, { unit: { code: c!.unit.idReference } });
    // A job a person added by hand: the title they gave it is what the owner is asked about.
    if (!t.playbookStep) return `“${t.title}”`;
    if (playbook && playbook.id !== FALLBACK_PLAYBOOK_ID) return playbook.title.toLowerCase();
    return "the repair";
  }

  /**
   * The owner approves or declines. Approved: the work goes on. Declined: it stays blocked, with their
   * note, which the job's assignee reads too. Either way a time given before the request is cleared
   * while the work waits for this answer: the team sets a new one.
   */
  /** `decisionId`: the ask the owner answers; refused when the job now waits on another one. */
  async decide(ticketId: string, ownerId: string, input: C.DecideApproval, actor: C.Actor, decisionId?: string): Promise<C.Ticket> {
    return this.bus.run(async (u) => {
      // Locked: whether the time is stale is decided on the row as it is when the decision is written.
      const t = await u.em.findOneOrFail(TicketSchema, ticketId.startsWith("SF-") ? { key: ticketId } : { id: ticketId }, { lockMode: LockMode.PESSIMISTIC_WRITE });
      const a = approvalOf(t);
      if (!a || a.ownerId !== ownerId) throw new ForbiddenException("This repair isn't waiting for you");
      if (a.status !== "pending") throw new ConflictException(`You already ${a.status} this`);
      if (decisionId && a.decisionId !== decisionId) throw new ConflictException("This repair now waits for your answer on a newer price.");
      const note = input.note?.trim() || null;
      // The arrival time goes only when it is stale: the work is still blocked and the time was given
      // before it went into this block. A time set during the block stays, also when the price was
      // corrected meanwhile (a new request).
      const clearEta = t.status === "blocked" && !!t.eta && (await this.etaBeforeBlock(u.em, t.id));
      let ticket = await this.tickets.answerOwner(t.id, { approved: input.approved, note }, actor, u, { clearEta });
      // The note reaches whoever does the work (the field app reads comments that are not internal); never the guest.
      if (note) ticket = await this.tickets.comment(ticket.id, { text: `The owner's note: “${note}”`, internal: false }, actor, u);
      if (input.approved) {
        if (ticket.status === "blocked") {
          // Back to where it was before it waited for the owner.
          const blocked = await u.em.findOne(EventSchema, { ticketId: t.id, type: "ticket.status_changed" }, { orderBy: { at: "desc" } });
          const before = blocked?.payload.type === "ticket.status_changed" && blocked.payload.to === "blocked" ? blocked.payload.from : null;
          const to = before && before !== "blocked" && before !== "done" && before !== "cancelled" ? before : ticket.assignee ? "acknowledged" : "todo";
          ticket = await this.tickets.changeStatus(ticket.id, { to, reason: `Owner approved ${eur(a.amountEur)}${note ? `: ${note}` : ""}` }, actor, u);
        }
      } else {
        ticket = await this.tickets.comment(ticket.id, { text: `${withNote(`Owner declined ${eur(a.amountEur)}`, note)} Find another way or talk to them.`, internal: true }, actor, u);
      }
      return ticket;
    });
  }
}
