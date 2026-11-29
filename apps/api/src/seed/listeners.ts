/**
 * The api's listeners that change state, wired by hand for seeding outside the api
 * (`pnpm db:seed`) and for tests, so a command-line seed ends where `POST /demo/reset` does:
 * guest status lines, the dispatcher's rules (and team cases closing), handovers, the jobs' team
 * lines in the room (who accepted, the ETA, the owner being asked).
 *
 * Not here: Fixie's answers in rooms (nothing in the seed mentions @Fixie) and the dispatcher agent.
 * The agent needs a model; with one, the api may add suggestions some seconds after a reset, which a
 * command-line seed does not. Without a model both end the same.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { DomainEvent } from "@stayfix/contracts";
import type { EventEmitter2 } from "@nestjs/event-emitter";
import type { CaseWorkflowService } from "../domain/case-workflow.service.js";
import type { CasesService } from "../domain/cases.service.js";
import type { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT, EventBus } from "../domain/event-bus.js";
import type { TicketsService } from "../domain/tickets.service.js";
import { DispatcherReaction } from "../reactions/dispatcher.reaction.js";
import { FollowUpTimesReaction } from "../reactions/follow-up-times.reaction.js";
import { GuestStatusReaction } from "../reactions/guest-status.reaction.js";
import { HandBackReaction } from "../reactions/hand-back.reaction.js";
import { HandoverReaction } from "../reactions/handover.reaction.js";
import { JobRoomLinesReaction } from "../reactions/job-room-lines.reaction.js";
import { JobViewService } from "../read/job-view.js";

export interface ListenerDeps {
  orm: MikroORM;
  emitter: EventEmitter2;
  conversations: ConversationsService;
  tickets: TicketsService;
  workflow: CaseWorkflowService;
  cases?: CasesService;
  bus?: EventBus;
}

/** Listen on the bus like the api does. Returns `settle`: wait until every reaction so far has run. */
export function wireDemoListeners({ orm, emitter, conversations, tickets, workflow, bus = new EventBus(emitter, orm.em) }: ListenerDeps): () => Promise<void> {
  const board = new JobViewService(orm.em, conversations);
  const listeners = [
    new GuestStatusReaction(workflow),
    new DispatcherReaction(workflow),
    new FollowUpTimesReaction(bus, tickets),
    new HandoverReaction(workflow),
    new HandBackReaction(orm.em, bus, conversations, workflow),
    new JobRoomLinesReaction(orm.em, conversations, board),
  ];
  const running: Promise<void>[] = [];
  emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void running.push(...listeners.map((l) => l.handle(e))));
  return async () => {
    for (let n = 0; n < running.length; ) {
      const batch = running.slice(n);
      n = running.length;
      await Promise.all(batch);
    }
  };
}
