import { Injectable, Logger, Optional, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { Actor } from "@stayfix/contracts";
import { EntityManager } from "@mikro-orm/postgresql";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { TicketsService } from "../domain/tickets.service.js";
import { CaseSchema } from "../entities/index.js";
import { DISPATCHER } from "../reactions/dispatcher.reaction.js";
import { env } from "../env.js";

const system: Actor = { type: "system" };
const EVERY_MS = 30_000;

/**
 * Every 30 s: marks open tickets past their due time (once each), marks a job the guest waits for
 * whose time has passed with the work not started (once per time), and re-runs the dispatcher
 * on open cases so rules that become true with time (the next guest is now within 48 h) still fire.
 */
@Injectable()
export class SlaSweeper implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(SlaSweeper.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  /** Off under tests (they call sweep() themselves). */
  autoStart = !env.test;

  constructor(
    private readonly tickets: TicketsService,
    @Optional() private readonly workflow?: CaseWorkflowService,
    @Optional() private readonly em?: EntityManager,
    @Optional() private readonly http?: HttpAdapterHost,
  ) {}

  /**
   * The first sweep runs once the api listens: by then every listener is registered, so an
   * event a sweep emits (a time that passed while the api was down) reaches the guest's line and the
   * room. It fires once per time value, so an event emitted into nothing is lost for good.
   */
  onApplicationBootstrap() {
    if (!this.autoStart) return;
    const start = () => {
      if (this.stopped || this.timer) return;
      this.timer = setInterval(() => void this.sweep(), EVERY_MS);
      void this.sweep();
    };
    if (!this.http || this.http.listening) start();
    else this.http.listen$.subscribe({ complete: start });
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.stopped = true;
  }

  /** Set on shutdown: a sweep that is running stops at its next step. */
  private stopped = false;

  async sweep(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const ids = await this.tickets.overdue(now);
      for (const id of ids) await this.tickets.markSlaBreached(id, system, now);
      if (ids.length) this.log.log(`SLA missed on ${ids.length} ticket(s)`);
      const missed = await this.tickets.etaMissedDue(now);
      for (const id of missed) {
        if (this.stopped) break;
        await this.tickets.markEtaMissed(id, system, now);
      }
      if (missed.length) this.log.log(`Time passed, work not started on ${missed.length} ticket(s)`);
      if (this.workflow && this.em) {
        const open = await this.em.fork().find(CaseSchema, { status: { $in: ["escalated", "in_progress"] } }, { fields: ["id"] });
        for (const c of open) {
          if (this.stopped) break;
          await this.workflow.dispatch(c.id, DISPATCHER, now);
        }
      }
      return ids.length;
    } catch (err) {
      this.log.warn(`SLA sweep failed: ${(err as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
