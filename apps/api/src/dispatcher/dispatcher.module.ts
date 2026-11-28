import { Module } from "@nestjs/common";
import { AgentsModule } from "../agents/agents.module.js";
import { ReadModule } from "../read/read.module.js";
import { DispatcherAgentService } from "./dispatcher-agent.service.js";
import { SuggestionsController } from "./suggestions.controller.js";

/** Layer 3 beyond the rules: the dispatcher agent's suggestions and the endpoints to decide them. */
@Module({
  imports: [AgentsModule, ReadModule],
  providers: [DispatcherAgentService],
  controllers: [SuggestionsController],
  exports: [DispatcherAgentService],
})
export class DispatcherModule {}
