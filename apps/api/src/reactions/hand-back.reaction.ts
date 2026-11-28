import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { Actor, CaseStatus, DomainEvent } from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT } from "../domain/event-bus.js";
import { CaseSchema, EventSchema } from "../entities/index.js";

const system: Actor = { type: "system" };
const CLOSED: CaseStatus[] = ["resolved", "closed"];

/**
 * when a case is resolved or closed, the room goes back to Fixie, the way leaving the room
 * hands it back (CaseWorkflowService.answerGuest to "agent"). The colleagues stay members: one who
 * writes to the guest again makes Fixie step back again. Only when the conversation has no case left
 * open, and re-read from the current state (the event only says which case to look at). Reacts to
 * case events and writes conversation events, so it can't trigger itself.
 */
@Injectable()
export class HandBackReaction {
  private readonly log = new Logger(HandBackReaction.name);

  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
    private readonly workflow: CaseWorkflowService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (e.type !== "case.status_changed" || (e.to !== "resolved" && e.to !== "closed")) return;
    try {
      const em = this.em.fork();
      const c = await em.findOne(CaseSchema, e.caseId);
      if (!c || !CLOSED.includes(c.status)) return;
      const open = await em.count(CaseSchema, { conversation: c.conversation.id, status: { $nin: CLOSED } });
      if (open) return;
      const conv = await this.conversations.get(c.conversation.id);
      if (conv.mode === "agent" || !conv.reservationId) return;
      // Closed by moving the guest while their question is open (the move's message is an
      // update and answers nobody): the colleague keeps the room until they answer it.
      const visible = (await this.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role !== "system" && m.kind !== "update");
      if (visible.at(-1)?.role === "guest" && (await em.count(EventSchema, { caseId: c.id, type: "reservation.relocated" })) > 0) return;
      await this.workflow.answerGuest(conv.id, { mode: "agent", assigneeId: null }, system);
    } catch (err) {
      this.log.warn(`room not handed back for ${e.caseId}: ${(err as Error).message}`);
    }
  }
}
