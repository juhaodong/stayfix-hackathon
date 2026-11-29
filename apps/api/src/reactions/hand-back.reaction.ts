import { EntityManager, LockMode } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { Actor, CaseStatus, DomainEvent } from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT, EventBus } from "../domain/event-bus.js";
import { CaseSchema, ConversationSchema, EventSchema } from "../entities/index.js";

const system: Actor = { type: "system" };
const CLOSED: CaseStatus[] = ["resolved", "closed"];

/**
 * when a case is resolved or closed, the room goes back to Fixie, the way leaving the room
 * hands it back (CaseWorkflowService.answerGuest to "agent"). The colleagues stay members: one who
 * writes to the guest again makes Fixie step back again. Only when the conversation has no case left
 * open, re-read under the conversation's lock (the event only says which case to look at). Reacts to
 * case events and writes conversation events, so it can't trigger itself.
 */
@Injectable()
export class HandBackReaction {
  private readonly log = new Logger(HandBackReaction.name);

  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly conversations: ConversationsService,
    private readonly workflow: CaseWorkflowService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (e.type !== "case.status_changed" || (e.to !== "resolved" && e.to !== "closed")) return;
    try {
      const c = await this.em.fork().findOne(CaseSchema, e.caseId, { fields: ["id", "conversation"] });
      if (!c) return;
      await this.bus.run(async (uow) => {
        const conv = await uow.em.findOne(ConversationSchema, c.conversation.id, { lockMode: LockMode.PESSIMISTIC_WRITE });
        if (!conv || conv.mode === "agent" || !conv.reservation) return;
        const now = await uow.em.findOne(CaseSchema, c.id, { fields: ["id", "status"] });
        if (!now || !CLOSED.includes(now.status)) return;
        if (await uow.em.count(CaseSchema, { conversation: conv.id, status: { $nin: CLOSED } })) return;
        // Closed by moving the guest while their question is open (the move's message is an
        // update and answers nobody): the colleague keeps the room until they answer it.
        const visible = (await this.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role !== "system" && m.kind !== "update");
        if (visible.at(-1)?.role === "guest" && (await uow.em.count(EventSchema, { caseId: c.id, type: "reservation.relocated" })) > 0) return;
        await this.workflow.answerGuest(conv.id, { mode: "agent", assigneeId: null }, system, uow);
      });
    } catch (err) {
      this.log.warn(`room not handed back for ${e.caseId}: ${(err as Error).message}`);
    }
  }
}
