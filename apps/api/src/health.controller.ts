import { EntityManager } from "@mikro-orm/postgresql";
import { Controller, Get } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { env } from "./env.js";
import { Access } from "./http/access.js";

/** This process: a stream compares it with `GET /health` to find out it is held by an instance that no longer gets the news (an older deploy). */
export const BOOT_ID = randomUUID();

type HealthEnv = { version: string; model: string; providerHasKey: (modelId: string) => boolean; gradium?: unknown; demoReset?: boolean };

/** What `GET /health` tells an operator: the running commit and which integrations are configured. Booleans only, never key material. */
export function healthOf(e: HealthEnv) {
  return { ok: true as const, version: e.version, model: e.providerHasKey(e.model), calls: !!e.gradium, demo: !!e.demoReset };
}

@Controller("health")
export class HealthController {
  constructor(private readonly em: EntityManager) {}

  @Get()
  @Access.public("the running commit and which integrations are on")
  async check() {
    await this.em.getConnection().execute("select 1");
    return { ...healthOf(env), boot: BOOT_ID, at: new Date().toISOString() };
  }
}
