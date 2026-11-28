import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { FloorPlansService } from "../domain/floor-plans.service.js";
import { env } from "../env.js";

const EVERY_MS = 60 * 60_000;

/**
 * Once an hour: a floor plan's tracing underlay left longer than a day is removed. The owner keeps
 * no original drawing; "Done tracing" removes it at once, this catches the ones nobody finished.
 */
@Injectable()
export class UnderlaySweeper implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(UnderlaySweeper.name);
  private timer?: NodeJS.Timeout;

  /** Off under tests (they call `dropOldUnderlays` themselves). */
  autoStart = !env.test;

  constructor(private readonly plans: FloorPlansService) {}

  onApplicationBootstrap() {
    if (!this.autoStart) return;
    this.timer = setInterval(() => {
      this.plans.dropOldUnderlays().then(
        (n) => n && this.log.log(`removed ${n} tracing underlay(s) older than a day`),
        (e: unknown) => this.log.warn(`removing old underlays failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }, EVERY_MS);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
