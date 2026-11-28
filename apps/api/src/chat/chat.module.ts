import { Module } from "@nestjs/common";
import { AgentsModule } from "../agents/agents.module.js";
import { StreamModule } from "../stream/stream.module.js";
import { ChatController } from "./chat.controller.js";
import { ChatService } from "./chat.service.js";

@Module({
  imports: [AgentsModule, StreamModule],
  controllers: [ChatController],
  providers: [ChatService],
  exports: [ChatService],
})
export class ChatModule {}
