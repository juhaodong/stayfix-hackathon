import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { SlaSweeper } from "../src/sla/sla.sweeper.js";
import { createTestOrm, resetDb, services } from "./db.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena" };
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

const make = (s: ReturnType<typeof services>, slaMinutes: number | null, priority: "p1" | "p2" | "p3" = "p3") =>
  s.tickets.create({ caseId: null, title: "Leak", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority, slaMinutes, playbookStep: null, guestFacing: false }, lena);

it("marks a missed SLA once, raises priority one step, and leaves on-time and closed tickets alone", async () => {
  const s = services(orm);
  const sweeper = new SlaSweeper(s.tickets);
  const late = await make(s, 10);
  const onTime = await make(s, 120);
  const closed = await make(s, 10);
  await s.tickets.changeStatus(closed.id, { to: "done" }, lena);

  const in15 = new Date(Date.now() + 15 * 60_000);
  expect(await sweeper.sweep(in15)).toBe(1);
  expect(await sweeper.sweep(in15)).toBe(0); // idempotent

  const t = await s.tickets.get(late.id);
  expect(t.priority).toBe("p2");
  expect(t.slaBreachedAt).not.toBeNull();
  expect((await s.tickets.timeline(late.id)).map((e) => e.type)).toEqual(["ticket.created", "ticket.sla_breached", "ticket.priority_changed", "ticket.comment"]);
  expect((await s.tickets.get(onTime.id)).slaBreachedAt).toBeNull();
  expect((await s.tickets.get(closed.id)).slaBreachedAt).toBeNull();
});

it("tightens the due time when someone raises a ticket to P1", async () => {
  const s = services(orm);
  const t = await make(s, 8 * 60);
  const raised = await s.tickets.changePriority(t.id, { to: "p1" }, lena);
  expect(Date.parse(raised.dueAt!) - Date.now()).toBeLessThanOrEqual(30 * 60_000);
});
