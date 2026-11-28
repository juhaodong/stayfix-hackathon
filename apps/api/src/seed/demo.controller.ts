import { MikroORM } from "@mikro-orm/postgresql";
import { ConflictException, Controller, ForbiddenException, Headers, HttpCode, Post } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { CasesService } from "../domain/cases.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DEMO_RESET } from "../domain/event-bus.js";
import { OwnersService } from "../domain/owners.service.js";
import { TicketsService } from "../domain/tickets.service.js";
import { env } from "../env.js";
import { seedBase } from "./base.js";
import { seedDemo } from "./demo.js";
import { markSeeded } from "./seed-state.js";
import { Access } from "../http/access.js";

/**
 * Puts the demo back to its starting point in a few seconds: base data plus background work,
 * created through the running app's services, so reactions and every open screen follow.
 * Disable with DEMO_RESET=off. Needs the header `x-demo-reset: 1`: a custom header makes browsers
 * preflight, and CORS only lets our localhost apps through, so no other page can wipe the data.
 */
@Controller("demo")
export class DemoController {
  private running = false;

  constructor(
    private readonly orm: MikroORM,
    private readonly conversations: ConversationsService,
    private readonly cases: CasesService,
    private readonly tickets: TicketsService,
    private readonly workflow: CaseWorkflowService,
    private readonly owners: OwnersService,
    private readonly emitter: EventEmitter2,
  ) {}

  @Post("reset")
  @Access.platform("puts the whole demo back, every manager's data")
  @Access.public("`pnpm demo:reset` and the deploy call it without a person: it answers only with the env switch on and `x-demo-reset: 1`")
  @HttpCode(200)
  async reset(@Headers("x-demo-reset") confirm?: string) {
    if (!env.demoReset) throw new ForbiddenException("Demo reset is off");
    if (confirm !== "1") throw new ForbiddenException("Send the header x-demo-reset: 1");
    if (this.running) throw new ConflictException("A reset is already running");
    this.running = true;
    try {
      // Reactions run on the app's own event bus; give them a moment between steps.
      const settle = () => new Promise<void>((r) => setTimeout(r, 300));
      const base = await seedBase(this.orm, { restartKeys: false });
      await seedDemo({ orm: this.orm, conversations: this.conversations, cases: this.cases, tickets: this.tickets, workflow: this.workflow, owners: this.owners, settle });
      await settle();
      // seedBase removed the marker; only a reset that got this far writes it again.
      await markSeeded(this.orm.em);
      this.emitter.emit(DEMO_RESET);
      return { ok: true, ...base };
    } finally {
      this.running = false;
    }
  }
}
