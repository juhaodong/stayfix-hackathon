import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { DomainEvent } from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { DOMAIN_EVENT } from "../domain/event-bus.js";

/**
 * When a colleague takes over a conversation or writes to the guest, the "asked for a person" tickets are answered:
 * close it as them. Reacts to conversation events and writes ticket events, so it can't loop.
 */
@Injectable()
export class HandoverReaction {
  private readonly log = new Logger(HandoverReaction.name);

  constructor(private readonly workflow: CaseWorkflowService) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    // A colleague takes over, or writes to the guest in the room (every open hand-over of the conversation).
    // An update answers nobody, and the move's message tells where to go: neither closes a hand-over
    //. A hand-over closes when a colleague writes to the guest or closes it.
    const answered =
      (e.type === "conversation.mode_changed" && e.to !== "agent") || (e.type === "message.received" && e.role === "staff" && !e.internal && e.kind !== "update" && !e.move);
    if (!answered) return;
    try {
      // A technician's words in the case's group are not the person the guest asked for.
      if (e.type === "message.received" && (await this.workflow.worksOnCase(e.conversationId, e.actor))) return;
      const closed = await this.workflow.closeHandover(e.conversationId, e.actor);
      for (const t of closed) this.log.log(`${t.key} closed: ${e.conversationId} answered by a colleague`);
    } catch (err) {
      this.log.warn(`handover ticket not closed for ${e.conversationId}: ${(err as Error).message}`);
    }
  }
}
