import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, GuestStreamEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { JobViewService } from "../src/read/job-view.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTestOrm, resetDb, services, settle } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };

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

it("moves a conversation through the lanes and tells the guest who took over", async () => {
  const s = services(orm);
  const inbox = new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const lane = async () => (await inbox.of(conv.id)).view;
  const seen: GuestStreamEvent[] = [];
  const sub = streams.guest$(conv.id).subscribe((e) => seen.push(e));

  await s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
  expect(await lane()).toMatchObject({ lane: "ai_handling", case: null, guest: { name: "Anna Test" }, unit: { code: "U1" } });
  expect((await lane()).waitingSince).not.toBeNull();

  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  await s.conversations.post(conv.id, { role: "agent", text: "Let's try a reset.", audience: "everyone" }, agent);
  expect((await lane()).waitingSince).toBeNull();

  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  expect(await lane()).toMatchObject({ lane: "waiting_on_teams", openTickets: 1, case: { status: "escalated" } });

  await s.conversations.setMode(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
  expect(await lane()).toMatchObject({ lane: "needs_person", mode: "assisted", assigneeId: "lena" });
  expect((await streams.guestSnapshot(conv.id)).presence).toEqual({ mode: "assisted", staffName: "Lena", people: ["Lena"], asked: [] });

  await s.conversations.setMode(conv.id, { mode: "agent", assigneeId: null }, lena);
  await settle();
  sub.unsubscribe();
  const presence = seen.flatMap((e) => (e.type === "presence" ? [e.presence] : []));
  // Joining the room and starting to answer both tell the guest; she stays in the room after handing back.
  expect(presence[0]).toEqual({ mode: "assisted", staffName: "Lena", people: ["Lena"], asked: [] });
  expect(presence.at(-1)).toEqual({ mode: "agent", staffName: null, people: ["Lena"], asked: [] });
  expect(JSON.stringify(seen)).not.toContain("Meyer");

  const detail = await inbox.of(conv.id);
  expect(detail.messages.map((m) => m.role)).toEqual(["guest", "agent"]);
  expect(detail.tickets.map((t) => t.playbookStep)).toEqual(["fix_boiler"]);
});

it("flags a guest left waiting, but not a thank-you after the case is fixed", async () => {
  const s = services(orm);
  const inbox = new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const ago = (min: number) => async () => {
    // Aged by the code's clock (JS), not the database's: the two may differ under a faked clock.
    await orm.em.getConnection().execute(`update message set created_at = ? where conversation_id = ?`, [new Date(Date.now() - min * 60_000), conv.id]);
  };
  await s.conversations.post(conv.id, { role: "guest", text: "Hello? Anyone?", audience: "everyone" }, { type: "guest" });
  await ago(5)();
  expect((await inbox.of(conv.id)).view).toMatchObject({ lane: "needs_person" });

  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
  await s.conversations.post(conv.id, { role: "guest", text: "Thanks!", audience: "everyone" }, { type: "guest" });
  await ago(5)();
  expect((await inbox.of(conv.id)).view).toMatchObject({ lane: "resolved" });
});
