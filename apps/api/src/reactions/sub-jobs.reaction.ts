import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { OPEN_TICKET_STATUSES, type Actor, type DomainEvent, type TicketStatus } from "@stayfix/contracts";
import { DOMAIN_EVENT } from "../domain/event-bus.js";
import { TicketsService } from "../domain/tickets.service.js";
import { TicketSchema } from "../entities/index.js";

const system: Actor = { type: "system" };

/**
 * A parent job is on hold while a sub-job that blocks it is open ("Blocked by SF-207"), and goes
 * back to the status it had once none is. Derived from the current state of the parent and its
 * children; it writes only the parent's status, so a child's own events never come from here.
 */
@Injectable()
export class SubJobsReaction {
  private readonly log = new Logger(SubJobsReaction.name);

  constructor(
    private readonly em: EntityManager,
    private readonly tickets: TicketsService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (e.type !== "ticket.created" && e.type !== "ticket.status_changed") return;
    try {
      const em = this.em.fork();
      const child = await em.findOne(TicketSchema, e.ticketId, { fields: ["id", "parentId", "blocksParent"] });
      if (!child?.parentId || !child.blocksParent) return;
      await this.settle(child.parentId);
    } catch (err) {
      this.log.warn(`parent of ${e.ticketId} not settled: ${(err as Error).message}`);
    }
  }

  private async settle(parentId: string): Promise<void> {
    const em = this.em.fork();
    const parent = await em.findOne(TicketSchema, parentId);
    if (!parent || !OPEN_TICKET_STATUSES.includes(parent.status)) return;
    const blocking = await em.find(TicketSchema, { parentId, blocksParent: true, status: { $in: [...OPEN_TICKET_STATUSES] } }, { orderBy: { createdAt: "asc" }, fields: ["id", "key"] });
    const first = blocking[0];
    if (first && parent.status !== "blocked") {
      await this.tickets.changeStatus(parent.id, { to: "blocked", hold: { kind: "job", ticketKey: first.key } }, system);
    } else if (first && parent.hold?.kind === "job" && parent.hold.ticketId !== first.id) {
      await this.tickets.waitForOtherJob(parent.id, first.key, system);
    } else if (!first && parent.status === "blocked" && parent.hold?.kind === "job") {
      const back: TicketStatus = parent.heldFrom && parent.heldFrom !== "blocked" ? parent.heldFrom : parent.assignee ? "acknowledged" : "todo";
      await this.tickets.changeStatus(parent.id, { to: back }, system);
    }
  }
}
