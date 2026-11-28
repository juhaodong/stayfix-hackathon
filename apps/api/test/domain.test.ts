import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CasesService } from "../src/domain/cases.service.js";
import type { ConversationsService } from "../src/domain/conversations.service.js";
import type { TicketsService } from "../src/domain/tickets.service.js";
import { createTestOrm, resetDb, services } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const tech: Actor = { type: "staff", staffId: "tom1", name: "Tom" };

let orm: MikroORM;
let rec: ReturnType<typeof services>;
let conversations: ConversationsService;
let cases: CasesService;
let tickets: TicketsService;

beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
  rec = services(orm);
  ({ conversations, cases, tickets } = rec);
});

async function openHotWaterCase() {
  const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  return cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water since 21:00" }, agent);
}

describe("conversations", () => {
  it("reuses the open conversation for a reservation", async () => {
    const a = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const b = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    expect(b.id).toBe(a.id);
  });

  it("hides internal notes from the guest view", async () => {
    const c = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await conversations.post(c.id, { role: "guest", text: "Cold water", audience: "everyone" }, { type: "guest" });
    await conversations.post(c.id, { role: "staff", text: "Check boiler model", audience: "team" }, { type: "system" });
    expect(await conversations.messages(c.id, { includeInternal: false })).toHaveLength(1);
    expect(await conversations.messages(c.id, { includeInternal: true })).toHaveLength(2);
    expect(rec.published.filter((e) => e.type === "message.received")).toHaveLength(2);
  });
});

describe("cases", () => {
  it("opens a case on the reservation's unit with the playbook's severity", async () => {
    const c = await openHotWaterCase();
    expect(c).toMatchObject({ reservationId: "r1", unitId: "u1", severity: "high", status: "triage" });
    expect(rec.published.map((e) => e.type)).toEqual(["conversation.started", "case.opened"]);
  });

  it("records status and guest status changes as events", async () => {
    const c = await openHotWaterCase();
    await cases.setStatus(c.id, "escalated", agent);
    await cases.setGuestStatus(c.id, "A technician is on the way.", agent);
    expect((await cases.get(c.id)).guestStatus).toBe("A technician is on the way.");
    expect(rec.published.map((e) => e.type)).toEqual(["conversation.started", "case.opened", "case.status_changed", "case.guest_status_set"]);
  });
});

describe("tickets", () => {
  it("creates tickets with increasing keys and an SLA deadline", async () => {
    const c = await openHotWaterCase();
    const scope = { kind: "unit" as const, unitId: "u1" };
    const a = await tickets.create({ caseId: c.id, title: "Fix boiler", description: "", team: "property_management", scope, priority: "p2", slaMinutes: 120, playbookStep: "fix_boiler", guestFacing: true }, agent);
    const b = await tickets.create({ caseId: c.id, title: "Check before arrival", description: "", team: "property_management", scope, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false }, agent);
    expect(a.key).toMatch(/^SF-\d+$/);
    expect(Number(b.key.slice(3))).toBe(Number(a.key.slice(3)) + 1);
    expect(Date.parse(a.dueAt!) - Date.parse(a.createdAt)).toBeGreaterThan(119 * 60_000);
    expect(b.dueAt).toBeNull();
  });

  it("walks a ticket through a technician's updates and keeps the timeline", async () => {
    const t = await tickets.create({ caseId: null, title: "Fix boiler", description: "", team: "property_management", scope: { kind: "reservation", reservationId: "r1", unitId: "u1" }, priority: "p2", slaMinutes: 120, playbookStep: null, guestFacing: false }, agent);
    await tickets.assign(t.key, { assignee: "Tom" }, tech);
    await tickets.changeStatus(t.key, { to: "acknowledged" }, tech);
    await tickets.setEta(t.key, { eta: new Date(Date.now() + 35 * 60_000).toISOString() }, tech);
    await tickets.changeScope(t.key, { scope: { kind: "unit", unitId: "u1" }, reason: "Next guest arrives tomorrow" }, agent);
    await tickets.changeStatus(t.key, { to: "done", reason: "Replaced the pressure valve" }, tech);

    const final = await tickets.get(t.key);
    expect(final).toMatchObject({ status: "done", assignee: "Tom", scope: { kind: "unit", unitId: "u1" } });
    expect(await tickets.timeline(t.id)).toEqual(await tickets.timeline(t.key));
    const timeline = await tickets.timeline(t.key);
    expect(timeline.map((e) => e.type)).toEqual([
      "ticket.created",
      "ticket.assigned",
      "ticket.status_changed",
      "ticket.eta_set",
      "ticket.scope_changed",
      "ticket.status_changed",
      "ticket.comment",
    ]);
  });

  it("serializes concurrent status changes on one ticket", async () => {
    const t = await tickets.create({ caseId: null, title: "x", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false }, agent);
    const results = await Promise.allSettled([
      tickets.changeStatus(t.id, { to: "acknowledged" }, tech),
      tickets.changeStatus(t.id, { to: "in_progress" }, { type: "staff", staffId: "U2", name: "Ana" }),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const moves = (await tickets.timeline(t.id)).filter((e) => e.type === "ticket.status_changed");
    // Each move starts where the previous one ended.
    expect(moves).toHaveLength(2);
    expect(moves[0]!.type === "ticket.status_changed" && moves[1]!.type === "ticket.status_changed" && moves[1]!.from).toBe(
      moves[0]!.type === "ticket.status_changed" && moves[0]!.to,
    );
  });

  it("rejects a status move the workflow doesn't allow", async () => {
    const t = await tickets.create({ caseId: null, title: "x", description: "", team: "cleaning", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, agent);
    await tickets.changeStatus(t.id, { to: "done" }, tech);
    await expect(tickets.changeStatus(t.id, { to: "in_progress" }, tech)).rejects.toThrow(/can't go from done to in_progress/);
  });

  it("finds tickets about a unit, including building-wide ones", async () => {
    await tickets.create({ caseId: null, title: "Lift broken", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false }, agent);
    await tickets.create({ caseId: null, title: "Only u2", description: "", team: "cleaning", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, agent);
    expect((await tickets.list({ unitId: "u1" })).map((t) => t.title)).toEqual(["Lift broken"]);
    expect(await tickets.list({ unitId: "u2", status: "open" })).toHaveLength(2);
  });

  it("returns the open case instead of opening a second one", async () => {
    const a = await openHotWaterCase();
    const b = await openHotWaterCase();
    expect(b.id).toBe(a.id);
  });

  it("publishes only after the write is stored", async () => {
    const seen: string[] = [];
    rec.emitter.on("domain", async () => {
      const count = await orm.em.fork().getConnection().execute<{ n: string }[]>("select count(*) as n from domain_event");
      seen.push(count[0]!.n);
    });
    await tickets.create({ caseId: null, title: "x", description: "", team: "cleaning", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, agent);
    await new Promise((r) => setTimeout(r, 50));
    // A ticket without a case opens a team case first: both events are stored before either is published.
    expect(seen).toEqual(["2", "2"]);
  });
});
