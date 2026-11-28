import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { ReservationSchema } from "../src/entities/index.js";
import { DispatcherReaction } from "../src/reactions/dispatcher.reaction.js";
import { GuestStatusReaction } from "../src/reactions/guest-status.reaction.js";
import { createTestOrm, resetDb, services, legacyReservation } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
});

async function nextArrivalIn(hours: number) {
  const em = orm.em.fork();
  em.create(ReservationSchema, legacyReservation({
    id: "r_next", code: "R-NEXT", unit: "u1", guest: { name: "Next Guest", email: "n@example.com", language: "de" },
    checkIn: new Date(Date.now() + hours * 3_600_000), checkOut: new Date(Date.now() + (hours + 48) * 3_600_000), guests: 2, channel: "airbnb", status: "upcoming", purpose: "leisure",
  }));
  await em.flush();
}

/** Wire both reactions like the api does and wait until they're quiet. */
function live() {
  const s = services(orm);
  const running: Promise<void>[] = [];
  const dispatcher = new DispatcherReaction(s.workflow);
  const guestStatus = new GuestStatusReaction(s.workflow);
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => {
    running.push(dispatcher.handle(e), guestStatus.handle(e));
  });
  const quiet = async () => {
    for (let n = 0; n < running.length; ) {
      const batch = running.slice(n);
      n = running.length;
      await Promise.all(batch);
    }
  };
  return { s, quiet };
}

async function escalatedHotWater(s: ReturnType<typeof services>) {
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  return c;
}

it("widens the repair to the apartment and adds the pre-arrival check when the next guest is close", async () => {
  await nextArrivalIn(30);
  const { s, quiet } = live();
  const c = await escalatedHotWater(s);
  await quiet();

  const tickets = await s.tickets.list({ caseId: c.id });
  const fix = tickets.find((t) => t.playbookStep === "fix_boiler")!;
  const pre = tickets.find((t) => t.playbookStep === "precheck_next_arrival")!;
  expect(fix.scope).toEqual({ kind: "unit", unitId: "u1" });
  expect(pre).toMatchObject({ team: "property_management", guestFacing: false, createdBy: { type: "agent", agentId: "dispatcher" } });
  expect(pre.description).toContain("next guest arrives within 48h");

  const widen = (await s.tickets.timeline(fix.id)).find((e) => e.type === "ticket.scope_changed");
  expect(widen).toMatchObject({ actor: { agentId: "dispatcher" }, from: { kind: "reservation" }, to: { kind: "unit" } });
  expect(widen?.type === "ticket.scope_changed" && widen.reason).toMatch(/^next guest arrives in 30 h/);

  // Running it again changes nothing.
  expect(await s.workflow.dispatch(c.id, { type: "agent", agentId: "dispatcher" })).toEqual({ widened: [], opened: [] });
  expect(await s.tickets.list({ caseId: c.id })).toHaveLength(2);
  // It doesn't react to its own events: exactly one scope change and one follow-up.
  const events = s.published.filter((e) => e.actor.type === "agent" && e.actor.agentId === "dispatcher");
  expect(events.map((e) => e.type).sort()).toEqual(["ticket.created", "ticket.scope_changed"]);
});

it("makes the pre-arrival check due 2 h before the next guest, not a day later", async () => {
  await nextArrivalIn(23);
  const { s, quiet } = live();
  const c = await escalatedHotWater(s);
  await quiet();
  const tickets = await s.tickets.list({ caseId: c.id });
  const pre = tickets.find((t) => t.playbookStep === "precheck_next_arrival")!;
  const next = await orm.em.fork().findOneOrFail(ReservationSchema, "r_next");
  expect(Date.parse(pre.dueAt!)).toBe(next.checkInAt.getTime() - 2 * 3_600_000);
  // The repair keeps its own SLA.
  const fix = tickets.find((t) => t.playbookStep === "fix_boiler")!;
  expect(Date.parse(fix.dueAt!) - Date.parse(fix.createdAt)).toBeGreaterThan(119 * 60_000);
});

it("keeps the SLA for the pre-arrival check when the next guest comes after it", async () => {
  await nextArrivalIn(40);
  const { s, quiet } = live();
  const c = await escalatedHotWater(s);
  await quiet();
  const pre = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "precheck_next_arrival")!;
  expect(Math.abs(Date.parse(pre.dueAt!) - Date.parse(pre.createdAt) - 24 * 3_600_000)).toBeLessThan(5_000);
});

it("leaves the ticket on this stay when nobody arrives soon", async () => {
  await nextArrivalIn(24 * 6);
  const { s, quiet } = live();
  const c = await escalatedHotWater(s);
  await quiet();
  const tickets = await s.tickets.list({ caseId: c.id });
  expect(tickets.map((t) => [t.playbookStep, t.scope.kind])).toEqual([["fix_boiler", "reservation"]]);
});
