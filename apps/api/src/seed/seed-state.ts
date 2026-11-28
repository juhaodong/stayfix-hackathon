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

export async function isSeeded(em: EntityManager): Promise<boolean> {
  return (await em.fork().count(SeedStateSchema, { id: DEMO })) > 0;
}
