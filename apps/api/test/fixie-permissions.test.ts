/**
 * What Fixie may do per apartment: everything but opening the door is on when nobody set anything,
 * and today's behaviour stays; a permission switched off on the apartment (or its building or
 * property) makes Fixie hand the guest to a colleague instead. The apartment's own value wins.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { conversationContext } from "@stayfix/agents";
import { fixieRulesOf, type Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ApartmentDevicesService, deviceState } from "../src/domain/apartment-devices.service.js";
import { FixieRulesService } from "../src/domain/fixie-rules.service.js";
import { StayTimesService } from "../src/domain/stay-times.service.js";
import { VisitsService } from "../src/domain/visits/visits.service.js";
import { AppointmentSchema, BuildingSchema, EventSchema, MessageSchema, ReservationSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { createTeam, createTestOrm, resetDb, services, tomorrowAt } from "./db.js";

const ORG = "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f";
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const jonas: Actor = { type: "staff", staffId: "jonas", name: "Jonas Albrecht" };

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
  await createTeam(em, { manager: ORG, id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await createTeam(em, { manager: ORG, id: "t_pm", kind: "property_management", name: "Property Management", city: null, leadId: "jonas", people: [{ id: "jonas", name: "Jonas Albrecht" }] });
  const u = await em.findOneOrFail(UnitSchema, "u1");
  u.manager = em.getReference("Manager", ORG) as never;
  u.devices = [{ id: "dev-1", kind: "blinds", name: "Living room blinds" }];
  await em.flush();
});

/** The apartment's own choice for one permission. */
async function setOnUnit(permission: string, on: boolean) {
  const em = orm.em.fork();
  const u = await em.findOneOrFail(UnitSchema, "u1");
  u.fixie = { permissions: { ...(u.fixie?.permissions ?? {}), [permission]: on } };
  await em.flush();
}

function agentsWith() {
  const s = services(orm);
  const fixie = new FixieRulesService(orm.em, s.bus);
  const stayTimes = new StayTimesService(orm.em, s.bus, s.cases, s.tickets, s.conversations);
  const devices = new ApartmentDevicesService(orm.em, s.bus, s.conversations, s.workflow);
  const outside = { client: { enabled: true }, place: async () => ({ address: "Lindenhof 1", lat: 52.5, lng: 13.4, city: "Berlin" }), record: async () => undefined } as never;
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, outside, undefined, s.conversations, stayTimes, fixie, devices);
  return { s, agents, fixie };
}

async function scopeOf(s: ReturnType<typeof services>) {
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  return { conversationId: conv.id, reservationId: "r1" };
}

async function tool(agents: AgentsService, name: string, input: unknown, scope: { conversationId: string; reservationId: string }) {
  const tools = (await agents.mastra.getAgent("concierge").listTools()) as Record<string, { execute: (input: unknown, ctx?: unknown) => Promise<unknown> }>;
  return (await tools[name]!.execute(input, { requestContext: conversationContext(scope) })) as Record<string, any>;
}

const colleagueCalled = async () => (await orm.em.fork().count(TicketSchema, { playbookStep: "guest_asked_for_person" })) > 0;

describe("the rules", () => {
  it("defaults: everything on but opening the door, the manager's refund limit", () => {
    const r = fixieRulesOf({});
    expect(Object.entries(r.permissions).filter(([, v]) => !v.on).map(([k]) => k)).toEqual(["open_door"]);
    expect(r.refundMaxEur).toEqual({ value: null, from: "default" });
  });

  it("the apartment's own value wins over the building's, which wins over the property's", () => {
    const r = fixieRulesOf({ unit: { permissions: { nearby_places: true } }, building: { permissions: { nearby_places: false, share_codes: false } }, property: { permissions: { share_codes: true, late_check_out: false }, refundMaxEur: 50 } });
    expect(r.permissions.nearby_places).toEqual({ on: true, from: "unit" });
    expect(r.permissions.share_codes).toEqual({ on: false, from: "building" });
    expect(r.permissions.late_check_out).toEqual({ on: false, from: "property" });
    expect(r.refundMaxEur).toEqual({ value: 50, from: "property" });
  });
});

describe("share codes", () => {
  it("on (default): the code and the Wi-Fi password, as before", async () => {
    const { s, agents } = agentsWith();
    const stay = await tool(agents, "get_stay", {}, await scopeOf(s));
    expect(stay.unit.access.code).toBe("123456");
    expect(stay.unit.wifi.password).toBe("test");
  });

  it("off on the building: neither reaches Fixie", async () => {
    const em = orm.em.fork();
    const u = await em.findOneOrFail(UnitSchema, "u1", { populate: ["building"] });
    const b = await em.findOneOrFail(BuildingSchema, u.building.id);
    b.fixie = { permissions: { share_codes: false } };
    await em.flush();
    const { s, agents } = agentsWith();
    const stay = await tool(agents, "get_stay", {}, await scopeOf(s));
    expect(stay.unit.access.code).toBeNull();
    expect(stay.unit.wifi.password).toBeNull();
    expect(JSON.stringify(stay)).not.toContain("123456");
  });
});

describe("late check-out", () => {
  beforeEach(async () => {
    const em = orm.em.fork();
    const r = await em.findOneOrFail(ReservationSchema, "r1");
    r.checkOutAt = tomorrowAt(10);
    r.departureDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(tomorrowAt(10));
    r.checkOutTime = "10:00";
    await em.flush();
  });

  it("on (default): Fixie grants it itself", async () => {
    const { s, agents } = agentsWith();
    const scope = await scopeOf(s);
    expect((await tool(agents, "stay_times", {}, scope)).fixieMay).toContain("late_check_out");
    const r = await tool(agents, "change_stay_times", { change: "late_check_out", time: "12:00" }, scope);
    expect(r.changed).toBe(true);
    expect(await colleagueCalled()).toBe(false);
  });

  it("off: not Fixie's to grant; a colleague is asked and the stay stays as booked", async () => {
    await setOnUnit("late_check_out", false);
    const { s, agents } = agentsWith();
    const scope = await scopeOf(s);
    expect((await tool(agents, "stay_times", {}, scope)).fixieMay).not.toContain("late_check_out");
    const r = await tool(agents, "change_stay_times", { change: "late_check_out", time: "12:00" }, scope);
    expect(r).toMatchObject({ changed: false, reason: "A colleague decides a later check-out in this apartment." });
    expect(await colleagueCalled()).toBe(true);
    expect((await orm.em.fork().findOneOrFail(ReservationSchema, "r1")).checkOutTime).toBe("10:00");
  });
});

describe("places nearby", () => {
  it("on (default): the apartment's place is there to search from", async () => {
    const { s, agents } = agentsWith();
    expect(await agents.deps.outsideWorld!.place(await scopeOf(s))).toMatchObject({ city: "Berlin" });
    expect(await colleagueCalled()).toBe(false);
  });

  it("off: no place to search from, and a colleague is asked", async () => {
    await setOnUnit("nearby_places", false);
    const { s, agents } = agentsWith();
    expect(await agents.deps.outsideWorld!.place(await scopeOf(s))).toBeNull();
    expect(await colleagueCalled()).toBe(true);
  });
});

describe("devices", () => {
  it("on (default): the blinds open, recorded as device.set and shown in the guest's chat", async () => {
    const { s, agents } = agentsWith();
    const scope = await scopeOf(s);
    const r = await tool(agents, "set_device", { kind: "blinds", state: "open" }, scope);
    expect(r).toMatchObject({ done: true });
    expect(s.published.filter((e) => e.type === "device.set")).toMatchObject([{ kind: "blinds", state: "open", unitId: "u1", deviceId: "dev-1" }]);
    const shown = await orm.em.fork().find(MessageSchema, { conversation: scope.conversationId, audience: "everyone" });
    expect(shown.find((m) => m.parts?.some((p) => p.type === "device"))).toMatchObject({ text: "Blinds open", ruleLine: true, parts: [{ type: "device", kind: "blinds", state: "open" }] });
  });

  it("off: nothing is set; a colleague is asked", async () => {
    await setOnUnit("device_blinds", false);
    const { s, agents } = agentsWith();
    const r = await tool(agents, "set_device", { kind: "blinds", state: "closed" }, await scopeOf(s));
    expect(r).toMatchObject({ done: false, reason: "A colleague sets it in this apartment." });
    expect(s.published.some((e) => e.type === "device.set")).toBe(false);
    expect(await colleagueCalled()).toBe(true);
  });

  it("a device the apartment does not have, or a state it cannot take: refused, nobody asked", async () => {
    const { s, agents } = agentsWith();
    const scope = await scopeOf(s);
    expect(await tool(agents, "set_device", { kind: "heating", state: "21" }, scope)).toMatchObject({ done: false, reason: "This apartment has no such device." });
    expect(await tool(agents, "set_device", { kind: "blinds", state: "half" }, scope)).toMatchObject({ done: false });
    expect(await colleagueCalled()).toBe(false);
  });
});

describe("book a technician", () => {
  const concierge: Actor = { type: "agent", agentId: "concierge" };
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  async function offered() {
    const s = services(orm);
    const visits = new VisitsService(orm.em, s.bus, s.tickets, s.workflow);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
    const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
    const fix = tickets.find((t) => t.guestFacing)!;
    await s.tickets.assign(fix.id, { assignee: "Jonas Albrecht" }, jonas);
    await visits.record(fix.key, { options: [{ start: inDays(0.5) }, { start: inDays(1) }], personId: "jonas" }, jonas);
    return { visits, conv };
  }
  const asked = () => orm.em.fork().count(TicketSchema, { playbookStep: "guest_asked_for_person" });
  const booked = async () => (await orm.em.fork().find(AppointmentSchema, {})).some((a) => a.status === "booked");

  it("on (default): the time the guest picks is booked", async () => {
    const { visits, conv } = await offered();
    const before = await asked();
    await visits.pick(conv.id, 0, { type: "guest" });
    expect(await booked()).toBe(true);
    expect(await asked()).toBe(before);
  });

  it("off: nothing is booked; a colleague books it with the technician", async () => {
    await setOnUnit("book_technician", false);
    const { visits, conv } = await offered();
    const before = await asked();
    const say = await visits.pick(conv.id, 0, { type: "guest" });
    expect(await booked()).toBe(false);
    expect(say).not.toBeNull();
    expect(await asked()).toBeGreaterThanOrEqual(Math.max(before, 1));
  });
});

describe("a device's state", () => {
  it("only states the device takes: a whole temperature from 16 to 26, open or closed, on or off", () => {
    expect(deviceState("heating", "21")).toBe("21");
    expect(deviceState("heating", "21abc")).toBeNull();
    expect(deviceState("heating", "21.5")).toBeNull();
    expect(deviceState("heating", "0x15")).toBeNull();
    expect(deviceState("heating", "21.0")).toBeNull();
    expect(deviceState("heating", "30")).toBeNull();
    expect(deviceState("blinds", " Open ")).toBe("open");
    expect(deviceState("lights", "dim")).toBeNull();
  });
});

describe("changing them", () => {
  it("a lead of the apartment's manager switches one off; the event says so and the tab lists it", async () => {
    const { s, fixie } = agentsWith();
    const code = (await orm.em.fork().findOneOrFail(UnitSchema, "u1")).idReference;
    await fixie.change(code, { permission: "share_codes", on: false }, jonas);
    const view = await fixie.view(code, jonas);
    expect(view.rules.permissions.share_codes).toEqual({ on: false, from: "unit" });
    expect(view.mayEdit).toBe(true);
    expect(view.changes[0]).toMatchObject({ who: "Jonas Albrecht", text: "Share door, key box and Wi-Fi codes: off" });
    expect(s.published.filter((e) => e.type === "unit.fixie_changed")).toMatchObject([{ unitId: "u1", permission: "share_codes", on: false }]);
    await fixie.change(code, { permission: "share_codes", on: null }, jonas);
    expect((await fixie.view(code, jonas)).rules.permissions.share_codes).toEqual({ on: true, from: "default" });
  });

  it("anyone else may read them but not change them", async () => {
    const { fixie } = agentsWith();
    const code = (await orm.em.fork().findOneOrFail(UnitSchema, "u1")).idReference;
    expect((await fixie.view(code, lena)).mayEdit).toBe(false);
    await expect(fixie.change(code, { permission: "share_codes", on: false }, lena)).rejects.toThrow(/Only a lead/);
    expect(await orm.em.fork().count(EventSchema, { type: "unit.fixie_changed" })).toBe(0);
  });
});
