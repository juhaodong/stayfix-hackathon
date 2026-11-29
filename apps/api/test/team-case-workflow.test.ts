/**
 * Team cases through the workflow (escalate, dispatch, resolve, closing by itself),
 * facts that must not drift (solved by Fixie, the reported message, who is staying), and the two
 * read endpoints through Nest (header → viewer, the guest stream's 404).
 */
import { RefundsService } from "../src/domain/refunds.service.js";
import { CaseClosingService } from "../src/domain/case-closing.service.js";
import { DecidersService } from "../src/domain/deciders.js";
import type { MikroORM } from "@mikro-orm/postgresql";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { ManagerSchema, MessageSchema, ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { CaseViewController } from "../src/http/case-view.controller.js";
import { DispatcherReaction } from "../src/reactions/dispatcher.reaction.js";
import { GuestStatusReaction } from "../src/reactions/guest-status.reaction.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { AccessService } from "../src/http/access.js";
import { StreamController } from "../src/stream/stream.controller.js";
import { StreamRefsService } from "../src/stream/stream-refs.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services, tomorrowAt, legacyReservation } from "./db.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { CasesService } from "../src/domain/cases.service.js";
import { ConversationsService } from "../src/domain/conversations.service.js";
import { RelocationService } from "../src/domain/relocation.service.js";
import { EventBus } from "../src/domain/event-bus.js";
import { CaseWorkflowService } from "../src/domain/case-workflow.service.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const concierge: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom" };
const viewer = { staffId: "lena", name: "Lena Meyer" };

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  em.create(ReservationSchema, legacyReservation({
    id: "r_next",
    code: "R-NEXT",
    unit: "u2",
    guest: { name: "Next Guest", email: "next@example.com", language: "en" },
    // Tomorrow 15:00 in Berlin, whatever the hour the tests run.
    checkIn: tomorrowAt(15),
    checkOut: new Date(tomorrowAt(15).getTime() + 50 * 3_600_000),
    guests: 3,
    channel: "direct",
    status: "upcoming",
    purpose: "leisure",
  }));
  await em.flush();
});

/** The services plus the api's reactions on the same bus, and a way to wait for them. */
function withReactions() {
  const s = services(orm);
  const reactions = [new GuestStatusReaction(s.workflow), new DispatcherReaction(s.workflow)];
  const running: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void running.push(...reactions.map((r) => r.handle(e))));
  const settle = async () => {
    for (let n = 0; n < running.length; ) {
      const batch = running.slice(n);
      n = running.length;
      await Promise.all(batch);
    }
  };
  return { s, settle };
}

const roomOf = async (s: ReturnType<typeof services>, conversationId: string) => (await s.conversations.messages(conversationId, { includeInternal: true })).map((m) => m.text);

it("escalates a team case without a guest: no guest-facing work, no guest status, no follow-ups", async () => {
  const { s, settle } = withReactions();
  const c = await s.cases.openTeam({ playbookId: "no_hot_water", summary: "Boiler leaks, found at cleaning", unitId: "u2", wholeBuilding: false }, lena);
  const r = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, lena);
  await settle();
  expect(r).toMatchObject({ escalated: true, guestMessage: null, case: { guestStatus: null } });
  // The playbook's "this stay" ticket covers the apartment; nobody waits for it as a guest; no handover.
  expect(r.tickets.map((t) => [t.playbookStep, t.scope.kind, t.guestFacing])).toEqual([["fix_boiler", "unit", false]]);
  // The next guest arrives within 48 h, but the team that opened it decides the work: no follow-up.
  expect((await s.workflow.dispatch(c.id, { type: "agent", agentId: "dispatcher" })).opened).toEqual([]);
  expect((await s.tickets.list({ caseId: c.id })).map((t) => t.playbookStep)).toEqual(["fix_boiler"]);

  // Work goes on: nothing is said in the room on a guest's behalf.
  const fix = r.tickets[0]!;
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom);
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  await settle();
  expect(await roomOf(s, c.conversationId)).toEqual([]);
  // All its work is done: the case closes by itself, without a guest status.
  expect(await s.cases.get(c.id)).toMatchObject({ status: "resolved", guestStatus: null });
  const closing = s.published.find((e) => e.type === "case.status_changed" && e.caseId === c.id && e.to === "resolved");
  expect(closing?.actor).toEqual({ type: "agent", agentId: "dispatcher" });

  // The line says it was closed, not that nobody did; and a team case is never "by Fixie alone".
  const [card] = (await new CaseViewService(orm.em).board({ scope: "all" }, viewer)).closedToday;
  expect(card).toMatchObject({ caseId: c.id, solvedByFixie: false });
  expect(card!.line).toMatch(/^Fixed in \d+ minutes?\. Closed at \d{1,2}:\d\d\.$/);
});

it("closes a team case only when all its work is over, and resolves without telling a guest", async () => {
  const { s, settle } = withReactions();
  const t1 = await s.tickets.create({ caseId: null, title: "Leak", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: true }, lena);
  expect(t1.guestFacing).toBe(false);
  const t2 = await s.tickets.create({ caseId: t1.caseId, title: "Dry the floor", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  await s.tickets.changeStatus(t1.id, { to: "done" }, tom);
  await settle();
  expect((await s.cases.get(t1.caseId!)).status).toBe("escalated");
  await s.tickets.changeStatus(t2.id, { to: "cancelled" }, lena);
  await settle();
  expect((await s.cases.get(t1.caseId!)).status).toBe("resolved");

  // Only cancelled work: nothing was fixed, the case stays open.
  const t3 = await s.tickets.create({ caseId: null, title: "Noise", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  await s.tickets.changeStatus(t3.id, { to: "cancelled" }, lena);
  await settle();
  expect((await s.cases.get(t3.caseId!)).status).toBe("escalated");
  // A person closes it by hand: no guest status either.
  expect(await s.workflow.resolve({ caseId: t3.caseId!, guestConfirmed: false }, lena)).toMatchObject({ status: "resolved", guestStatus: null });
  expect(await roomOf(s, (await s.cases.get(t3.caseId!)).conversationId)).toEqual([]);
});

it("gives staff-side agents the apartment's context for a team case", async () => {
  const s = services(orm);
  await s.tickets.create({ caseId: null, title: "Leak", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  const ctx = await s.workflow.unitContext("u2");
  expect(ctx).toMatchObject({ reservation: null, unit: { idReference: "U2" }, building: { name: "Test 1" }, nextArrival: { externalId: "R-NEXT" } });
  expect(ctx.openTickets.map((t) => t.title)).toEqual(["Leak"]);
});

it("stays solved by Fixie when people write in the conversation after it closed", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There are no towels.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "other", summary: "No towels" }, concierge);
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
  await new Promise((r) => setTimeout(r, 5));
  // Afterwards Lena writes in the same room, and a second case opens there.
  await s.conversations.post(conv.id, { role: "staff", text: "Glad it worked out, Anna!", audience: "everyone" }, lena);
  await s.cases.open({ conversationId: conv.id, playbookId: "other", summary: "Late check-out" }, lena);
  const board = await new CaseViewService(orm.em).board({ scope: "all" }, viewer);
  expect(board.closedToday).toMatchObject([{ caseId: c.id, solvedByFixie: true }]);
  expect(board.closedToday[0]!.line).toMatch(/^Fixie solved it alone with Anna Test at /);
});

it("quotes the message that reported the problem, not one after the case opened", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "Hi!", audience: "everyone" }, { type: "guest" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.conversations.post(conv.id, { role: "guest", text: "Since this morning. Reset did nothing.", audience: "everyone" }, { type: "guest" });
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  const fix = (await s.tickets.list({ caseId: c.id }))[0]!;
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  const d = await new CaseViewService(orm.em).detail(c.id, viewer);
  expect(d.fix.steps[0]!.detail).toBe("Anna told Fixie: “There is no hot water in the shower.”");

  // A case opened before the guest said anything quotes the first message after it.
  const team = await s.cases.openTeam({ playbookId: "other", summary: "x", unitId: "u1", wholeBuilding: false }, lena);
  expect(team.reservationId).toBeNull();
  const { reportOf } = await import("../src/read/facts.js");
  const at = (m: number) => ({ createdAt: new Date(Date.UTC(2026, 10, 26, 22, m)) });
  expect(reportOf([at(10), at(20)], new Date(Date.UTC(2026, 10, 26, 22, 5)))).toEqual(at(10));
  expect(reportOf([at(1), at(4), at(10)], new Date(Date.UTC(2026, 10, 26, 22, 5)))).toEqual(at(4));
});

it("never says an occupied place is empty", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "other", summary: "Bulb out" }, concierge);
  await s.tickets.create({ caseId: c.id, title: "Change the bulb", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  const cb = new CaseViewService(orm.em);
  const card = (await cb.board({ scope: "team", team: "property_management" }, { staffId: "jonas", name: "Jonas" })).needsYou[0]!;
  expect(card.needsYou).toMatchObject({ reason: "unassigned" });
  // The card names the case and where; the need first, then who is there, never "empty".
  expect(card.needsYou).toMatchObject({ headline: "Bulb out, Unit u1" });
  expect(card.needsYou!.body).toMatch(/^Nobody has taken it yet\. Unit u1 has Anna Test staying until .+\.$/);

  // A whole building: who arrives, never "empty".
  const lift = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift", unitId: "u1", wholeBuilding: true }, lena);
  await s.tickets.create({ caseId: lift.id, title: "Lift", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  const liftCard = (await cb.board({ scope: "team", team: "property_management" }, { staffId: "jonas", name: "Jonas" })).needsYou.find((x) => x.caseId === lift.id)!;
  expect(liftCard.needsYou!.headline).toBe("Lift out of order, Test 1");
  expect(liftCard.needsYou!.body).toMatch(/^Nobody has taken it yet\. The next guests arrive tomorrow at \d{1,2}:\d\d\.$/);
  expect(liftCard.needsYou!.body).not.toMatch(/empty/);
});

it("shows a partner their own cases and nobody else's", async () => {
  const em = orm.em.fork();
  const u2 = await em.findOneOrFail(UnitSchema, "u2");
  u2.manager = em.getReference(ManagerSchema, "m_partner");
  await em.flush();
  const s = services(orm);
  const mine = await s.cases.openTeam({ playbookId: "other", summary: "Partner's leak", unitId: "u2", wholeBuilding: false }, lena);
  const arbio = await s.cases.openTeam({ playbookId: "other", summary: "Arbio's leak", unitId: "u1", wholeBuilding: false }, lena);
  const cb = new CaseViewService(orm.em);
  const ids = (b: Awaited<ReturnType<CaseViewService["board"]>>) => [...b.needsYou, ...b.onTrack].map((c) => c.caseId);
  expect(ids(await cb.board({ scope: "all", manager: "m_partner" }, viewer))).toEqual([mine.id]);
  expect(ids(await cb.board({ scope: "all", manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f" }, viewer))).toEqual([arbio.id]);
});

it("says what is true about a guest who is only chatting", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "Where can we park?", audience: "everyone" }, { type: "guest" });
  const cb = new CaseViewService(orm.em);
  expect((await cb.board({ scope: "all" }, viewer)).chatting[0]!.line).toMatch(/Fixie is answering\.$/);
  // Ten minutes later and still nothing: the guest waits. Not "Nobody has answered · No problem" in
  // the quiet list, but a card that needs you and opens the chat.
  const later = new Date(Date.now() + 10 * 60_000);
  const waiting = await cb.board({ scope: "all" }, viewer, later);
  expect(waiting.chatting).toEqual([]);
  expect(waiting.needsYou[0]).toMatchObject({ conversationId: conv.id, caseId: conv.id, needsYou: { reason: "guest_waiting", headline: "Anna Test is waiting for an answer" } });
  await s.conversations.post(conv.id, { role: "staff", text: "There's a garage next door.", audience: "everyone" }, lena);
  expect((await cb.board({ scope: "all" }, viewer, later)).chatting[0]!.line).toMatch(/Lena answered\.$/);
});

it("serves the read endpoints through Nest: the header is the viewer, the guest stream refuses a team room", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water, a person please", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, concierge);
  const lift = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift", unitId: "u1", wholeBuilding: true }, lena);

  const mod = await Test.createTestingModule({
    controllers: [CaseViewController, StreamController],
    providers: [
      { provide: CaseViewService, useValue: new CaseViewService(orm.em) },
      { provide: StreamService, useValue: new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations) },
      { provide: StreamRefsService, useValue: new StreamRefsService(orm.em) },
      { provide: AccessService, useValue: new AccessService(orm.em) },
      { provide: EntityManager, useValue: orm.em },
      { provide: CasesService, useValue: s.cases },
      { provide: CaseWorkflowService, useValue: s.workflow },
      { provide: ConversationsService, useValue: s.conversations },
      { provide: RelocationService, useValue: s.relocation },
      { provide: EventBus, useValue: s.bus },
      { provide: RefundsService, useValue: new RefundsService(orm.em, s.bus, s.conversations, s.cases, s.tickets, new DecidersService(orm.em)) },
      { provide: CaseClosingService, useValue: s.closing },
    ],
  }).compile();
  const app: INestApplication = mod.createNestApplication({ logger: false });
  await app.listen(0);
  try {
    const base = await app.getUrl();
    const get = (path: string, headers: Record<string, string> = {}) => fetch(`${base.replace("[::1]", "localhost")}${path}`, { headers });
    // Lena is in Anna's room (pulled in by the handover): it is hers; Jonas has nothing of his own.
    // The list's rows by section (`GET /cases?scope=`).
    const board = async (q: string, h: Record<string, string>) => {
      const l = (await (await get(`/cases?${q}`, h)).json()) as { items: ({ caseId: string; group: string } & Record<string, unknown>)[] };
      const of = (g: string) => l.items.filter((x) => x.group === g);
      return { needsYou: of("needs_you"), waitingForOthers: of("waiting"), onTrack: of("on_track") };
    };
    const lenaBoard = await board("scope=mine", { "x-staff-id": "lena", "x-staff-name": "Lena Meyer" });
    const ids = (b: { needsYou: { caseId: string }[]; waitingForOthers?: { caseId: string }[]; onTrack: { caseId: string }[] }) => [...b.needsYou, ...(b.waitingForOthers ?? []), ...b.onTrack].map((x) => x.caseId).sort();
    expect(ids(lenaBoard)).toEqual([c.id, lift.id].sort());
    expect(lenaBoard.needsYou[0]).toMatchObject({ caseId: c.id, needsYou: { reason: "guest_waiting" } });
    // Jonas is in no room and Lena was asked a moment ago, but nobody has taken the boiler: giving it out
    // is his move, so the case is his by that need.
    const jonasBoard = await board("scope=mine", { "x-staff-id": "jonas", "x-staff-name": "Jonas" });
    expect(ids(jonasBoard)).toEqual([c.id]);
    expect(jonasBoard.needsYou[0]).toMatchObject({ caseId: c.id, needsYou: { reason: "unassigned" } });
    expect((await get("/cases?scope=nope")).status).toBe(400);
    const detail = await (await get(`/cases/${lift.id}`)).json();
    expect(detail).toMatchObject({ unitId: "u1", unitCode: "U1", place: { unitCode: null }, answering: null, card: { origin: "team" } });
    // The panel's status agrees with the board's card for the same viewer and query.
    const asLena = { "x-staff-id": "lena", "x-staff-name": "Lena Meyer" };
    const annaPanel = await (await get(`/cases/${c.id}`, asLena)).json();
    expect(annaPanel).toMatchObject({ status: { word: "Waiting for you" }, card: { needsYou: lenaBoard.needsYou[0]!.needsYou } });
    const annaWork = await (await get(`/cases/${c.id}/work`, asLena)).json();
    expect(annaWork.steps[0]).toMatchObject({ ticketKey: expect.stringMatching(/^SF-\d+$/) });
    expect((await get("/cases/case_nope")).status).toBe(404);

    expect((await get(`/stream/conversations/${lift.conversationId}/guest-snapshot`)).status).toBe(404);
    expect((await get(`/stream/conversations/${lift.conversationId}?audience=guest`)).status).toBe(404);
    expect((await get(`/stream/conversations/${lift.conversationId}`)).status).toBe(404);
    const staff = new AbortController();
    const res = await fetch(`${base.replace("[::1]", "localhost")}/stream/conversations/${lift.conversationId}?audience=staff&staff=lena`, { signal: staff.signal });
    expect(res.status).toBe(200);
    staff.abort();
    expect((await get(`/stream/conversations/${conv.id}/guest-snapshot`)).status).toBe(200);
  } finally {
    await app.close();
  }
  // Nothing of the team room was written for a guest.
  expect(await orm.em.fork().count(MessageSchema, { conversation: lift.conversationId })).toBe(0);
});

it("briefs the dispatcher agent on a team case from the apartment and the room's team-only lines", async () => {
  const s = services(orm);
  const { AgentsService } = await import("../src/agents/agents.service.js");
  const { DispatcherAgentService } = await import("../src/dispatcher/dispatcher-agent.service.js");
  const { SuggestionsService } = await import("../src/domain/suggestions.service.js");
  const { ApartmentsService } = await import("../src/read/apartments.service.js");
  const { JobViewService } = await import("../src/read/job-view.js");
  const t = await s.tickets.create({ caseId: null, title: "Dishwasher leaks", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  const c = await s.cases.get(t.caseId!);
  await s.conversations.post(c.conversationId, { role: "staff", text: "Water reached the floor.", audience: "team" }, lena);
  const runner = new DispatcherAgentService(
    orm.em,
    new AgentsService(s.cases, s.tickets, s.workflow),
    s.cases,
    s.conversations,
    s.tickets,
    s.workflow,
    new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation),
    s.relocation,
    new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), new CaseViewService(orm.em)),
  );
  const brief = await runner.brief(c.id);
  expect(brief).toContain("No guest: a team found this problem");
  expect(brief).toContain("Apartment U2");
  expect(brief).toMatch(/Next arrival: the next guests check in /);
  expect(brief).not.toContain("R-NEXT"); // no reservation codes for the model to quote
  expect(brief).toContain("- staff: Water reached the floor.");
  expect(brief).toContain("Free apartments for this guest for the rest of the stay: none");
});

it("names who answers the guest, and only a team conversation is one", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const cb = new CaseViewService(orm.em);
  expect((await cb.detail(c.id, viewer)).assignee).toBeNull();
  await s.conversations.setMode(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
  expect((await cb.detail(c.id, viewer)).assignee).toEqual({ id: "lena", name: "Lena Meyer" });

  const team = await s.cases.openTeam({ playbookId: "other", summary: "x", unitId: "u1", wholeBuilding: false }, lena);
  expect(await s.conversations.isTeamConversation(team.conversationId)).toBe(true);
  expect(await s.conversations.isTeamConversation(conv.id)).toBe(false);
  // An old id after a demo reset is not a team conversation: the chat keeps answering with the apology.
  expect(await s.conversations.isTeamConversation("conv_gone")).toBe(false);
});
