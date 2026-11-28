import { Module } from "@nestjs/common";
import { ReadModule } from "../read/read.module.js";
import { AgentsService } from "./agents.service.js";

@Module({
  imports: [ReadModule],
  providers: [AgentsService],
  exports: [AgentsService],
})
export class AgentsModule {}
