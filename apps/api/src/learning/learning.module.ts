import { Module } from "@nestjs/common";
import { AgentsModule } from "../agents/agents.module.js";
import { PlaybookLearner } from "./learner.js";
import { LearningController } from "./learning.controller.js";
import { PlaybooksService } from "./playbooks.service.js";

/** Playbooks that learn from closed cases: the registry overlay, the learner, the endpoints. */
@Module({
  imports: [AgentsModule],
  providers: [PlaybooksService, PlaybookLearner],
  controllers: [LearningController],
  exports: [PlaybooksService, PlaybookLearner],
})
export class LearningModule {}
