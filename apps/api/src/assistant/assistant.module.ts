import { Module } from "@nestjs/common";
import { AgentsModule } from "../agents/agents.module.js";
import { ReadModule } from "../read/read.module.js";
import { AssistantController } from "./assistant.controller.js";
import { AssistantService } from "./assistant.service.js";

/** Ask Fixie in the ops console: the read-only ops assistant behind the side panel. */
@Module({
  imports: [AgentsModule, ReadModule],
  providers: [AssistantService],
  controllers: [AssistantController],
})
export class AssistantModule {}
