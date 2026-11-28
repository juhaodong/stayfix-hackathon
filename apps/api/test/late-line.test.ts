/**
 * The guest's line after the promised time has passed (a sweep marks it once per time, the
 * line is derived from the state). The apartment page says a
 * blocked job is blocked (no stale due time), the history after an owner's approval is no reopen,
 * the copilot promises no time it does not have.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { EventEmitter2, EventEmitterModule, OnEvent } from "@nestjs/event-emitter";
import { HttpAdapterHost } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import type { Actor, DomainEvent, JobView } from "@stayfix/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { colleagueReply } from "../src/copilot/rules.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { TicketsService } from "../src/domain/tickets.service.js";
import { clockTime } from "../src/domain/time.js";
import { EventSchema, ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { ticketHistory } from "../src/read/facts/work.js";
import { blockedHistory } from "../src/read/case-view/sentences.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { SlaSweeper } from "../src/sla/sla.sweeper.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };
const MIN = 60_000;
const TZ = "Europe/Berlin";
const LATE = "The technician is running late. We're checking with them, and I'll write to you here.";
const NO_ROLE = "This is taking longer than we said. We're checking, and I'll write to you here.";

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_l", kind: "property_management", name: "Local Ops Berlin", city: "Berlin", people: [] });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset."] }]);
  await em.flush();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A hot-water case of Anna's, escalated; every listener the api has. */
async function hotWater() {
  const s = services(orm);
  const settleListeners = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const settle = async () => {
    for (let i = 0; i < 4; i++) await settleListeners();
  };
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const guestSeen: unknown[] = [];
  const sub = streams.guest$(conv.id).subscribe((e) => guestSeen.push(e));
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water at all", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "Pressure at 0.4 bar" }, concierge);
  const fix = tickets.find((t) => t.guestFacing)!;
  await settle();
  const sweeper = new SlaSweeper(s.tickets);
  const view = () => s.workflow.guestCaseView(c.id);
  const missedEvents = async () => (await s.tickets.timeline(fix.id)).filter((e) => e.type === "ticket.eta_missed");
  return { s, c, conv, fix, settle, sweeper, view, missedEvents, guestSeen, stop: () => sub.unsubscribe() };
}

describe("the guest's line after the time given has passed", () => {
  it("says the time, then that it is running late (once), a new time again, and what the work says once it starts", async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    const { s, c, conv, fix, settle, sweeper, view, missedEvents, guestSeen, stop } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    const eta = new Date(Date.now() + 30 * MIN);
    await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, tom);
    await settle();

    // Before the time: the time.
    await sweeper.sweep();
    await settle();
    expect((await view()).guestStatus).toBe(`The technician expects to arrive around ${clockTime(eta, TZ)}.`);
    expect(await missedEvents()).toHaveLength(0);

    // After it, nobody started: running late, no clock time, the time is no longer the guest's.
    vi.setSystemTime(new Date(eta.getTime() + MIN));
    await sweeper.sweep();
    await settle();
    expect(await view()).toMatchObject({ guestStatus: LATE, eta: null, etaLocal: null, statusIsEscalation: false, stage: "visit" });
    // A second sweep is a no-op.
    await sweeper.sweep(new Date(eta.getTime() + 2 * MIN));
    await settle();
    expect(await missedEvents()).toHaveLength(1);
    expect((await missedEvents())[0]).toMatchObject({ caseId: c.id, eta: eta.toISOString(), actor: { type: "system" } });

    // The team sees it once: Fixie's team-only line in the room.
    const at = clockTime(eta, TZ);
    const room = (await s.conversations.messages(conv.id, { includeInternal: true })).filter((m) => m.internal && m.text.includes("has not started"));
    expect(room.map((m) => m.text)).toEqual([`The time given for “${fix.title}” (${at}) has passed and the work has not started. Anna now reads that it is running late.`]);

    // A new time: the line says it, and the miss is armed again.
    const later = new Date(Date.now() + 40 * MIN);
    await s.tickets.setEta(fix.id, { eta: later.toISOString() }, tom);
    await settle();
    // A changed time says it changed.
    expect(await view()).toMatchObject({ guestStatus: `New time: around ${clockTime(later, TZ)} (it was ${clockTime(eta, TZ)}).`, eta: later.toISOString() });
    vi.setSystemTime(new Date(later.getTime() + MIN));
    await sweeper.sweep();
    await settle();
    expect(await missedEvents()).toHaveLength(2);
    expect((await view()).guestStatus).toBe(LATE);

    // The work starts: the line is about the work, no clock.
    await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
    await settle();
    expect(await view()).toMatchObject({ guestStatus: "The technician is working on it now.", eta: null });
    await sweeper.sweep(new Date(later.getTime() + 5 * MIN));
    await settle();
    expect(await missedEvents()).toHaveLength(2);

    // The guest's stream carried the late line like any status change, and nothing of the team's.
    stop();
    const lines = guestSeen.flatMap((e) => ((e as { type: string }).type === "case" ? [(e as { case: { guestStatus: string } }).case.guestStatus] : []));
    expect(lines).toContain(LATE);
    const serialized = JSON.stringify(guestSeen);
    // the guest's group names the technician by first name and role ("Tom · technician"); never the surname.
    for (const secret of ["Maintenance Berlin", "property_management", "Weber", "0.4 bar", "not started", "eta_missed"]) expect(serialized, secret).not.toContain(secret);
  });

  it("work nobody took, with a time set: the line without a role (there is no “them”), and the copilot says the same", async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    const { s, fix, settle, sweeper, view } = await hotWater();
    const eta = new Date(Date.now() + 20 * MIN);
    await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, lena);
    await settle();
    vi.setSystemTime(new Date(eta.getTime() + MIN));
    await sweeper.sweep();
    await settle();
    expect(await view()).toMatchObject({ guestStatus: NO_ROLE, statusIsEscalation: false, status: "escalated" });
    const t = await s.tickets.get(fix.id);
    expect(colleagueReply({ messages: [] } as never, "Anna", { name: "Lena Meyer" }, { ...t, guest: null, owner: null } as never, "boiler", (iso) => clockTime(new Date(iso), TZ))).toBe(`Hi Anna, I'm Lena. ${NO_ROLE}`);
  });

  it("a job on hold is not swept; off hold with its old passed time, the next sweep marks it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    const { s, fix, settle, sweeper, view, missedEvents } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    const eta = new Date(Date.now() + 20 * MIN);
    await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, tom);
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part on order" }, tom);
    await settle();
    vi.setSystemTime(new Date(eta.getTime() + MIN));
    await sweeper.sweep();
    await settle();
    expect(await missedEvents()).toHaveLength(0);
    expect((await view()).guestStatus).toBe("This is on hold for now. The time we gave you no longer holds. I'll write to you here when I know more.");
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await sweeper.sweep();
    await settle();
    expect(await missedEvents()).toHaveLength(1);
    expect((await view()).guestStatus).toBe(LATE);
  });

  it("work that started before its time: once the time passes the line is about the work, no clock, no eta", async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    const { s, fix, settle, sweeper, view, missedEvents } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    const eta = new Date(Date.now() + 20 * MIN);
    await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, tom);
    await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
    await settle();
    expect(await view()).toMatchObject({ guestStatus: "The technician is working on it now.", eta: null, etaLocal: null });
    vi.setSystemTime(new Date(eta.getTime() + MIN));
    await sweeper.sweep();
    await settle();
    expect(await missedEvents()).toHaveLength(0);
    expect(await view()).toMatchObject({ guestStatus: "The technician is working on it now.", eta: null });
  });

  it("only the job the guest waits for now, of an open case: a second one is refused; a resolved case's job is not swept", async () => {
    const { s, c, fix, sweeper, missedEvents } = await hotWater();
    const past = new Date(Date.now() - MIN).toISOString();
    // One job the guest waits for per case: a second one is refused.
    await expect(
      s.tickets.create({ caseId: c.id, title: "Bring a heater", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: 60, playbookStep: null, guestFacing: true }, lena),
    ).rejects.toThrow(/Anna already waits for “No hot water at Unit u1”\./);
    await s.tickets.setEta(fix.id, { eta: past }, lena);
    expect(await s.tickets.etaMissedDue()).toEqual([fix.id]);
    // Resolved: the guest reads nothing more about this case; nothing is marked.
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
    await sweeper.sweep();
    await s.tickets.markEtaMissed(fix.id, { type: "system" });
    expect(await missedEvents()).toHaveLength(0);
  });

  it("a job reopened through its status starts without its old time", async () => {
    const { s, fix, sweeper, missedEvents } = await hotWater();
    await s.tickets.setEta(fix.id, { eta: new Date(Date.now() - MIN).toISOString() }, tom);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    const back = await s.tickets.changeStatus(fix.id, { to: "todo", reason: "Still cold" }, lena);
    expect(back).toMatchObject({ eta: null, etaMissedFor: null });
    await sweeper.sweep();
    expect(await missedEvents()).toHaveLength(0);
  });

  it("finished work and guest-facing work only: a done job or a follow-up past its time is never marked", async () => {
    const { s, c, fix, sweeper, missedEvents } = await hotWater();
    const past = new Date(Date.now() - MIN).toISOString();
    const followUp = (await s.tickets.list({ caseId: c.id })).find((t) => !t.guestFacing && t.playbookStep !== "guest_asked_for_person");
    if (followUp) await s.tickets.setEta(followUp.id, { eta: past }, tom);
    await s.tickets.setEta(fix.id, { eta: past }, tom);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await sweeper.sweep();
    expect(await missedEvents()).toHaveLength(0);
    if (followUp) expect((await s.tickets.timeline(followUp.id)).some((e) => e.type === "ticket.eta_missed")).toBe(false);
  });
});

describe("a blocked job's time, and the history after the owner's yes", () => {
  it("the apartment page says a blocked job is blocked and why, never its due time", async () => {
    const { s, fix } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "new heat exchanger arrives Saturday at 10:00" }, tom);
    const apartments = new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), new CaseViewService(orm.em, noDocuments));
    const job = (await apartments.detail("U1")).tickets.find((t) => t.id === fix.id)!;
    expect(job.dueAt).not.toBeNull();
    expect(job.line).toMatch(/^Tom Weber has it\. New heat exchanger arrives Saturday at 10:00\. Since \d\d:\d\d\.$/);
    expect(job.line).not.toContain("Due");
  });

  it("estimate above the limit → blocked by the system → the owner approves: back with the team, no reopen", async () => {
    const { s, c, fix } = await hotWater();
    const opened = Date.now();
    await s.owners.estimate(fix.id, { amountEur: 850, note: "New heat exchanger" }, lena);
    expect((await s.tickets.get(fix.id)).status).toBe("blocked");
    await s.owners.decide(fix.id, "o1", { approved: true, note: "OK, go ahead." }, helga);
    expect((await s.tickets.get(fix.id)).status).toBe("todo");

    const rows = await orm.em.fork().find(EventSchema, { ticketId: fix.id }, { orderBy: { at: "asc" } });
    const h = ticketHistory(rows);
    expect(h.reopenedAt).toBeNull();
    expect(h.blocks).toHaveLength(1);
    expect(h.blocks[0]).toMatchObject({ reason: "New heat exchanger", approved: { amountEur: 850, asked: true } });
    const said = blockedHistory({ ...h, assignee: null, acceptedBy: null, teamName: "Maintenance Berlin" }, new Date(), TZ);
    expect(said).toMatch(/^Blocked \d\d:\d\d to \d\d:\d\d: New heat exchanger\. The owner approved €850 at \d\d:\d\d, and the job went back to the team\.$/);

    // The case page: the job is untaken since it was opened, not since the approval, and its step says the approval.
    const detail = await new CaseViewService(orm.em, noDocuments).detail(c.id, { staffId: "lena", name: "Lena Meyer" });
    const reported = detail.fix.steps.find((x) => x.stage === "reported")!;
    expect(reported.detail).toContain("The owner approved €850");
    expect(reported.detail).not.toMatch(/reopen/i);
    expect(Date.parse(detail.card.needsYou?.since ?? new Date(opened).toISOString())).toBeLessThan(opened + 5_000);
  });
});

describe("the copilot promises no time it does not have", () => {
  const view = (over: Partial<JobView>): JobView => ({ id: "t", key: "SF-1", team: "property_management", status: "acknowledged", assignee: "Tom Weber", eta: null, guestFacing: true, ...over }) as unknown as JobView;
  const d = { messages: [] } as never;
  const local = (iso: string) => clockTime(new Date(iso), TZ);

  it("blocked: on hold and longer than planned, no new time", () => {
    expect(colleagueReply(d, "Anna", { name: "Lena Meyer" }, view({ status: "blocked" }), "boiler", local)).toBe(
      "Hi Anna, I'm Lena. The technician has the boiler. It is on hold and will take longer than planned. I'll write to you here when I know more.",
    );
  });

  it("a time that passed with nobody started: running late once the sweep marked it, never before the guest's line", () => {
    const passed = new Date(Date.now() - 10 * MIN).toISOString();
    expect(colleagueReply(d, "Anna", { name: "Lena Meyer" }, view({ eta: passed }), "boiler", local)).not.toMatch(/late/);
    expect(colleagueReply(d, "Anna", { name: "Lena Meyer" }, view({ eta: passed, etaMissedFor: passed }), "boiler", local)).toBe("Hi Anna, I'm Lena. The technician is running late. We're checking with them and will write to you here.");
  });
});

describe("the first sweep, the owner's yes and a hold past due", () => {
  it("the first sweep runs after the api listens, so its events reach the listeners", async () => {
    const seen: string[] = [];
    // No decorators under vitest's transform: applied by hand, as learning-http.test does.
    class Recorder {
      on(e: DomainEvent) {
        seen.push(e.type);
      }
    }
    OnEvent(DOMAIN_EVENT)(Recorder.prototype, "on", Object.getOwnPropertyDescriptor(Recorder.prototype, "on")!);
    const fakeTickets = (emitter: EventEmitter2) =>
      ({
        overdue: async () => [],
        etaMissedDue: async () => ["tkt_1"],
        markEtaMissed: async () => void emitter.emit(DOMAIN_EVENT, { type: "ticket.eta_missed" }),
      }) as unknown as TicketsService;
    const mod = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot({ wildcard: true, delimiter: "." })],
      providers: [
        { provide: Recorder, useClass: Recorder },
        { provide: TicketsService, useFactory: fakeTickets, inject: [EventEmitter2] },
        { provide: SlaSweeper, useFactory: (t: TicketsService, host: HttpAdapterHost) => new SlaSweeper(t, undefined, undefined, host), inject: [TicketsService, HttpAdapterHost] },
      ],
    }).compile();
    mod.get(SlaSweeper).autoStart = true;
    const app = mod.createNestApplication();
    await app.listen(0);
    for (let i = 0; i < 50 && !seen.length; i++) await new Promise((r) => setTimeout(r, 20));
    await app.close();
    expect(seen).toEqual(["ticket.eta_missed"]);
  });

  it("the owner's yes and the move out of the block in the same millisecond, in either order: an approval, not a reopen", () => {
    const at = new Date("2026-11-27T01:40:00Z");
    const end = new Date("2026-11-27T01:45:00Z");
    const ev = (when: Date, payload: object, actor: Actor = { type: "system" }) => ({ type: (payload as { type: string }).type, at: when, actor, ticketId: "tkt_1", payload: { ...payload, ticketId: "tkt_1", caseId: "c" } }) as never;
    const base = [
      ev(new Date(at.getTime() - 60_000), { type: "ticket.created" }),
      ev(at, { type: "ticket.cost_estimated", amountEur: 850, note: "New heat exchanger" }, lena),
      ev(at, { type: "decision.requested", kind: "owner_cost", ownerId: "o1", amountEur: 850, reason: "above" }, lena),
      ev(at, { type: "ticket.status_changed", from: "todo", to: "blocked" }, lena),
    ];
    const yes = ev(end, { type: "decision.decided", kind: "owner_cost", ownerId: "o1", approved: true, note: null }, helga);
    const back = ev(end, { type: "ticket.status_changed", from: "blocked", to: "todo" }, helga);
    for (const order of [[yes, back], [back, yes]]) {
      const h = ticketHistory([...base, ...order]);
      expect(h.reopenedAt).toBeNull();
      expect(h.blocks[0]).toMatchObject({ approved: { amountEur: 850, asked: true } });
    }
  });
});
