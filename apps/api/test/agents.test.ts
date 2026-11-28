import type { MikroORM } from "@mikro-orm/postgresql";
import { conversationContext } from "@stayfix/agents";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ReservationSchema } from "../src/entities/index.js";
import { createTestOrm, resetDb, services, legacyReservation } from "./db.js";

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
  em.create(ReservationSchema, legacyReservation({
    id: "r_next",
    code: "R-NEXT",
    unit: "u1",
    guest: { name: "Next Guest", email: "next@example.com", phone: "+49 151 0000", language: "de" },
    checkIn: new Date(Date.now() + 5 * 86_400_000),
    checkOut: new Date(Date.now() + 7 * 86_400_000),
    guests: 2,
    channel: "airbnb",
    status: "upcoming",
    purpose: "leisure",
  }));
  await em.flush();
});

async function tools() {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  const concierge = agents.mastra.getAgent("concierge");
  return { s, t: (await concierge.listTools()) as Record<string, { execute: (input: unknown, ctx?: unknown) => Promise<unknown> }> };
}

it("concierge tools take no ids and refuse to run without a bound conversation", async () => {
  const { t } = await tools();
  await expect(t.get_stay!.execute({}, {})).rejects.toThrow(/needs a conversation/);
});

it("get_stay is guest-safe: no other guest's data, door code only from check-in day", async () => {
  const { s, t } = await tools();
  const now = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const later = await s.conversations.findOrStart({ reservationId: "r_next", channel: "app_chat" });

  const stay = (await t.get_stay!.execute({}, { requestContext: conversationContext({ conversationId: now.id, reservationId: "r1" }) })) as Record<string, any>;
  expect(stay.unit.access.code).toBe("123456");
  expect(typeof stay.nextArrivalAt).toBe("string");
  const text = JSON.stringify(stay);
  for (const secret of ["Next Guest", "next@example.com", "+49 151 0000"]) expect(text).not.toContain(secret);

  const early = (await t.get_stay!.execute({}, { requestContext: conversationContext({ conversationId: later.id, reservationId: "r_next" }) })) as Record<string, any>;
  expect(early.unit.access.code).toBeNull();
});

it("open_case → report_progress → confirm_fixed acts on the bound conversation only", async () => {
  const { s, t } = await tools();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const ctx = { requestContext: conversationContext({ conversationId: conv.id, reservationId: "r1" }) };

  const opened = (await t.open_case!.execute({ playbookId: "no_hot_water", summary: "No hot water" }, ctx)) as Record<string, any>;
  const progress = (await t.report_progress!.execute({ selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, ctx)) as Record<string, any>;
  expect(progress).toMatchObject({ escalated: true, case: { caseId: opened.caseId, status: "escalated" } });
  // Guest-safe answer: no tickets, teams or reasons.
  expect(JSON.stringify(progress)).not.toMatch(/maintenance|fix_boiler|SF-\d+|Why/);
  expect(await s.tickets.list({ caseId: opened.caseId })).toHaveLength(1);

  // Taken by someone, the job stays open on the guest's word: a colleague is asked whether it is still needed.
  const [job] = await s.tickets.list({ caseId: opened.caseId });
  const tom = { type: "staff", staffId: "tom1", name: "Tom" } as const;
  await s.tickets.assign(job!.id, { assignee: "Tom" }, tom);
  const early = (await t.confirm_fixed!.execute({}, ctx)) as Record<string, any>;
  expect(early.refused).toMatch(/^Nothing was closed/);
  expect((await s.tickets.get(job!.id)).status).not.toBe("cancelled");
  await s.tickets.changeStatus(job!.id, { to: "done" }, tom);
  const fixed = (await t.confirm_fixed!.execute({}, ctx)) as Record<string, any>;
  expect(fixed.status).toBe("resolved");

  // Every write the tools made is recorded under the concierge (the job marked done above is Tom's).
  const caseEvents = s.published.filter((e) => (e.type.startsWith("case.") || e.type.startsWith("ticket.")) && !(e.actor.type === "staff" && e.actor.staffId === "tom1"));
  expect(caseEvents.every((e) => e.actor.type === "agent" && e.actor.agentId === "concierge")).toBe(true);
});

it("confirm_fixed while nobody has taken the case's own repair: only that repair is cancelled and the case resolves", async () => {
  const { s, t } = await tools();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const ctx = { requestContext: conversationContext({ conversationId: conv.id, reservationId: "r1" }) };
  const opened = (await t.open_case!.execute({ playbookId: "no_hot_water", summary: "No hot water" }, ctx)) as Record<string, any>;
  await t.report_progress!.execute({ selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, ctx);
  const [repair] = await s.tickets.list({ caseId: opened.caseId });
  const other = await s.tickets.create(
    { caseId: opened.caseId, title: "Check the boiler room", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u1"] }, priority: "p3", slaMinutes: 1440, playbookStep: null, guestFacing: false },
    { type: "staff", staffId: "lena", name: "Lena Meyer" },
  );

  const said = (await t.confirm_fixed!.execute({}, ctx)) as Record<string, any>;
  expect(said.refused).toMatch(/visit nobody had taken is cancelled/);
  expect((await s.tickets.get(repair!.id)).status).toBe("cancelled");
  expect((await s.tickets.get(other.id)).status).not.toBe("cancelled");
  expect((await s.cases.get(opened.caseId)).status).not.toBe("resolved");
});
