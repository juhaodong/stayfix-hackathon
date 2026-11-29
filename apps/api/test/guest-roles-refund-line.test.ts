/** The guest names a colleague by their own team, whatever job they hold; an approved refund reaches the guest's stream. */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, GuestStreamEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { DecidersService } from "../src/domain/deciders.js";
import { RefundsService } from "../src/domain/refunds.service.js";
import { guestGroupOf, loadGuestGroupFacts } from "../src/read/guest-group.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const lena = { type: "staff", staffId: "lena", name: "Lena Meyer" } as const;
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
  await em.flush();
});

async function handedOver() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water at all", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, concierge);
  await s.workflow.answerGuest(conv.id, { mode: "human", assigneeId: "lena" }, lena);
  await s.conversations.post(conv.id, { role: "staff", text: "I'll check the exact refund amount for you.", audience: "everyone" }, lena);
  await settle();
  return { s, settle, conv, c, fix: tickets.find((t) => t.guestFacing)! };
}

it("a guest-communication colleague who holds the repair is guest support to the guest, not a technician", async () => {
  const { s, settle, c, fix } = await handedOver();
  await s.tickets.take(fix.id, { assignee: "Lena Meyer" }, lena);
  await settle();
  const group = guestGroupOf((await loadGuestGroupFacts(orm.em.fork(), c.id))!, ["Lena"]);
  expect(group.members.find((m) => m.name === "Lena")).toMatchObject({ role: "support", side: "team" });
  expect(group.events.find((e) => e.kind === "accepted")).toMatchObject({ who: "Lena", role: "support" });
  // A technician of the maintenance team is still a technician.
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, lena);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await settle();
  const again = guestGroupOf((await loadGuestGroupFacts(orm.em.fork(), c.id))!, []);
  expect(again.members.find((m) => m.name === "Tom")).toMatchObject({ role: "technician" });
});

it("a refund approved from the room while a colleague answers reaches the guest's stream as a system line", async () => {
  const { s, settle, conv, c } = await handedOver();
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const seen: GuestStreamEvent[] = [];
  const sub = streams.guest$(conv.id).subscribe((e) => seen.push(e));
  const refunds = new RefundsService(orm.em, s.bus, s.conversations, s.cases, s.tickets, new DecidersService(orm.em));
  const d = await refunds.propose(c.id, { amountCents: 1100, reason: "No hot water until Monday" }, lena);
  await refunds.decide(d.id, { outcome: "approve" }, lena);
  await settle();
  await vi.waitFor(() => expect(seen.some((e) => e.type === "message" && e.message.text.startsWith("We are refunding €11"))).toBe(true), { timeout: 10_000, interval: 20 });
  sub.unsubscribe();
  const line = seen.flatMap((e) => (e.type === "message" ? [e.message] : [])).find((m) => m.text.startsWith("We are refunding €11"))!;
  expect(line).toMatchObject({ role: "system", audience: "everyone" });
});
