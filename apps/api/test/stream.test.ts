import type { MikroORM } from "@mikro-orm/postgresql";
import { GuestMessage, GuestStreamEvent, type Actor, type DomainEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { DispatcherReaction } from "../src/reactions/dispatcher.reaction.js";
import { GuestStatusReaction } from "../src/reactions/guest-status.reaction.js";
import { SlaSweeper } from "../src/sla/sla.sweeper.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services, settle, equipmentOf, legacyReservation } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const tech: Actor = { type: "staff", staffId: "tom1", name: "Tom" };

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
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Vaillant ecoTEC plus", selfHelpSteps: ["Press reset."] }]);
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_maint", kind: "property_management", name: "Maintenance Berlin", city: "Berlin" });
  for (const [id, unit, inHours, name] of [
    ["r2", "u2", -2, "Other Guest"],
    ["r_next", "u1", 30, "Next Guest"],
  ] as const) {
    em.create(ReservationSchema, legacyReservation({
      id,
      code: id.toUpperCase(),
      unit,
      guest: { name, email: `${id}@example.com`, language: "en" },
      checkIn: new Date(Date.now() + inHours * 3_600_000),
      checkOut: new Date(Date.now() + (inHours + 48) * 3_600_000),
      guests: 1,
      channel: "direct",
      status: inHours < 0 ? "in_house" : "upcoming",
      purpose: "leisure",
    }));
  }
  await em.flush();
});

it("walks the hot-water case through people's work; the guest sees only their status line", async () => {
  const s = services(orm);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const reaction = new GuestStatusReaction(s.workflow);
  const dispatcher = new DispatcherReaction(s.workflow);
  // Every reaction is awaited before the next step: the guest's line is derived from the
  // state when the reaction runs, so a reaction still pending when the next command commits (the
  // job marked done) reads that later state and the line in between is never set. A fixed sleep
  // was not enough under a full run's load: that was the flake.
  const running: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => {
    running.push(reaction.handle(e), dispatcher.handle(e));
  });
  const drain = async () => {
    for (let n = 0; n < running.length; ) {
      const batch = running.slice(n);
      n = running.length;
      await Promise.all(batch);
    }
  };
  // The guest stream reads the case as it is when it handles an event, so it must have shown a line
  // before the work moves on: wait for that line (a condition, not a time).
  const shown = async (line: string) => {
    await drain();
    await vi.waitFor(() => expect(guestSeen.flatMap((e) => (e.type === "case" ? [e.case.guestStatus] : []))).toContain(line), { timeout: 10_000, interval: 10 });
  };

  const mine = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const other = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
  const guestSeen: GuestStreamEvent[] = [];
  const staffSeen: DomainEvent[] = [];
  const subs = [streams.guest$(mine.id).subscribe((e) => guestSeen.push(e)), streams.conversationEvents$(mine.id).subscribe((e) => staffSeen.push(e))];

  await s.conversations.post(mine.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
  await s.conversations.post(other.id, { role: "guest", text: "Wifi is down", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: mine.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const esc = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "Pressure gauge at 0.4 bar" }, agent);
  await shown("Thanks for trying. I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way.");
  const fix = esc.tickets[0];
  const precheck = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "precheck_next_arrival");
  expect(fix?.guestFacing).toBe(true);
  expect(precheck?.guestFacing).toBe(false); // opened by the dispatcher (next guest in 30 h)

  // The follow-up ticket's ETA must not be shown as "the technician's arrival".
  await s.tickets.setEta(precheck!.id, { eta: new Date(Date.now() + 20 * 3_600_000).toISOString() }, tech);
  await s.tickets.changeStatus(fix!.id, { to: "acknowledged" }, tech);
  await shown("A technician has taken your case.");
  const eta = new Date(Date.now() + 35 * 60_000);
  const etaLocal = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }).format(eta);
  await s.tickets.setEta(fix!.id, { eta: eta.toISOString() }, tech);
  await shown(`The technician expects to arrive around ${etaLocal}.`);
  // The time passes with nobody started: the sweep marks it, the guest reads that it takes
  // longer (accepted without an assignee: nobody to name).
  await new SlaSweeper(s.tickets).sweep(new Date(eta.getTime() + 60_000));
  await shown("This is taking longer than we said. We're checking, and I'll write to you here.");
  await s.tickets.comment(fix!.id, { text: "Bring a spare pressure valve", internal: true }, tech);
  await s.tickets.changeStatus(fix!.id, { to: "done" }, tech);
  await shown("The technician marked the boiler as fixed. Is the water hot now?");
  await vi.waitFor(() => expect(guestSeen.some((e) => e.type === "message" && e.message.text.includes("Is the water hot now?"))).toBe(true), { timeout: 10_000, interval: 10 });
  subs.forEach((x) => x.unsubscribe());

  const lines = guestSeen.flatMap((e) => (e.type === "case" ? [e.case.guestStatus] : []));
  expect(lines).toContain("Thanks for trying. I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way.");
  expect(lines).toContain("A technician has taken your case.");
  expect(lines).toContain(`The technician expects to arrive around ${etaLocal}.`);
  expect(lines).toContain("This is taking longer than we said. We're checking, and I'll write to you here.");
  expect(lines.at(-1)).toBe("The technician marked the boiler as fixed. Is the water hot now?");
  // the work's news came as Fixie's messages too, the line's own sentences (time, delay).
  const updates = guestSeen.flatMap((e) => (e.type === "message" && e.message.kind === "update" ? [e.message.text] : []));
  expect(updates).toContain(`The technician expects to arrive around ${etaLocal}.`);
  expect(updates).toContain("This is taking longer than we said. We're checking, and I'll write to you here.");
  const withEta = guestSeen.filter((e) => e.type === "case" && e.case.eta);
  expect(withEta.every((e) => e.type === "case" && e.case.eta === eta.toISOString())).toBe(true);
  // The concierge asks the guest to confirm, in the chat.
  expect(guestSeen.some((e) => e.type === "message" && e.message.role === "agent" && e.message.text.includes("Is the water hot now?"))).toBe(true);

  // The facts arrive with the view and stay guest-safe (checked by the list below): how the work
  // goes, the confirm answers; no number to call for a problem that is not urgent.
  const views = guestSeen.flatMap((e) => (e.type === "case" ? [e.case] : []));
  expect(views.map((v) => v.progress)).toEqual(expect.arrayContaining(["waiting", "coming"]));
  expect(views.at(-1)?.confirmReplies).toEqual(["Yes, it works", "No, still not working"]);
  expect(views.every((v) => v.callUs === undefined)).toBe(true);

  // what the guest gets is the guest schema, through GuestDelivery: no colleague's English, no bookkeeping.
  for (const e of guestSeen) {
    expect(GuestStreamEvent.safeParse(e).success).toBe(true);
    if (e.type === "message") expect(Object.keys(e.message).filter((k) => !(k in GuestMessage.shape))).toEqual([]);
    // The event an update came from is team bookkeeping.
    if (e.type === "message") expect(e.message).not.toHaveProperty("cause");
  }
  const serialized = JSON.stringify(guestSeen);
  for (const secret of ["0.4 bar", "spare pressure valve", "Maintenance Berlin", "property_management", "property_management", "Next Guest", "Wifi is down", "Why:", "Self-serve reset did not help", "Tom", "eta_missed", "not started", "t_maint", "#maintenance"]) {
    expect(serialized, secret).not.toContain(secret);
  }

  // The snapshot gives the same view on reconnect.
  const snap = await streams.guestSnapshot(mine.id);
  expect(snap.case?.guestStatus).toBe(lines.at(-1));
  expect(JSON.stringify(snap)).not.toContain("0.4 bar");

  // Staff see everything about this conversation and nothing about the other one.
  expect(staffSeen.some((e) => e.type === "message.received" && e.internal)).toBe(true);
  expect(staffSeen.every((e) => !("conversationId" in e) || e.conversationId === mine.id)).toBe(true);
});

it("ends on the latest state when ticket updates race the reaction", async () => {
  const s = services(orm);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const reaction = new GuestStatusReaction(s.workflow);
  const running: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void running.push(reaction.handle(e)));

  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  const fix = tickets.find((t) => t.guestFacing)!;
  const first = new Date(Date.now() + 30 * 60_000).toISOString();
  const last = new Date(Date.now() + 60 * 60_000).toISOString();

  // No waiting between clicks.
  await Promise.all([
    s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tech),
    s.tickets.setEta(fix.id, { eta: first }, tech),
  ]);
  await s.tickets.setEta(fix.id, { eta: last }, tech);
  await settle(50);
  await Promise.all(running);

  const fmt = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }).format(new Date(iso));
  const snap = await streams.guestSnapshot(conv.id);
  // The second time replaced the first: it says it changed.
  expect(snap.case).toMatchObject({ stage: "visit", eta: last, status: "in_progress", guestStatus: `New time: around ${fmt(last)} (it was ${fmt(first)}).` });

  await Promise.all([s.tickets.changeStatus(fix.id, { to: "done" }, tech), s.tickets.comment(fix.id, { text: "valve", internal: true }, tech)]);
  await settle(50);
  await Promise.all(running);
  await Promise.all(running); // reactions may enqueue more
  const done = await streams.guestSnapshot(conv.id);
  expect(done.case?.stage).toBe("confirm");
  expect(done.messages.filter((m) => m.role === "agent" && m.text.includes("Is the water hot now?"))).toHaveLength(1);

  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
  expect((await streams.guestSnapshot(conv.id)).case?.stage).toBe("fixed");
});
