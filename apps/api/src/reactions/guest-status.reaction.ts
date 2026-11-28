import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { commitOf, DOMAIN_EVENT } from "../domain/event-bus.js";

const system: Actor = { type: "system" };
const TRIGGERS = new Set<DomainEvent["type"]>(["ticket.status_changed", "ticket.eta_set", "ticket.created", "ticket.assigned", "decision.decided", "ticket.eta_missed", "ticket.guest_facing_changed", "ticket.visit_ended"]);
// The owner's decision clears the ETA: the line stops saying the old time even when the status stays.
// A time that passed with the work not started: the line says it is running late.

/**
 * Keeps the guest's status line true while people work. The event only says *which* case to
 * look at; the line is derived from the current state (see CaseWorkflowService.syncGuestStatus),
 * so concurrent or out-of-order events can't leave it wrong. Reacts to ticket events only, so it
 * can't trigger itself.
 */
@Injectable()
export class GuestStatusReaction {
  private readonly log = new Logger(GuestStatusReaction.name);

  constructor(private readonly workflow: CaseWorkflowService) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (!TRIGGERS.has(e.type) || !("caseId" in e) || !e.caseId) return;
    try {
      await this.workflow.syncGuestStatus(e.caseId, system, commitOf(e.id));
    } catch (err) {
      this.log.warn(`guest status not synced for case ${e.caseId}: ${(err as Error).message}`);
    }
  }
}
