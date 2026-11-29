import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CaseWorkflowService } from "../src/domain/case-workflow.service.js";
import type { CasesService } from "../src/domain/cases.service.js";
import type { ConversationsService } from "../src/domain/conversations.service.js";
import type { TicketsService } from "../src/domain/tickets.service.js";
import { ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf, legacyReservation } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const HOUR = 3_600_000;

let orm: MikroORM;
let conversations: ConversationsService;
let cases: CasesService;
let tickets: TicketsService;
let workflow: CaseWorkflowService;

beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
  const em = orm.em.fork();
  // Guest communication, with Lena on duty: the handover pulls her into the room.
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  // Give u1's boiler a model and add the next arrival in u1, 30h from now.
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Vaillant ecoTEC plus", selfHelpSteps: ["Press reset for 3 seconds."] }]);
  em.create(ReservationSchema, legacyReservation({
    id: "r_next",
    code: "R-NEXT",
    unit: "u1",
    guest: { name: "Next Guest", email: "next@example.com", language: "de" },
    checkIn: new Date(Date.now() + 30 * HOUR),
    checkOut: new Date(Date.now() + 80 * HOUR),
    guests: 2,
    channel: "airbnb",
    status: "upcoming",
    purpose: "leisure",
  }));
  await em.flush();
  ({ conversations, cases, tickets, workflow } = services(orm));
});

async function hotWaterCase(text = "There's no hot water at all") {
  const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
  return cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
}

describe("reservation context", () => {
  it("has the unit, building, next arrival and local time", async () => {
    const ctx = await workflow.reservationContext("r1");
    expect(ctx.unit.id).toBe("u1");
    expect(ctx.building.id).toBe("b1");
    expect(ctx.nextArrival?.externalId).toBe("R-NEXT");
    expect(ctx.localTime).toMatch(/^\w+day \d{2}:\d{2}$/);
  });
});

describe("escalate", () => {
  it("one supply: a guest asking for a person escalates the sibling case too, with its own repair", async () => {
    const water = await hotWaterCase("No hot water");
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const heating = await cases.open({ conversationId: conv.id, playbookId: "no_heating", summary: "No heating" }, agent);
    await workflow.escalate({ caseId: heating.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true }, agent);
    expect((await cases.get(water.id)).status).toBe("escalated");
    expect((await tickets.list({ caseId: water.id })).map((t) => t.playbookStep)).toContain("fix_boiler");
  });

  it("a colleague called on a follow-up still escalates the work when the playbook says so", async () => {
    const water = await hotWaterCase("Any update? Every tap is still cold.");
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await workflow.callPerson({ conversationId: conv.id, reservationId: "r1" }, { kind: "needs_answer", reason: "Anna asks when the hot water is fixed." }, agent);
    expect((await cases.get(water.id)).status).toBe("escalated");
    expect((await tickets.list({ caseId: water.id })).map((t) => t.playbookStep)).toContain("fix_boiler");
  });

  it("no heating and no hot water are one supply: escalating one escalates the other open case too", async () => {
    const water = await hotWaterCase("No hot water and the radiators are cold too");
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const heating = await cases.open({ conversationId: conv.id, playbookId: "no_heating", summary: "No heating" }, agent);
    await cases.setStatus(water.id, "self_serve", agent);
    await cases.setStatus(heating.id, "self_serve", agent);
    await workflow.escalate({ caseId: heating.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    expect((await cases.get(heating.id)).status).toBe("escalated");
    expect((await cases.get(water.id)).status).toBe("escalated");
    expect((await tickets.list({ caseId: water.id })).some((t) => t.team === "property_management")).toBe(true);
  });

  it("a job due before the next arrival is due before it from the start, not by its SLA", async () => {
    const em = orm.em.fork();
    const next = await em.findOneOrFail(ReservationSchema, "r_next");
    next.checkInAt = new Date(Date.now() + 5 * HOUR);
    await em.flush();
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await conversations.post(conv.id, { role: "guest", text: "The smoke detector keeps beeping", audience: "everyone" }, { type: "guest" });
    const c = await cases.open({ conversationId: conv.id, playbookId: "smoke_detector", summary: "Smoke detector beeping" }, agent);
    await workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    const job = (await tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "replace_detector")!;
    expect(Math.abs(new Date(job.dueAt!).getTime() - (next.checkInAt.getTime() - HOUR))).toBeLessThan(60_000);
  });

  it("keeps the guest in self-serve while no rule holds", async () => {
    const c = await hotWaterCase();
    const r = await workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, agent);
    expect(r).toMatchObject({ escalated: false, tickets: [], guestMessage: null });
    expect(r.case.status).toBe("self_serve");
  });

  it("opens the maintenance ticket when self-serve failed (follow-ups are the dispatcher's)", async () => {
    const c = await hotWaterCase();
    const r = await workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "Reset didn't help, pressure 0.5 bar" }, agent);
    expect(r.escalated).toBe(true);
    expect(r.reasons).toEqual(["self-serve steps did not help"]);
    expect(r.tickets.map((t) => [t.team, t.playbookStep, t.scope.kind])).toEqual([["property_management", "fix_boiler", "reservation"]]);
    expect(r.tickets[0]!.title).toBe("No hot water at Unit u1");
    expect(r.tickets[0]!.description).toContain("Vaillant ecoTEC plus");
    expect(r.case).toMatchObject({ status: "escalated", guestStatus: r.guestMessage });

    // The note is on the record for staff, not for the guest.
    const conv = r.case.conversationId;
    expect((await conversations.messages(conv, { includeInternal: true })).at(-1)?.text).toContain("pressure 0.5 bar");
    expect((await conversations.messages(conv, { includeInternal: false })).some((m) => m.text.includes("pressure"))).toBe(false);
  });

  it("doesn't open the same tickets twice", async () => {
    const c = await hotWaterCase();
    await workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    const again = await workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, agent);
    expect(again.escalated).toBe(true);
    expect(again.tickets).toEqual([]);
    expect(await tickets.list({ caseId: c.id })).toHaveLength(1);
  });

  it("escalates on a safety phrase without waiting for self-serve", async () => {
    const c = await hotWaterCase("No hot water and I smell gas near the boiler");
    const r = await workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, agent);
    expect(r.escalated).toBe(true);
    expect(r.reasons[0]).toMatch(/guest mentioned/);
  });

  it("sends cases without a playbook to guest comms", async () => {
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await cases.open({ conversationId: conv.id, playbookId: "other", summary: "Neighbour's dog barks all night" }, agent);
    const r = await workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, agent);
    expect(r.tickets).toHaveLength(1);
    expect(r.tickets[0]).toMatchObject({ team: "guest_communication", priority: "p2", scope: { kind: "reservation", reservationId: "r1" } });
    expect(r.tickets[0]!.title).toBe("Guest needs help at Unit u1: Neighbour's dog barks all night");
  });

  it("opens each ticket once when two escalations race", async () => {
    const c = await hotWaterCase();
    const input = { caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false };
    const results = await Promise.all([workflow.escalate(input, agent), workflow.escalate(input, agent), workflow.escalate(input, agent)]);
    expect(results.flatMap((r) => r.tickets)).toHaveLength(1);
    expect(await tickets.list({ caseId: c.id })).toHaveLength(1);
  });

  it("resolves when the guest confirms", async () => {
    const c = await hotWaterCase();
    const done = await workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    expect(done).toMatchObject({ status: "resolved", guestStatus: "Fixed — thanks for confirming." });
    // A new problem afterwards gets a new case.
    expect((await hotWaterCase()).id).not.toBe(c.id);
  });
});

it("stops promising the old ETA when the visit is blocked, and refuses an ETA on a closed ticket", async () => {
  const tech: Actor = { type: "staff", staffId: "tom1", name: "Tom" };
  const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const { tickets: opened } = await workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  const fix = opened.find((t) => t.guestFacing)!;
  await tickets.changeStatus(fix.id, { to: "acknowledged" }, tech);
  await tickets.setEta(fix.id, { eta: new Date(Date.now() + HOUR).toISOString() }, tech);
  await workflow.syncGuestStatus(c.id, tech);
  expect((await workflow.guestCaseView(c.id)).eta).not.toBeNull();

  await tickets.changeStatus(fix.id, { to: "blocked", reason: "Part on order" }, tech);
  await workflow.syncGuestStatus(c.id, tech);
  const view = await workflow.guestCaseView(c.id);
  expect(view.eta).toBeNull();
  expect(view.etaLocal).toBeNull();
  expect(view.guestStatus).toMatch(/is on hold for now/);

  await tickets.changeStatus(fix.id, { to: "cancelled" }, tech);
  await expect(tickets.setEta(fix.id, { eta: new Date().toISOString() }, tech)).rejects.toThrow(/no ETA needed/);
});

describe("guest stage", () => {
  const tech: Actor = { type: "staff", staffId: "tom1", name: "Tom" };
  const local = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }).format(new Date(iso));

  /** Escalated, the guest-facing ticket accepted and a time set. */
  async function withTime(playbookId: string) {
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await cases.open({ conversationId: conv.id, playbookId, summary: playbookId }, agent);
    const { tickets: opened } = await workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    const job = opened.find((t) => t.guestFacing)!;
    const eta = new Date(Date.now() + HOUR).toISOString();
    await tickets.changeStatus(job.id, { to: "acknowledged" }, tech);
    await tickets.setEta(job.id, { eta }, tech);
    await workflow.syncGuestStatus(c.id, tech);
    return { c, job, eta };
  }

  it("work done in the chat is 'working', not a visit, also with a time set", async () => {
    const { c, job, eta } = await withTime("wifi_down");
    expect(job.team).toBe("guest_communication");
    expect(await workflow.guestCaseView(c.id)).toMatchObject({ stage: "working", eta, etaLocal: local(eta), guestStatus: `We expect it back by ${local(eta)}.` });
  });

  it("a technician's visit is still 'visit'", async () => {
    const { c, job, eta } = await withTime("no_hot_water");
    expect(job.team).toBe("property_management");
    expect(await workflow.guestCaseView(c.id)).toMatchObject({ stage: "visit", eta, etaLocal: local(eta), guestStatus: `The technician expects to arrive around ${local(eta)}.` });
  });
});

it("gives guest comms a ticket when the guest asks for a person, closed by whoever takes over", async () => {
  const lena: Actor = { type: "staff", staffId: "lena", name: "Lena" };
  const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const r = await workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true, note: "Wants to talk to someone" }, agent);
  const handover = r.tickets.find((t) => t.team === "guest_communication");
  // The concierge pulls the colleague on duty into the room, and says why (team only).
  expect((await conversations.get(conv.id)).members.map((m) => m.id).sort()).toEqual(["fixie", "lena"]);
  // Fixie says it, team-only, in one name: no "concierge", no system line that looks public.
  const said = await conversations.messages(conv.id, { includeInternal: true });
  expect(said.map((m) => [m.role, m.internal, m.author?.name, m.text])).toEqual([
    ["agent", true, "Fixie", "Wants to talk to someone"],
    ["agent", true, "Fixie", "Fixie added Lena Meyer: Anna asked for a person."],
  ]);
  // The guest hears no name before the colleague who just joined has written to them.
  expect(r.guestMessage).toMatch(/a colleague will answer you here\.$/);
  expect(r.guestMessage).not.toMatch(/Lena/);
  // The status line is about the work: no name, no "is here".
  expect((await workflow.guestCaseView(c.id)).guestStatus).not.toMatch(/Lena|here now/);
  expect(await conversations.messages(conv.id, { includeInternal: false })).toEqual([]);
  expect(handover).toMatchObject({ playbookStep: "guest_asked_for_person", status: "todo", guestFacing: false });
  expect(handover!.description).toContain("Wants to talk to someone");

  // Asking again doesn't pile up tickets.
  await workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true }, agent);
  expect((await tickets.list({ caseId: c.id })).filter((t) => t.team === "guest_communication")).toHaveLength(1);

  // Every open hand-over of the conversation is answered.
  const closed = await workflow.closeHandover(conv.id, lena);
  expect(closed).toEqual([expect.objectContaining({ id: handover!.id, status: "done" })]);
  expect((await tickets.timeline(handover!.id)).some((e) => e.type === "ticket.comment" && e.text === "Lena answered the guest")).toBe(true);
  expect(await workflow.closeHandover(conv.id, lena)).toEqual([]);
});

describe("two problems open at once", () => {
  it("each gets its own case, and the guest's word closes the one they mean", async () => {
    const water = await hotWaterCase();
    await workflow.escalate({ caseId: water.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const wifi = await cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, agent);
    expect(wifi.id).not.toBe(water.id);

    // The technician marks the boiler done; the Wi-Fi is still being tried alone.
    const [boiler] = await tickets.list({ caseId: water.id });
    await tickets.changeStatus(boiler!.id, { to: "done" }, { type: "staff", staffId: "tom1", name: "Tom" });
    await conversations.post(conv.id, { role: "guest", text: "The hot water works now", audience: "everyone" }, { type: "guest" });
    await workflow.confirmByGuest(conv.id, agent);
    expect((await cases.get(water.id)).status).toBe("resolved");
    expect((await cases.get(wifi.id)).status).not.toBe("resolved");
  });

  it("closes the one whose steps the guest answers when the words name neither", async () => {
    const water = await hotWaterCase();
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await conversations.post(conv.id, { role: "guest", text: "And the Wi-Fi is down too", audience: "everyone" }, { type: "guest" });
    const wifi = await cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, agent);
    await cases.setStatus(wifi.id, "self_serve", agent);
    await new Promise((r) => setTimeout(r, 5));
    await cases.markStepsHanded(wifi.id, agent);
    await new Promise((r) => setTimeout(r, 5));
    await conversations.post(conv.id, { role: "guest", text: "That did it, thanks", audience: "everyone" }, { type: "guest" });
    const r = await workflow.confirmByGuest(conv.id, agent);
    expect(r.refused).toBeUndefined();
    expect((await cases.get(wifi.id)).status).toBe("resolved");
    expect((await cases.get(water.id)).status).not.toBe("resolved");
  });

  it("closes nothing and asks which when the guest's words name neither", async () => {
    const water = await hotWaterCase();
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const wifi = await cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, agent);
    await conversations.post(conv.id, { role: "guest", text: "It works now, thanks", audience: "everyone" }, { type: "guest" });
    const r = await workflow.confirmByGuest(conv.id, agent);
    expect(r.refused).toMatch(/which one works now/);
    expect((await cases.get(water.id)).status).not.toBe("resolved");
    expect((await cases.get(wifi.id)).status).not.toBe("resolved");
  });
});

describe("anything else, with a colleague already asked", () => {
  it("opens no review job beside the hand-over: the hand-over is the person's answer", async () => {
    const conv = await conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await conversations.post(conv.id, { role: "guest", text: "Can I extend my stay by a week?", audience: "everyone" }, { type: "guest" });
    await workflow.callPerson({ conversationId: conv.id, reservationId: "r1" }, { kind: "needs_answer", reason: "Anna asks to extend her stay by a week.", topic: "Stay extension" }, agent);
    const c = (await cases.openCaseOf(conv.id))!;
    await workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false, note: "Needs a desk." }, agent);
    const jobs = await tickets.list({ caseId: c.id });
    expect(jobs.map((t) => t.playbookStep)).toEqual(["guest_asked_for_person"]);
  });
});
