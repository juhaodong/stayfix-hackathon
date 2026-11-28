import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import type { Actor } from "@stayfix/contracts";
import { VisitsService } from "../domain/visits/visits.service.js";
import { env } from "../env.js";

const EVERY_MS = 60_000;
const system: Actor = { type: "system" };

/** Every minute: a booked visit whose reminder is due gets `appointment.reminded`, once per booked time. */
@Injectable()
export class VisitSweeper implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(VisitSweeper.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  autoStart = !env.test;

  constructor(private readonly visits: VisitsService) {}

  onApplicationBootstrap() {
    if (this.autoStart) this.timer = setInterval(() => void this.sweep(), EVERY_MS);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async sweep(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      let n = 0;
      for (const id of await this.visits.remindersDue(now)) if (await this.visits.remind(id, system, now)) n++;
      return n;
    } catch (err) {
      this.log.warn(`visit sweep failed: ${(err as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
