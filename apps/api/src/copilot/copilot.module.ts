import { Module } from "@nestjs/common";
import { AgentsModule } from "../agents/agents.module.js";
import { ReadModule } from "../read/read.module.js";
import { CopilotController } from "./copilot.controller.js";
import { CopilotService } from "./copilot.service.js";

@Module({
  imports: [AgentsModule, ReadModule],
  controllers: [CopilotController],
  providers: [CopilotService],
})
export class CopilotModule {}
