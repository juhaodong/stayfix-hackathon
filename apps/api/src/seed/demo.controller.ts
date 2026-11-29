import { createHash, timingSafeEqual } from "node:crypto";
import { MikroORM } from "@mikro-orm/postgresql";
import { Body, ConflictException, Controller, ForbiddenException, Headers, HttpCode, Logger, Optional, Post } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { CasesService } from "../domain/cases.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DEMO_RESET } from "../domain/event-bus.js";
import { OwnersService } from "../domain/owners.service.js";
import { TicketsService } from "../domain/tickets.service.js";
import { DevicesService } from "../domain/devices.service.js";
import { LockScene, lockSceneEvents } from "./lock-scenes.js";
import { DemoTechniciansService } from "./demo-technicians.js";
import { env } from "../env.js";
import { seedBase } from "./base.js";
import { seedStory } from "./story.js";
import { isStoryScene, markScene, markSeeded } from "./seed-state.js";
import { readPack } from "./pack.js";
import { progressDay } from "./day-progress.js";
import { readReplays, restoreReplays } from "./replays.js";
import { MessageSchema } from "../entities/index.js";
import { TranslationReaction } from "../translate/translation.reaction.js";
import { seedDemo, STORY_SKIPS } from "./demo.js";
import type { Actor } from "@stayfix/contracts";
import { Access } from "../http/access.js";
import { CurrentActor } from "../http/actor.js";
import { parse } from "../http/zod.js";
import { z } from "zod";

const ResetBody = z.object({ scene: z.enum(["snapshot", "story"]).default("snapshot") });

/**
 * Puts the demo back to its starting point in a few seconds: base data plus background work,
 * created through the running app's services, so reactions and every open screen follow.
 * Disable with DEMO_RESET=off. A colleague signed in to the console (the guard has let them through as
 * the platform's own staff) needs nothing more. A call without a person (`pnpm demo:reset`, the deploy)
 * needs the header `x-demo-reset`: equal to DEMO_RESET_TOKEN when that is set (a public deployment),
 * else `1`. A custom header makes browsers preflight, so only allowed origins can send it.
 */
export function resetAllowed(header: string | undefined, token: string | undefined, actor?: Actor): boolean {
  if (actor?.type === "staff") return true;
  if (!token) return header === "1";
  if (!header) return false;
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(header), digest(token));
}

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
    private readonly devices: DevicesService,
    @Optional() private readonly translation?: TranslationReaction,
    @Optional() private readonly demoTechnicians?: DemoTechniciansService,
  ) {}

  /** The console's "Send technicians on their way": fresh simulated trips, right before the map is filmed. */
  @Post("technicians")
  @Access.platform("moves the demo's technicians across every manager's apartments")
  @HttpCode(200)
  async technicians(): Promise<{ driving: string[] }> {
    if (!env.demoReset || !this.demoTechnicians) throw new ForbiddenException("Demo data is off here");
    return { driving: (await this.demoTechnicians.start()).map((t) => t.staffId) };
  }

  /**
   * The console's demo buttons for Anna's door, and the simulator's and replays' hook: sends the
   * scene's vendor events through `POST /devices/events`' own path, one after another.
   */
  @Post("lock-events")
  @Access.platform("sends a lock vendor's events for the demo's apartment")
  @HttpCode(200)
  async lockEvents(@Body() body: unknown): Promise<{ scene: LockScene; stored: number }> {
    if (!env.demoReset) throw new ForbiddenException("Demo data is off here");
    const { scene } = parse(z.object({ scene: LockScene }), body);
    let stored = 0;
    for (const e of lockSceneEvents(scene)) if ((await this.devices.ingest(e)).stored) stored++;
    return { scene, stored };
  }

  @Post("reset")
  @Access.platform("puts the whole demo back, every manager's data")
  @Access.public("`pnpm demo:reset` and the deploy call it without a person: it answers only with the env switch on and `x-demo-reset` matching the reset token")
  @HttpCode(200)
  async reset(@CurrentActor() actor: Actor, @Headers("x-demo-reset") confirm?: string, @Body() body?: unknown) {
    const story = parse(ResetBody, body ?? {}).scene === "story";
    if (!env.demoReset) throw new ForbiddenException("Demo reset is off");
    if (!resetAllowed(confirm, env.demoResetToken, actor)) throw new ForbiddenException(env.demoResetToken ? "Send the reset token in x-demo-reset" : "Send the header x-demo-reset: 1");
    if (this.running) throw new ConflictException("A reset is already running");
    this.running = true;
    try {
      // Reactions run on the app's own event bus; give them a moment between steps.
      const settle = () => new Promise<void>((r) => setTimeout(r, 300));
      const base = await seedBase(this.orm, { restartKeys: false });
      await seedDemo({ orm: this.orm, conversations: this.conversations, cases: this.cases, tickets: this.tickets, workflow: this.workflow, owners: this.owners, settle });
      if (story) await seedStory(this.orm, this.conversations);
      await markScene(this.orm.em, story ? "story" : "snapshot");
      await settle();
      // seedBase removed the marker; only a reset that got this far writes it again.
      await markSeeded(this.orm.em);
      this.emitter.emit(DEMO_RESET);
      await this.demoTechnicians?.start();
      return { ok: true, scene: story ? "story" : "snapshot", ...base };
    } finally {
      this.running = false;
    }
  }

  /**
   * The console's "Import demo situations", on top of whatever is there: the frozen situations placed just before now,
   * then the day goes on for them (`progressDay`). Those already in are left as they are; after a story reset the
   * story's apartment is left alone.
   */
  @Post("replays")
  @Access.platform("adds the demo's situations across every manager's apartments")
  @HttpCode(200)
  async importReplays(): Promise<{ imported: string[]; already: string[]; skipped: string[] }> {
    if (!env.demoReset) throw new ForbiddenException("Demo data is off here");
    if (this.running) throw new ConflictException("A reset or an import is already running");
    this.running = true;
    try {
      const story = await isStoryScene(this.orm.em);
      const r = await restoreReplays(this.orm, { timezone: readPack().meta.timezone, skip: story ? STORY_SKIPS : [] });
      const settle = () => new Promise<void>((done) => setTimeout(done, 300));
      await progressDay({ orm: this.orm, conversations: this.conversations, cases: this.cases, tickets: this.tickets, workflow: this.workflow, owners: this.owners, settle }, r.restored);
      void englishOfImported(this.orm, this.translation, r.restored);
      await this.demoTechnicians?.start();
      return { imported: r.restored, already: r.already, skipped: r.skipped };
    } finally {
      this.running = false;
    }
  }
}

const log = new Logger("DemoImport");

/**
 * The imported lines in another language get their English for colleagues, as live ones do. Runs after
 * the answer, unawaited, so it never rejects: a failure is logged and the lines stay without English.
 */
export async function englishOfImported(orm: Pick<MikroORM, "em">, translation: Pick<TranslationReaction, "onMessage"> | undefined, situations: readonly string[]): Promise<void> {
  if (!translation || !situations.length) return;
  try {
    const conversations = readReplays().flatMap((f) => ("replay" in f && situations.includes(f.replay.situation) ? f.replay.rows.conversation.map((c) => String(c.id)) : []));
    const lines = await orm.em.fork().find(MessageSchema, { conversation: { $in: conversations }, audience: "everyone", textEn: null, role: { $in: ["guest", "agent", "staff"] } }, { fields: ["id"] });
    for (const m of lines) await translation.onMessage(m.id).catch((err: Error) => log.warn(`imported line left untranslated: ${err.message}`));
  } catch (err) {
    log.warn(`imported lines left untranslated: ${(err as Error).message}`);
  }
}
