import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, GuestStreamEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { workProgress } from "../src/domain/guest-view.js";
import { ManagerSchema, ReservationSchema, TeamSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { GuestController } from "../src/http/guest.controller.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services, settle, equipmentOf, legacyReservation } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const tech: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const PHONE = "+49 30 5550 1000";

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
  (await em.findOneOrFail(ManagerSchema, "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f")).onDutyPhone = PHONE;
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "router", model: "FritzBox", selfHelpSteps: ["Unplug the router for 10 seconds."] }]);
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_l", kind: "property_management", name: "Local Ops Berlin", city: "Berlin", people: [] });
  await em.flush();
});

async function openCase(playbookId: string) {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "help", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId, summary: playbookId }, agent);
  return { s, conv, c };
}

it("says how the work goes, so the headline can match the line (progress)", () => {
  const soon = new Date(Date.now() + 30 * 60_000);
  const past = new Date(Date.now() - 30 * 60_000);
  expect(workProgress(null)).toBeUndefined();
  expect(workProgress({ status: "todo", eta: null })).toBe("waiting");
  expect(workProgress({ status: "todo", eta: soon })).toBe("coming");
  expect(workProgress({ status: "acknowledged", eta: null })).toBe("coming");
  expect(workProgress({ status: "acknowledged", eta: past }, true)).toBe("late");
  expect(workProgress({ status: "in_progress", eta: past })).toBe("started");
  expect(workProgress({ status: "acknowledged", eta: null, team: "guest_communication" })).toBe("started");
  expect(workProgress({ status: "todo", eta: soon, team: "guest_communication" })).toBe("coming");
  expect(workProgress({ status: "blocked", eta: soon }, true)).toBe("on_hold");
  expect(workProgress({ status: "done", eta: null })).toBeUndefined();
});

it("an urgent problem carries the number to call while it is open; steps, progress and the lock's own answers", async () => {
  const { s, conv, c } = await openCase("locked_out");
  // A question first: no steps handed yet, so nothing to have tried.
  await s.conversations.post(conv.id, { role: "agent", text: "Are you at the building door or the apartment door?", audience: "everyone" }, agent);
  expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ tryingSteps: false, callUs: PHONE });
  // The steps, in Fixie's words around them, recorded by the concierge when it gives them:
  // now there is something to have tried.
  await s.cases.markStepsHanded(c.id, agent);
  await s.conversations.post(conv.id, { role: "agent", text: "Let's try this:\n1. Press the lock's wake button (or touch the keypad) until it lights up.\n2. Type the code slowly.", audience: "everyone" }, agent);
  expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ tryingSteps: true, callUs: PHONE });
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, agent);
  const visit = tickets.find((t) => t.guestFacing)!;
  expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ stage: "visit", progress: "waiting", tryingSteps: false, callUs: PHONE });
  await s.tickets.changeStatus(visit.id, { to: "acknowledged" }, tech);
  await s.tickets.setEta(visit.id, { eta: new Date(Date.now() + 20 * 60_000).toISOString() }, tech);
  expect((await s.workflow.guestCaseView(c.id)).progress).toBe("coming");
  // The time passed and nobody started (the sweep marks it): late, as the line says.
  const em = orm.em.fork();
  const row = await em.findOneOrFail(TicketSchema, visit.id);
  row.eta = new Date(Date.now() - 60_000);
  row.etaMissedFor = row.eta;
  await em.flush();
  expect((await s.workflow.guestCaseView(c.id)).progress).toBe("late");
  await s.tickets.changeStatus(visit.id, { to: "done" }, tech);
  await s.workflow.syncGuestStatus(c.id, agent);
  const confirm = await s.workflow.guestCaseView(c.id);
  expect(confirm).toMatchObject({ stage: "confirm", confirmReplies: ["Yes, I'm in", "No, still locked out"], callUs: PHONE });
  expect(confirm.progress).toBeUndefined();
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
  const fixed = await s.workflow.guestCaseView(c.id);
  expect(fixed.stage).toBe("fixed");
  expect(fixed.callUs).toBeUndefined();
});

it("a problem that is not urgent has no number; the default answers; no steps means nothing to try", async () => {
  const wifi = await openCase("wifi_down");
  expect((await wifi.s.workflow.guestCaseView(wifi.c.id)).tryingSteps).toBe(false);
  // The apartment's own router step, as the rules concierge numbers it.
  await wifi.s.cases.markStepsHanded(wifi.c.id, agent);
  await wifi.s.conversations.post(wifi.conv.id, { role: "agent", text: "A quick restart:\n1. Unplug the router for 10 seconds.", audience: "everyone" }, agent);
  expect(await wifi.s.workflow.guestCaseView(wifi.c.id)).toMatchObject({ tryingSteps: true });
  expect((await wifi.s.workflow.guestCaseView(wifi.c.id)).callUs).toBeUndefined();
  // A colleague raises it to critical: urgent for the guest too.
  await wifi.s.cases.setSeverity(wifi.c.id, "critical", lena);
  expect((await wifi.s.workflow.guestCaseView(wifi.c.id)).callUs).toBe(PHONE);
  await wifi.s.cases.setSeverity(wifi.c.id, "medium", lena);
  const { tickets } = await wifi.s.workflow.escalate({ caseId: wifi.c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, agent);
  const visit = tickets.find((t) => t.guestFacing)!;
  await wifi.s.tickets.changeStatus(visit.id, { to: "blocked", reason: "waiting for the provider" }, tech);
  expect((await wifi.s.workflow.guestCaseView(wifi.c.id)).progress).toBe("on_hold");
  await wifi.s.tickets.changeStatus(visit.id, { to: "done" }, tech);
  await wifi.s.workflow.syncGuestStatus(wifi.c.id, agent);
  expect((await wifi.s.workflow.guestCaseView(wifi.c.id)).confirmReplies).toEqual(["Yes, it works", "No, still not working"]);

  await resetDb(orm);
  const noise = await openCase("noise_at_night");
  expect((await noise.s.workflow.guestCaseView(noise.c.id)).tryingSteps).toBe(false);
});

it("a colleague asked is not a colleague here: joined when they write to the guest", async () => {
  const { s, conv, c } = await openCase("other");
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const seen: GuestStreamEvent[] = [];
  const sub = streams.guest$(conv.id).subscribe((e) => seen.push(e));

  await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true, note: "Guest is angry about the bill" }, agent);
  await settle();
  expect((await streams.guestSnapshot(conv.id)).presence).toMatchObject({ people: [], asked: ["Lena"] });
  const asked = seen.filter((e) => e.type === "presence").at(-1);
  expect(asked).toMatchObject({ presence: { people: [], asked: ["Lena"] } });

  // A team note does not make her here.
  await s.conversations.post(conv.id, { role: "staff", text: "Looking at the bill first", audience: "team" }, lena);
  await settle();
  expect((await streams.guestSnapshot(conv.id)).presence.people).toEqual([]);

  // Her first words to the guest: the message, then the presence with her in it.
  await s.conversations.post(conv.id, { role: "staff", text: "Hi Anna, I'm Lena.", audience: "everyone" }, lena);
  await settle();
  sub.unsubscribe();
  const i = seen.findIndex((e) => e.type === "message" && e.message.text === "Hi Anna, I'm Lena.");
  expect(i).toBeGreaterThan(-1);
  expect(seen[i + 1]).toMatchObject({ type: "presence", presence: { people: ["Lena"], asked: [] } });
  expect((await streams.guestSnapshot(conv.id)).presence).toMatchObject({ people: ["Lena"], asked: [] });

  // Guest-safe: first names only, no team, no note.
  const serialized = JSON.stringify([seen, await streams.guestSnapshot(conv.id)]);
  for (const secret of ["Meyer", "Guest Communication", "guest_communication", "angry about the bill", "Looking at the bill"]) expect(serialized, secret).not.toContain(secret);
});

it("taking over the answering makes a colleague here without a message", async () => {
  const { s, conv, c } = await openCase("other");
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true }, agent);
  await s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
  expect((await streams.guestSnapshot(conv.id)).presence).toMatchObject({ mode: "assisted", people: ["Lena"], asked: [] });
  // Handing back to Fixie while staying in the room: she was here, she is not "asked" again.
  await s.workflow.answerGuest(conv.id, { mode: "agent", assigneeId: null }, lena);
  expect((await streams.guestSnapshot(conv.id)).presence).toMatchObject({ mode: "agent", people: ["Lena"], asked: [] });
});

it("one guest per apartment link: nobody in house says so, a remembered stay counts only after a move out of that apartment", async () => {
  const s = services(orm);
  const guest = new GuestController(orm.em, s.conversations, s.workflow);
  const em = orm.em.fork();
  const day = 86_400_000;
  em.create(ReservationSchema, legacyReservation({
    id: "r2",
    code: "R-2",
    unit: "u2",
    guest: { name: "Ben Other", email: "ben@example.com", language: "en" },
    checkIn: new Date(Date.now() - day),
    checkOut: new Date(Date.now() + 2 * day),
    guests: 1,
    channel: "direct",
    status: "in_house",
    purpose: "leisure",
  }));
  await em.flush();

  // Each link, its own guest.
  expect((await guest.session({ unitCode: "U1" })).stay.reservation.code).toBe("R-1");
  expect((await guest.session({ unitCode: "U2" })).stay.reservation.code).toBe("R-2");
  // A stay this device found for another apartment is never offered for this one.
  expect((await guest.session({ unitCode: "U1", reservationCode: "R-2" })).stay.reservation.code).toBe("R-1");

  // Ben checks out: nobody lives in Unit u2, and Anna's stay (found for Unit u1) is not shown for Unit u2.
  (await em.findOneOrFail(ReservationSchema, "r2")).lifecycleState = "completed";
  await em.flush();
  await expect(guest.session({ unitCode: "U2" })).rejects.toThrow(/No stay/);
  await expect(guest.session({ unitCode: "U2", reservationCode: "R-1" })).rejects.toThrow(/No stay/);

  // Anna is moved from U1 to U2: her old link with her remembered stay still finds her…
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  expect((await guest.session({ unitCode: "U1", reservationCode: "R-1" })).stay.reservation.code).toBe("R-1");
  // …and the old link without it, or with someone else's, is an empty apartment.
  await expect(guest.session({ unitCode: "U1" })).rejects.toThrow(/No stay/);
  await expect(guest.session({ unitCode: "U1", reservationCode: "R-2" })).rejects.toThrow(/No stay/);
  // The new apartment's link is hers now.
  expect((await guest.session({ unitCode: "U2" })).stay.reservation.code).toBe("R-1");
});

it("asked lasts while the case it was for is open, and only for a colleague pulled in for the guest", async () => {
  const { s, conv, c } = await openCase("other");
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const presence = async () => (await streams.guestSnapshot(conv.id)).presence;
  const seen: GuestStreamEvent[] = [];
  const sub = streams.guest$(conv.id).subscribe((e) => seen.push(e));

  // Joining by oneself, a team note, a job taken: nobody was asked for the guest.
  const jonas: Actor = { type: "staff", staffId: "jonas", name: "Jonas Becker" };
  await s.conversations.setMember(conv.id, { id: "jonas", name: "Jonas Becker" }, true, jonas);
  await s.conversations.post(conv.id, { role: "staff", text: "Looking into it", audience: "team" }, { type: "staff", staffId: "mara", name: "Mara Keller" });
  await s.conversations.setMember(conv.id, { id: "kai", name: "Kai Vogel" }, true, { type: "system" });
  expect(await presence()).toMatchObject({ people: [], asked: [] });

  // Asked for the guest: shown while the case is open.
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true }, agent);
  expect((await presence()).asked).toEqual(["Lena"]);

  // Solved without her: the ask is over, and the stream says so.
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
  await settle();
  sub.unsubscribe();
  expect(await presence()).toMatchObject({ people: [], asked: [] });
  expect(seen.filter((e) => e.type === "presence").at(-1)).toMatchObject({ presence: { asked: [] } });

  // A later problem starts without anyone asked (she is still a member of the room).
  await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "wifi" }, agent);
  expect(await presence()).toMatchObject({ people: [], asked: [] });
});

it("leaving ends an ask; a colleague invited by another colleague is asked", async () => {
  const { s, conv } = await openCase("other");
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  await s.conversations.setMember(conv.id, { id: "jonas", name: "Jonas Becker" }, true, lena);
  expect((await streams.guestSnapshot(conv.id)).presence.asked).toEqual(["Jonas"]);
  await s.conversations.setMember(conv.id, { id: "jonas", name: "Jonas Becker" }, false, lena);
  expect((await streams.guestSnapshot(conv.id)).presence.asked).toEqual([]);
});

it("a moved guest's link stays theirs when the old apartment is let again; future and overlapping stays", async () => {
  const s = services(orm);
  const guest = new GuestController(orm.em, s.conversations, s.workflow);
  const em = orm.em.fork();
  const day = 86_400_000;
  const stay = (id: string, unit: string, name: string, fromDays: number, status: "in_house" | "upcoming") =>
    em.create(ReservationSchema, legacyReservation({
      id,
      code: id.toUpperCase(),
      unit,
      guest: { name, email: `${id}@example.com`, language: "en" },
      checkIn: new Date(Date.now() + fromDays * day),
      checkOut: new Date(Date.now() + (fromDays + 3) * day),
      guests: 1,
      channel: "direct",
      status,
      purpose: "leisure",
    }));
  // A guest booked for next week in Unit u1: never shown before they are in house.
  stay("r_future", "u1", "Fay Future", 7, "upcoming");
  await em.flush();
  expect((await guest.session({ unitCode: "U1" })).stay.reservation.code).toBe("R-1");

  // Anna (U1) is moved to U2; U1 is let again while her stay goes on.
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  stay("r_next", "u1", "Nico Next", 0, "in_house");
  await em.flush();
  // Her tab (it remembers R-1 for Unit u1) keeps her; a tab with no memory of U1 gets the new guest.
  expect((await guest.session({ unitCode: "U1", reservationCode: "R-1" })).stay.reservation.code).toBe("R-1");
  expect((await guest.session({ unitCode: "U1" })).stay.reservation.code).toBe("R_NEXT");

  // Two stays in house in one apartment at once: each tab keeps its own; without memory, the latest arrival.
  stay("r_over", "u2", "Olga Overlap", -0.5, "in_house");
  await em.flush();
  expect((await guest.session({ unitCode: "U2", reservationCode: "R-1" })).stay.reservation.code).toBe("R-1");
  expect((await guest.session({ unitCode: "U2", reservationCode: "R_OVER" })).stay.reservation.code).toBe("R_OVER");
  expect((await guest.session({ unitCode: "U2" })).stay.reservation.code).toBe("R_OVER");
  // A remembered stay from another apartment is never this one's.
  expect((await guest.session({ unitCode: "U2", reservationCode: "R_NEXT" })).stay.reservation.code).toBe("R_OVER");
});
