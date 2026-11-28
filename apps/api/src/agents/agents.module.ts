import { Module } from "@nestjs/common";
import { ReadModule } from "../read/read.module.js";
import { AgentsService } from "./agents.service.js";
import { OutsideWorldService } from "./outside-world.service.js";

@Module({
  imports: [ReadModule],
  providers: [AgentsService, OutsideWorldService],
  exports: [AgentsService, OutsideWorldService],
})
export class AgentsModule {}
