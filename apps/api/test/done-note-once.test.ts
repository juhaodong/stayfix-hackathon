/** Done from the apartment with a note: the case group reads the note once, in the person's own done line. */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { FieldReportService } from "../src/domain/field-report.service.js";
import { UnitSchema } from "../src/entities/index.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, equipmentOf, resetDb, services } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_b", kind: "cleaning", name: "Cleaning Berlin", city: "Berlin" });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset."] }]);
  await em.flush();
});

it("says a done note once, in the person's done line, not again as an “On …:” comment", async () => {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  await settle();
  const fix = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "fix_boiler")!;
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
  await settle();
  const before = (await s.conversations.messages(conv.id, { includeInternal: true })).length;
  await new FieldReportService(s.bus, s.tickets, s.conversations).finish(fix.id, { note: "Replaced the ignition electrode" }, tom);
  await settle();
  const lines = (await s.conversations.messages(conv.id, { includeInternal: true })).slice(before).filter((m) => m.internal).map((m) => m.text);
  expect(lines).toEqual([`Done: Replaced the ignition electrode (${fix.key} · ${fix.title})`, `Tom Weber marked “${fix.title}” done.`]);
});
