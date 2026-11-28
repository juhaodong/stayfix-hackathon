import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { DOMAIN_EVENT } from "../domain/event-bus.js";

export const DISPATCHER: Actor = { type: "agent", agentId: "dispatcher" };

const isDispatcher = (a: Actor) => a.type === "agent" && a.agentId === "dispatcher";

/**
 * Layer 3. When work starts or changes on a case, re-run the dispatcher's rules on the case as
 * it is now (CaseWorkflowService.dispatch). Skips its own events, so it can't loop.
 */
@Injectable()
export class DispatcherReaction {
  private readonly log = new Logger(DispatcherReaction.name);

  constructor(private readonly workflow: CaseWorkflowService) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (isDispatcher(e.actor)) return;
    if (e.type === "ticket.status_changed" && e.caseId && (e.to === "done" || e.to === "cancelled")) {
      try {
        if (await this.workflow.closeTeamCaseIfDone(e.caseId, DISPATCHER)) this.log.log(`team case ${e.caseId}: all work done, resolved`);
      } catch (err) {
        this.log.warn(`team case ${e.caseId} not closed: ${(err as Error).message}`);
      }
    }
    const caseId =
      e.type === "ticket.created" || e.type === "ticket.status_changed" ? e.caseId : e.type === "case.status_changed" && e.to === "escalated" ? e.caseId : null;
    if (!caseId) return;
    try {
      const { widened, opened } = await this.workflow.dispatch(caseId, DISPATCHER);
      if (widened.length || opened.length) this.log.log(`case ${caseId}: widened ${widened.join(", ") || "-"}, opened ${opened.map((t) => t.key).join(", ") || "-"}`);
    } catch (err) {
      this.log.warn(`dispatch failed for case ${caseId}: ${(err as Error).message}`);
    }
  }
}
