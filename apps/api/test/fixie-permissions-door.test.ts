/**
 * The door and the guest's first word on the story's apartment (Anna, Loft 31, a smart lock):
 * Fixie opens the door remotely only where the apartment allows it (off unless set), and writes
 * first (the welcome when the code first opens the door) only where it may.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { DomainEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { DevicesService } from "../src/domain/devices.service.js";
import { FixieRulesService } from "../src/domain/fixie-rules.service.js";
import { MessageSchema, UnitSchema } from "../src/entities/index.js";
import { LockEventsReaction } from "../src/reactions/lock-events.reaction.js";
import { seedBase } from "../src/seed/base.js";
import { DEMO, seedDemo } from "../src/seed/demo.js";
import { lockSceneEvents } from "../src/seed/lock-scenes.js";
import { seedStory } from "../src/seed/story.js";
import { createTestOrm, services } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

let w: Awaited<ReturnType<typeof world>>;
async function world() {
  await seedBase(orm);
  const s = services(orm);
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: async () => {} });
  await seedStory(orm, s.conversations);
  const locks = new DevicesService(orm.em, s.bus);
  const reaction = new LockEventsReaction(orm.em, s.bus, s.conversations, s.cases, s.tickets);
  const running: Promise<void>[] = [];
  s.emitter.on("domain", (e: DomainEvent) => void running.push(reaction.handle(e)));
  const quiet = async () => {
    for (let n = 0; n < running.length; ) {
      const batch = running.slice(n);
      n = running.length;
      await Promise.all(batch);
    }
  };
  const fixie = new FixieRulesService(orm.em, s.bus);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, s.conversations, undefined, fixie, undefined, locks);
  const conv = await s.conversations.findOrStart({ reservationId: DEMO.anna.reservationId, channel: "app_chat" });
  const scope = { conversationId: conv.id, reservationId: DEMO.anna.reservationId };
  const unlocks = () => s.published.filter((e) => e.type === "lock.unlocked");
  return { s, locks, quiet, agents, conv, scope, unlocks };
}

async function allowOnAnnasApartment(permission: string, on: boolean) {
  const em = orm.em.fork();
  const u = await em.findOneOrFail(UnitSchema, DEMO.anna.unitId);
  u.fixie = { permissions: { ...(u.fixie?.permissions ?? {}), [permission]: on } };
  await em.flush();
}

beforeEach(async () => {
  w = await world();
});

describe("open the door remotely", () => {
  it("off by default: nothing opens; Fixie helps the guest in the usual way", async () => {
    const r = await w.agents.deps.concierge.openDoor!(w.scope);
    expect(r).toMatchObject({ opened: false, reason: "Fixie does not open this door remotely: help the guest get in the usual way." });
    expect(w.unlocks()).toEqual([]);
  });

  it("on for the apartment: the stay's own lock opens, recorded by app with the stay and no code", async () => {
    await allowOnAnnasApartment("open_door", true);
    const r = await w.agents.deps.concierge.openDoor!(w.scope);
    expect(r).toMatchObject({ opened: true });
    const [e] = w.unlocks();
    expect(e).toMatchObject({ type: "lock.unlocked", method: "app", reservationId: DEMO.anna.reservationId, unitId: DEMO.anna.unitId });
    expect(JSON.stringify(e)).not.toMatch(/code"?:\s*"\d{4,}/);
  });
});

describe("message the guest first", () => {
  const welcomed = async () => (await orm.em.fork().find(MessageSchema, { conversation: w.conv.id, role: "agent", audience: "everyone" })).length;

  it("on (default): the welcome when the code first opens the door", async () => {
    const before = await welcomed();
    for (const e of lockSceneEvents("anna_opens_door")) await w.locks.ingest(e);
    await w.quiet();
    expect(await welcomed()).toBeGreaterThan(before);
  });

  it("off: the team reads that Anna arrived; the guest gets no unprompted message", async () => {
    await allowOnAnnasApartment("message_first", false);
    const before = await welcomed();
    for (const e of lockSceneEvents("anna_opens_door")) await w.locks.ingest(e);
    await w.quiet();
    expect(await welcomed()).toBe(before);
    expect((await orm.em.fork().find(MessageSchema, { conversation: w.conv.id, audience: "team" })).some((m) => m.text.includes("Anna"))).toBe(true);
  });
});
