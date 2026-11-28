/**
 * "Leave for now" on a job put on hold during the visit: the job stays on hold, the visit is ended, and
 * the job comes back accepted, not under way. A hold that did not start on site cannot end a visit.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createTestOrm, resetDb, services } from "./db.js";

const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const part = { kind: "part", part: "Heat exchanger", orderedBy: "us", arrives: null } as const;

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

async function job() {
  const s = services(orm);
  const t = await s.tickets.create(
    { caseId: null, title: "Boiler at the test flat", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: 120, playbookStep: null, guestFacing: false },
    tom,
  );
  await s.tickets.assign(t.id, { assignee: "Tom Weber" }, tom);
  return { s, id: t.id };
}

it("held during the visit, then left: still on hold, the visit ended, back on as accepted", async () => {
  const { s, id } = await job();
  await s.tickets.changeStatus(id, { to: "in_progress" }, tom);
  await s.tickets.changeStatus(id, { to: "blocked", hold: part }, tom);
  s.published.length = 0;

  const left = await s.tickets.endVisit(id, { note: "Part ordered" }, tom);
  expect(left.status).toBe("blocked");
  expect(left.hold).toMatchObject({ kind: "part", part: "Heat exchanger" });
  expect(left.heldFrom).toBe("acknowledged");
  expect(left.visitEndedAt).not.toBeNull();
  expect(s.published.map((e) => e.type)).toEqual(["ticket.visit_ended"]);

  await expect(s.tickets.endVisit(id, {}, tom)).rejects.toThrow(/only a visit under way can end/);

  const back = await s.tickets.changeStatus(id, { to: left.heldFrom! }, tom);
  expect(back.status).toBe("acknowledged");
  expect(back.visitEndedAt).not.toBeNull();
});

it("a hold that did not start during a visit cannot end one", async () => {
  const { s, id } = await job();
  await s.tickets.changeStatus(id, { to: "acknowledged" }, tom);
  await s.tickets.changeStatus(id, { to: "blocked", hold: part }, tom);
  await expect(s.tickets.endVisit(id, {}, tom)).rejects.toThrow(/only a visit under way can end/);
  expect((await s.tickets.get(id)).visitEndedAt).toBeNull();
});
