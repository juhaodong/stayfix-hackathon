import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { ReservationSchema } from "../src/entities/index.js";
import { StreamService } from "../src/stream/stream.service.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { createTestOrm, resetDb, services } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom0", name: "Tom" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena" };
const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };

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

async function hotWater() {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water!", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  return { s, conv, c, fix: tickets.find((t) => t.guestFacing)! };
}

it("asks the owner before a repair above their limit, and goes on when they approve", async () => {
  const { s, fix } = await hotWater();
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);

  // Within the €300 limit: noted, nothing blocks.
  const small = await s.owners.estimate(fix.id, { amountEur: 120 }, tom);
  expect(small).toMatchObject({ status: "acknowledged", costEstimateEur: 120, ownerApproval: null });

  const big = await s.owners.estimate(fix.id, { amountEur: 480, note: "Heat exchanger needs replacing" }, tom);
  expect(big.status).toBe("blocked");
  expect(big.ownerApproval).toMatchObject({ ownerId: "o1", status: "pending", amountEur: 480, reason: "Heat exchanger needs replacing" });

  const portal = new OwnerPortalService(orm.em);
  const overview = await portal.overview("o1");
  expect(overview.awaitingApproval.map((t) => t.key)).toEqual([fix.key]);
  expect(JSON.stringify(overview)).not.toContain("Anna"); // no guest names for owners
  expect(overview.units.find((u) => u.code === "U1")).toMatchObject({ occupied: true, openIssues: 1 });

  await expect(s.owners.decide(fix.id, "o2", { approved: true }, helga)).rejects.toThrow(/isn't waiting for you/);
  const approved = await s.owners.decide(fix.id, "o1", { approved: true, note: "Go ahead" }, helga);
  expect(approved).toMatchObject({ status: "acknowledged", ownerApproval: { status: "approved", note: "Go ahead" } });
  await expect(s.owners.decide(fix.id, "o1", { approved: false }, helga)).rejects.toThrow(/already approved/);

  // Asking again for the same amount needs no new approval.
  expect((await s.owners.estimate(fix.id, { amountEur: 450 }, tom)).status).toBe("acknowledged");
  const types = (await s.tickets.timeline(fix.id)).map((e) => e.type);
  expect(types).toEqual(expect.arrayContaining(["ticket.cost_estimated", "decision.requested", "decision.decided"]));
});

it("keeps the ticket blocked when the owner declines", async () => {
  const { s, fix } = await hotWater();
  await s.owners.estimate(fix.id, { amountEur: 900 }, tom);
  const declined = await s.owners.decide(fix.id, "o1", { approved: false, note: "Get a second quote" }, helga);
  expect(declined).toMatchObject({ status: "blocked", ownerApproval: { status: "declined" } });
  const comments = (await s.tickets.timeline(fix.id)).flatMap((e) => (e.type === "ticket.comment" ? [e.text] : []));
  expect(comments.at(-1)).toMatch(/Owner declined €900: Get a second quote/);
});

it("moves the guest to a free apartment, tells them how to get in, and keeps the repair for the next guest", async () => {
  const { s, conv, c, fix } = await hotWater();
  const options = await s.relocation.options(c.id);
  expect(options.map((o) => o.code)).toEqual(["U2"]); // free, same city, room for 2

  const { case: moved } = await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  expect(moved.status).toBe("resolved");
  expect(moved.guestStatus).toMatch(/Your new apartment is Unit u2/);

  const msgs = await s.conversations.messages(conv.id, { includeInternal: false });
  const told = msgs.at(-1)!;
  expect(told).toMatchObject({ role: "staff" });
  expect(told.text).toContain("Your code: **[door code]**");
  expect(told.text).not.toContain("123456");
  // The guest reads the code from `access_code` while the stay is on, and never after it.
  const stream = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const guestCopy = async () => (await stream.guestSnapshot(conv.id)).messages.find((m) => m.id === told.id)!.text;
  expect(await guestCopy()).toContain("Your code: **123456**");
  await orm.em.fork().nativeUpdate(ReservationSchema, { id: "r1" }, { lifecycleState: "completed" });
  expect(await guestCopy()).toContain("Your code: **••••**");

  const after = await s.tickets.get(fix.id);
  expect(after).toMatchObject({ status: "todo", guestFacing: false }); // still to fix, nobody waiting
  expect(s.published.some((e) => e.type === "reservation.relocated" && e.toUnitId === "u2")).toBe(true);

  // u1 is free now and u2 taken: the same move can't happen twice.
  await expect(s.relocation.relocate(c.id, { unitId: "u2" }, lena)).rejects.toThrow(/already closed/);
});
