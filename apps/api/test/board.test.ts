import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { ManagerSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { JobViewService } from "../src/read/job-view.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";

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
  const em = orm.em.fork();
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m_ber", kind: "property_management", name: "Maintenance Berlin", city: "Berlin" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m_muc", kind: "property_management", name: "Maintenance Munich", city: "Munich" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_comms", kind: "guest_communication", name: "Guest Communication", city: null });
  await em.flush();
});

it("joins tickets with place, case, guest and the owning team in the city", async () => {
  const s = services(orm);
  const board = new JobViewService(orm.em, s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const fix = await s.tickets.create({ caseId: c.id, title: "Fix boiler", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: 120, playbookStep: "fix_boiler", guestFacing: true }, agent);
  await s.tickets.create({ caseId: null, title: "Lift", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false }, agent);
  await s.tickets.create({ caseId: c.id, title: "Call guest", description: "", team: "guest_communication", scope: { kind: "reservation", reservationId: "r1", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, agent);

  const views = await board.list({ scope: "open" });
  const byTitle = Object.fromEntries(views.map((v) => [v.title, v]));
  expect(byTitle["Fix boiler"]).toMatchObject({
    place: { label: "U1", city: "Berlin", unitCodes: ["U1"] },
    case: { id: c.id, playbookId: "no_hot_water", conversationId: conv.id },
    guest: { name: "Anna Test", reservationCode: "R-1" },
    owner: { name: "Maintenance Berlin" },
  });
  expect(byTitle["Lift"]!.place).toEqual({ label: "Test 1 (2 apts)", city: "Berlin", unitCodes: ["U1", "U2"], buildingId: "b1", buildingName: "Test 1" });
  expect(byTitle["Call guest"]!.owner?.name).toBe("Guest Communication"); // city-less team matches everywhere

  expect(await board.list({ scope: "open", city: "Munich" })).toEqual([]);
  expect((await board.list({ scope: "open", team: "guest_communication" })).map((v) => v.title)).toEqual(["Call guest"]);

  const detail = await board.detail(fix.key);
  expect(detail.timeline.map((e) => e.type)).toEqual(["ticket.created"]);
  expect(detail.related.map((r) => r.title).sort()).toEqual(["Call guest", "Lift"]);
});

it("sends work to the teams of the apartment's manager, and falls back to the platform's", async () => {
  const em = orm.em.fork();
  await createTeam(em, { manager: "m_partner", id: "t_m_partner", kind: "property_management", name: "Partner Maintenance", city: "Berlin" });
  const u2 = await em.findOneOrFail(UnitSchema, "u2");
  u2.manager = em.getReference(ManagerSchema, "m_partner");
  await em.flush();
  const s = services(orm);
  const board = new JobViewService(orm.em, s.conversations);
  const fix = await s.tickets.create({ caseId: null, title: "Leak", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, { type: "system" });
  const clean = await s.tickets.create({ caseId: null, title: "Clean", description: "", team: "guest_communication", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, { type: "system" });
  const views = await board.viewsOf([fix.id, clean.id]);
  expect(views.find((v) => v.id === fix.id)).toMatchObject({ owner: { id: "t_m_partner" }, manager: { id: "m_partner", kind: "third_party" } });
  expect(views.find((v) => v.id === clean.id)?.owner?.id).toBe("t_comms"); // the partner has no guest comms: the platform's
  expect((await board.list({ scope: "open", manager: "m_partner" })).map((v) => v.id).sort()).toEqual([fix.id, clean.id].sort());
});
