import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { StaffLocationService } from "../domain/staff-location.service.js";
import { env } from "../env.js";

const EVERY_MS = 60_000;

/**
 * About once a minute: a technician who no longer shares or is no longer on duty
 * (their hours, on duty, an accepted or in-progress job) has their last position dropped.
 */
@Injectable()
export class LocationSweeper implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(LocationSweeper.name);
  private timer?: NodeJS.Timeout;

  /** Off under tests (they call `dropOffDuty` themselves). */
  autoStart = !env.test;

  constructor(private readonly locations: StaffLocationService) {}

  onApplicationBootstrap() {
    if (!this.autoStart) return;
    this.timer = setInterval(() => {
      this.locations.dropOffDuty().catch((e: unknown) => this.log.warn(`dropping off-duty positions failed: ${e instanceof Error ? e.message : String(e)}`));
    }, EVERY_MS);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
