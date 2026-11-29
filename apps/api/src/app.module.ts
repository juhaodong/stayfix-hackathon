import { APP_FILTER, APP_INTERCEPTOR } from "@nestjs/core";
import { MikroOrmModule } from "@mikro-orm/nestjs";
import { Module } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { AgentsModule } from "./agents/agents.module.js";
import { AssistantModule } from "./assistant/assistant.module.js";
import { CallsModule } from "./calls/calls.module.js";
import { ChatModule } from "./chat/chat.module.js";
import { CopilotModule } from "./copilot/copilot.module.js";
import { DispatcherModule } from "./dispatcher/dispatcher.module.js";
import { DecisionsModule } from "./decisions/decisions.module.js";
import { DomainModule } from "./domain/domain.module.js";
import { env } from "./env.js";
import { HealthController } from "./health.controller.js";
import { AccessModule } from "./http/access.js";
import { ApartmentsController } from "./http/apartments.controller.js";
import { FilesController } from "./http/files.controller.js";
import { AttachmentsController } from "./http/attachments.controller.js";
import { BoardController } from "./http/board.controller.js";
import { MeLocationController } from "./http/me-location.controller.js";
import { InsightsController } from "./http/insights.controller.js";
import { PeopleController } from "./http/people.controller.js";
import { KnowledgeController } from "./http/knowledge.controller.js";
import { CaseViewController } from "./http/case-view.controller.js";
import { CasesController } from "./http/cases.controller.js";
import { ReadModule } from "./read/read.module.js";
import { FloorPlansController } from "./http/floor-plans.controller.js";
import { DemoController } from "./seed/demo.controller.js";
import { DemoTechniciansService } from "./seed/demo-technicians.js";
import { SlaSweeper } from "./sla/sla.sweeper.js";
import { VisitSweeper } from "./sla/visit.sweeper.js";
import { LocationSweeper } from "./sla/location.sweeper.js";
import { UnderlaySweeper } from "./sla/underlay.sweeper.js";
import { LearningModule } from "./learning/learning.module.js";
import { OwnersController } from "./http/owners.controller.js";
import { ConversationsController } from "./http/conversations.controller.js";
import { GuestController } from "./http/guest.controller.js";
import { JobsController } from "./http/jobs.controller.js";
import { DevicesController } from "./http/devices.controller.js";
import { ApiErrorFilter } from "./http/error.filter.js";
import { IdempotencyInterceptor } from "./http/idempotency.js";
import config from "./mikro-orm.config.js";
import { ReactionsModule } from "./reactions/reactions.module.js";
import { StreamModule } from "./stream/stream.module.js";
import { TranslateModule } from "./translate/translate.module.js";

/**
 * What every HTTP request goes through: the one error body and the idempotency of changes.
 * Exported so the tests' smaller apps answer the same way.
 */
export const HTTP_GLOBALS = [
  { provide: APP_FILTER, useClass: ApiErrorFilter },
  { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
];

@Module({
  imports: [
    MikroOrmModule.forRoot(config),
    // About 10 @OnEvent listeners plus one per open SSE stream (fromEvent): not a leak.
    EventEmitterModule.forRoot({ wildcard: true, delimiter: ".", maxListeners: 200 }),
    DomainModule,
    // Who may see what: a partner manager's person sees only that manager's apartments.
    AccessModule,
    ReadModule,
    StreamModule,
    ReactionsModule,
    AgentsModule,
    TranslateModule,
    ChatModule,
    CopilotModule,
    DispatcherModule,
    AssistantModule,
    LearningModule,
    DecisionsModule,
    ...(env.gradium ? [CallsModule] : []),
  ],
  // A lookup that finds nothing answers 404, never 500: the fronts retry only what is a failure.
  // A change sent again ("Try again") with the same Idempotency-Key is answered, not done twice.
  providers: [DemoTechniciansService, SlaSweeper, LocationSweeper, UnderlaySweeper, VisitSweeper, ...HTTP_GLOBALS],
  controllers: [ApartmentsController, FilesController, FloorPlansController, OwnersController, AttachmentsController, DemoController, HealthController, MeLocationController, PeopleController, InsightsController, KnowledgeController, BoardController, JobsController, CasesController, CaseViewController, ConversationsController, GuestController, DevicesController],
})
export class AppModule {}
