import { Inject, Injectable, Logger, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { originAllowed } from "../cors.js";
import { env } from "../env.js";
import { CallHub } from "./call-hub.js";
import { attachCallSocket } from "./call-socket.js";
import { GradiumSpeech } from "./gradium.js";
import { CALL_CONCIERGE, CALL_GATE, CALL_SPEECH, CALL_TRANSCRIPT, type CallConcierge, type CallGate, type CallTranscript } from "./ports.js";
import type { Speech } from "./speech.js";
import { MemoryTranscript, OpenGate, ScriptedConcierge } from "./stub-ports.js";

@Injectable()
class CallSocket implements OnApplicationBootstrap, OnApplicationShutdown {
  private socket: { close(): void } | null = null;

  constructor(
    private readonly adapter: HttpAdapterHost,
    private readonly hub: CallHub,
    @Inject(CALL_GATE) private readonly gate: CallGate,
  ) {}

  onApplicationBootstrap() {
    this.socket = attachCallSocket(this.adapter.httpAdapter.getHttpServer(), {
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
  providers: [
    { provide: CALL_SPEECH, useFactory: (): Speech => new GradiumSpeech(env.gradium!) },
    { provide: CALL_TRANSCRIPT, useClass: MemoryTranscript },
    { provide: CALL_CONCIERGE, useFactory: () => new ScriptedConcierge() },
    { provide: CALL_GATE, useClass: OpenGate },
    {
      provide: CallHub,
      inject: [CALL_SPEECH, CALL_TRANSCRIPT, CALL_CONCIERGE],
      useFactory: (speech: Speech, transcript: CallTranscript, concierge: CallConcierge) =>
        new CallHub({ speech, transcript, concierge, onError: (e) => logger.warn(e instanceof Error ? e.message : String(e)) }),
    },
    CallSocket,
  ],
  exports: [CallHub],
})
export class CallsModule {}
