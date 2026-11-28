import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { EntityManager } from "@mikro-orm/postgresql";
import { afterTurn } from "../chat/turns.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT } from "../domain/event-bus.js";
import { TicketsService } from "../domain/tickets.service.js";
import { movedSay, type Say } from "../domain/visits/lines.js";
import { VisitsService } from "../domain/visits/visits.service.js";
import { AppointmentSchema } from "../entities/index.js";

const system: Actor = { type: "system" };
/** Fixie's lines about a visit come from the concierge: the room shows them as Fixie's. */
export const VISIT_FIXIE: Actor = { type: "agent", agentId: "concierge" };
const saidByConcierge = (a: Actor) => a.type === "agent" && a.agentId === "concierge";

/**
 * Visits, from the record: Fixie tells the guest what someone other than the concierge did (the
 * times offered, a booking, the reminder, nobody in); a job done or cancelled ends its visit; a guest
 * who moved is told once that a visit they knew of no longer concerns them. It answers its own
 * events only by posting a message or a team note, so it cannot loop.
 */
@Injectable()
export class VisitReaction {
  private readonly log = new Logger(VisitReaction.name);

  constructor(
    private readonly em: EntityManager,
    private readonly visits: VisitsService,
    private readonly conversations: ConversationsService,
    private readonly tickets: TicketsService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    try {
      await this.react(e);
    } catch (err) {
      this.log.warn(`visit after ${e.type}: ${(err as Error).message}`);
    }
  }

  private async react(e: DomainEvent): Promise<void> {
    switch (e.type) {
      case "ticket.status_changed":
        return this.visits.settle(e.ticketId, e.to, system);
      case "reservation.relocated":
        if (!e.caseId) return;
        for (const a of await this.em.fork().find(AppointmentSchema, { case: e.caseId, status: { $in: ["offered", "booked", "missed"] } })) {
          const told = await this.visits.guestMoved(a.ticket.id, system);
          if (told && e.conversationId) await this.post(e.conversationId, movedSay(told), e.id);
        }
        return;
      case "appointment.missed": {
        if (e.entered) return this.say(e);
        const to = await this.visits.conversationOf(e.ticketId);
        const line = to ? await this.visits.afterMissed(e.ticketId, system) : null;
        if (to && line) await this.post(to, line, e.id);
        return;
      }
      case "appointment.reminded":
        await this.tickets.comment(e.ticketId, { text: "Reminder sent for the visit.", internal: true }, system);
        if (!saidByConcierge(e.actor)) await this.say(e);
        return;
      case "appointment.offered":
      case "appointment.booked":
        if (!saidByConcierge(e.actor)) await this.say(e);
        return;
      default:
        return;
    }
  }

  private async say(e: DomainEvent & { ticketId: string }) {
    const to = await this.visits.conversationOf(e.ticketId);
    if (!to) return;
    await afterTurn(to);
    const line = await this.visits.sayFor(e);
    if (line) await this.post(to, line, e.id);
  }

  private async post(conversationId: string, line: Say, cause: string) {
    await this.conversations.post(conversationId, { role: "agent", text: line.text, audience: "everyone", ruleLine: true, filledValues: line.values, cause, ...(line.replies ? { replies: line.replies } : {}) }, VISIT_FIXIE);
  }
}
