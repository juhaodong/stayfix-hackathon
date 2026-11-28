/**
 * The door code and the Wi-Fi password the concierge may give: the code from check-in day, the
 * Wi-Fi password while staying, neither after check-out. Reading them opens no case.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { conversationContext } from "@stayfix/agents";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { CaseSchema, ReservationSchema } from "../src/entities/index.js";
import { createTestOrm, resetDb, services, legacyReservation } from "./db.js";

const day = 86_400_000;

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
  const stay = (id: string, from: number, to: number, status: string) =>
    em.create(ReservationSchema, legacyReservation({ id, code: id.toUpperCase(), unit: "u2", guest: { name: `Guest ${id}`, email: `${id}@example.com`, language: "en" }, checkIn: new Date(Date.now() + from * day), checkOut: new Date(Date.now() + to * day), guests: 1, channel: "direct", status, purpose: "leisure" }) as never);
  stay("r_soon", 2, 5, "upcoming");
  stay("r_gone", -9, -4, "checked_out");
  await em.flush();
});

async function stayOf(reservationId: string) {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  const tools = (await agents.mastra.getAgent("concierge").listTools()) as Record<string, { execute: (input: unknown, ctx?: unknown) => Promise<unknown> }>;
  const conv = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
  const stay = (await tools.get_stay!.execute({}, { requestContext: conversationContext({ conversationId: conv.id, reservationId }) })) as Record<string, any>;
  return { stay, cases: () => orm.em.fork().count(CaseSchema, { conversation: conv.id }) };
}

it("before the stay: no code, no password, no case", async () => {
  const { stay, cases } = await stayOf("r_soon");
  expect(stay.unit.access.code).toBeNull();
  expect(stay.unit.wifi.password).toBeNull();
  expect(JSON.stringify(stay)).not.toContain("123456");
  expect(await cases()).toBe(0);
});

it("after the stay: neither, and no case", async () => {
  const { stay, cases } = await stayOf("r_gone");
  expect(stay.unit.access.code).toBeNull();
  expect(stay.unit.wifi.password).toBeNull();
  expect(JSON.stringify(stay)).not.toContain("123456");
  expect(await cases()).toBe(0);
});

it("during the stay: the code and the Wi-Fi password, still no case", async () => {
  const { stay, cases } = await stayOf("r1");
  expect(stay.unit.access.code).toBe("123456");
  expect(stay.unit.wifi).toMatchObject({ ssid: "test", password: "test" });
  expect(await cases()).toBe(0);
});
