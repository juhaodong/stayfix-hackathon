import { Inject, Injectable, Logger, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { originAllowed } from "../cors.js";
import { env } from "../env.js";
import { CallHub } from "./call-hub.js";
import { attachCallSocket } from "./call-socket.js";
import { GradiumSpeech } from "./gradium.js";
import { CALL_CONCIERGE, CALL_GATE, CALL_SPEECH, CALL_TRANSCRIPT, type CallConcierge, type CallGate, type CallTranscript } from "./ports.js";
import type { Speech } from "./speech.js";
import { AccessModule } from "../http/access.js";
import { AccessCallGate } from "./access-gate.js";
import { ChatModule } from "../chat/chat.module.js";
import { AgentsModule } from "../agents/agents.module.js";
import { FixieCallConcierge, MessagesTranscript } from "./fixie-ports.js";

@Injectable()
class CallSocket implements OnApplicationBootstrap, OnApplicationShutdown {
  private socket: { close(): void } | null = null;

  constructor(
    private readonly adapter: HttpAdapterHost,
    private readonly hub: CallHub,
    @Inject(CALL_GATE) private readonly gate: CallGate,
  ) {}

  /** A context without an HTTP server (a script, `try-agent`) has nothing to attach calls to. */
  onApplicationBootstrap() {
    const server = this.adapter.httpAdapter?.getHttpServer();
    if (!server) return;
    this.socket = attachCallSocket(server, {
      hub: this.hub,
      gate: this.gate,
      originAllowed: (origin) => originAllowed(origin, env.corsOrigins),
    });
  }

  onApplicationShutdown() {
    this.hub.closeAll();
    this.socket?.close();
  }
}

const logger = new Logger("Calls");

@Module({
  imports: [AccessModule, ChatModule, AgentsModule],
  providers: [
    { provide: CALL_SPEECH, useFactory: (): Speech => new GradiumSpeech(env.gradium!) },
    { provide: CALL_TRANSCRIPT, useClass: MessagesTranscript },
    { provide: CALL_CONCIERGE, useClass: FixieCallConcierge },
    { provide: CALL_GATE, useClass: AccessCallGate },
    {
      provide: CallHub,
      inject: [CALL_SPEECH, CALL_TRANSCRIPT, CALL_CONCIERGE],
      useFactory: (speech: Speech, transcript: CallTranscript, concierge: CallConcierge) =>
        new CallHub({ speech, transcript, concierge, ttsFeed: env.gradium?.ttsFeed, speculate: env.gradium?.speculate, onError: (e) => logger.warn(e instanceof Error ? e.message : String(e)) }),
    },
    CallSocket,
  ],
  exports: [CallHub],
})
export class CallsModule {}
