import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { EntityManager } from "@mikro-orm/postgresql";

/**
 * One row, written only when a whole demo seed has finished: `pnpm db:seed` (base + demo work) or
 * `POST /demo/reset`. Every seed starts with `seedBase`, which truncates all tables, this one
 * included, so a seed that stops half-way leaves no row. The production entrypoint
 * (`src/db-state.ts empty`) seeds again from the start when the row is missing. Emits no domain event.
 */
export const SeedStateSchema = defineEntity({
  name: "SeedState",
  properties: {
    id: p.string().primary(),
    finishedAt: p.datetime(),
  },
});
export type SeedState = InferEntity<typeof SeedStateSchema>;

const DEMO = "demo";

export async function markSeeded(em: EntityManager) {
  const fork = em.fork();
  await fork.upsert(SeedStateSchema, { id: DEMO, finishedAt: new Date() });
}

const STORY = "scene:story";

/** The last reset set the story scene: what is imported later leaves the story's apartment alone. */
export async function markScene(em: EntityManager, scene: "snapshot" | "story") {
  const fork = em.fork();
  if (scene === "story") await fork.upsert(SeedStateSchema, { id: STORY, finishedAt: new Date() });
  else await fork.nativeDelete(SeedStateSchema, { id: STORY });
}

export async function isStoryScene(em: EntityManager): Promise<boolean> {
  return (await em.fork().count(SeedStateSchema, { id: STORY })) > 0;
}

export async function isSeeded(em: EntityManager): Promise<boolean> {
  return (await em.fork().count(SeedStateSchema, { id: DEMO })) > 0;
}
