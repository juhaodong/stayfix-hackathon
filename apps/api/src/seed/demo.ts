/**
 * The demo's work at the snapshot: the frozen situations (`data/stayfix/replays`), where the people who
 * share their location are, the closed cases the playbooks learn from and the Suggestions page's demo.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { CaseWorkflowService } from "../domain/case-workflow.service.js";
import type { CasesService } from "../domain/cases.service.js";
import type { ConversationsService } from "../domain/conversations.service.js";
import type { OwnersService } from "../domain/owners.service.js";
import type { TicketsService } from "../domain/tickets.service.js";
import { StaffLocationSchema } from "../entities/index.js";
import { seedLearning } from "./learning.js";
import { readPack } from "./pack.js";
import { restoreReplays } from "./replays.js";
import { seedSuggestions } from "./suggestions.js";

export interface DemoDeps {
  orm: MikroORM;
  conversations: ConversationsService;
  cases: CasesService;
  tickets: TicketsService;
  workflow: CaseWorkflowService;
  owners: OwnersService;
  /** Wait until reactions triggered so far have run. */
  settle: () => Promise<void>;
  /** The video's start: Anna's S01 is left unreported (`seedStory` shapes her stay). */
  story?: boolean;
  /** Where the frozen situations are read from: `data/stayfix/replays` unless given. */
  replays?: URL;
}

/** The stays of the pack's situations (`data/situations.json`) the demo tells. */
export const DEMO = {
  anna: { reservationId: "rsv-3eeb36b503f1", unitId: "unt-a80ad179fd0b" },
  daniel: { reservationId: "rsv-198d6c3f0eda", unitId: "unt-04d1cfc2733a", lockId: "sml-a8eb8ee4c426" },
  carlos: { reservationId: "rsv-7d4f21c4d58c", unitId: "unt-01c572fed84c" },
} as const;

/** The situation the story scene tells live: its replay is not restored there. */
export const STORY_SITUATION = "S01";
/**
 * Not restored in the story scene: the story's own situation, and S12 (a past guest's refund on
 * the same apartment, Lindenhof Loft 31), so the apartment is clean on camera.
 */
export const STORY_SKIPS = [STORY_SITUATION, "S12"] as const;

export async function seedDemo({ orm, settle, story = false, replays }: DemoDeps) {
  const pack = readPack();
  await restoreReplays(orm, { timezone: pack.meta.timezone, skip: story ? STORY_SKIPS : [], ...(replays ? { dir: replays } : {}) });

  // Invented positions: only the latest is kept.
  {
    const em = orm.em.fork();
    const now = new Date();
    for (const [personId, p] of Object.entries(pack.overlay.positions)) em.create(StaffLocationSchema, { person: personId, lat: p.lat, lng: p.lng, accuracy: 20, at: new Date(now.getTime() - 2 * 60_000) });
    await em.flush();
  }

  await seedLearning(orm);
  await seedSuggestions(orm);
  await settle();
}
