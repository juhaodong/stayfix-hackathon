import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { OPEN_TICKET_STATUSES, type Actor, type DomainEvent, type TicketStatus } from "@stayfix/contracts";
import { DOMAIN_EVENT, EventBus } from "../domain/event-bus.js";
import { TicketsService } from "../domain/tickets.service.js";
import { TicketSchema } from "../entities/index.js";

const system: Actor = { type: "system" };

/**
 * A parent job is on hold while a sub-job that blocks it is open ("Blocked by SF-207"), and goes
 * back to the status it had once none is. Derived from the parent and its children, read under the
 * parent's row lock in one transaction; it writes only the parent, and only a hold that names one of
 * its own sub-jobs.
 */
@Injectable()
export class SubJobsReaction {
  private readonly log = new Logger(SubJobsReaction.name);

  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly tickets: TicketsService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (e.type !== "ticket.created" && e.type !== "ticket.status_changed") return;
    try {
      const em = this.em.fork();
      const t = await em.findOne(TicketSchema, e.ticketId, { fields: ["id", "parentId", "blocksParent"] });
      if (!t) return;
      if (t.parentId && t.blocksParent) await this.settle(t.parentId);
      // The job itself moved (reopened, resumed): it is a parent again while a blocking sub-job is open.
      if (e.type === "ticket.status_changed" && e.actor.type !== "system" && (await em.count(TicketSchema, { parentId: t.id, blocksParent: true })) > 0) await this.settle(t.id);
    } catch (err) {
      this.log.warn(`parent of ${e.ticketId} not settled: ${(err as Error).message}`);
    }
  }

  private async settle(parentId: string): Promise<void> {
    await this.bus.run(async (u) => {
      const parent = await u.em.findOne(TicketSchema, parentId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!parent || !OPEN_TICKET_STATUSES.includes(parent.status)) return;
      const children = await u.em.find(TicketSchema, { parentId, blocksParent: true }, { orderBy: { createdAt: "asc" }, fields: ["id", "key", "status"] });
      const first = children.find((c) => OPEN_TICKET_STATUSES.includes(c.status));
      const heldByChild = parent.hold?.kind === "job" && children.some((c) => c.id === (parent.hold as { ticketId?: string }).ticketId);
      if (first && parent.status !== "blocked") {
        await this.tickets.changeStatus(parent.id, { to: "blocked", hold: { kind: "job", ticketKey: first.key } }, system, u);
      } else if (first && heldByChild && parent.hold?.kind === "job" && parent.hold.ticketId !== first.id) {
        await this.tickets.waitForOtherJob(parent.id, first.key, system, u);
      } else if (!first && parent.status === "blocked" && heldByChild) {
        const back: TicketStatus = parent.heldFrom && parent.heldFrom !== "blocked" ? parent.heldFrom : parent.assignee ? "acknowledged" : "todo";
        await this.tickets.changeStatus(parent.id, { to: back }, system, u);
      }
    });
  }
}
