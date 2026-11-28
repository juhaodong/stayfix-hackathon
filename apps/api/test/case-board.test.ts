/**
 * Every problem is a case. Team cases, tickets without a case, the board of cases and the
 * case panel, and the guest side never seeing a team case's conversation.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { ReservationSchema, TeamSchema } from "../src/entities/index.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services, tomorrowAt, legacyReservation } from "./db.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const concierge: Actor = { type: "agent", agentId: "concierge" };
const erik: Actor = { type: "staff", staffId: "erik", name: "Erik Lange" };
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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "jonas", name: "Jonas Becker" }, { id: "tom", name: "Tom Weber" }, { id: "hannes", name: "Hannes Haas" }], leadId: "jonas" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  em.create(ReservationSchema, legacyReservation({
    id: "r_next",
    code: "R-NEXT",
    unit: "u2",
    guest: { name: "Next Guest", email: "next@example.com", language: "en" },
    // Tomorrow 15:00 in Berlin, whatever the hour the tests run.
    checkIn: tomorrowAt(15),
    checkOut: new Date(tomorrowAt(15).getTime() + 50 * 3_600_000),
    guests: 2,
    channel: "direct",
    status: "upcoming",
    purpose: "leisure",
  }));
  await em.flush();
});

const board = (s: ReturnType<typeof services>) => new CaseViewService(orm.em, noDocuments);

it("opens a team case with its own team-only conversation", async () => {
  const s = services(orm);
  const c = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift out of order", unitId: "u1", wholeBuilding: true }, lena);
  expect(c).toMatchObject({ reservationId: null, unitId: "u1", status: "escalated", playbookId: "lift_out_of_order" });
  const conv = await s.conversations.get(c.conversationId);
  expect(conv).toMatchObject({ reservationId: null, members: [{ id: "lena", name: "Lena Meyer" }] });
  expect(s.published.map((e) => e.type)).toEqual(["case.opened", "conversation.members_changed"]);

  // Everything said there is team-only; a guest can't write in it.
  const m = await s.conversations.post(c.conversationId, { role: "staff", text: "Vendor called", audience: "everyone" }, lena);
  expect(m.internal).toBe(true);
  await expect(s.conversations.post(c.conversationId, { role: "guest", text: "hi", audience: "everyone" }, { type: "guest" })).rejects.toThrow(/no guest/);
  // A guest case can't be opened on it.
  await expect(s.cases.open({ conversationId: c.conversationId, playbookId: "other", summary: "x" }, lena)).rejects.toThrow(/no guest/);
  await expect(s.cases.openTeam({ playbookId: "other", summary: "x", unitId: "nope", wholeBuilding: false }, lena)).rejects.toThrow(/No unit/);
});

it("opens a team case first when a ticket comes without one", async () => {
  const s = services(orm);
  const t = await s.tickets.create(
    { caseId: null, title: "Dishwasher leaks", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u2", "u1"] }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false },
    lena,
  );
  expect(t.caseId).toBeTruthy();
  const c = await s.cases.get(t.caseId!);
  expect(c).toMatchObject({ reservationId: null, unitId: "u2", playbookId: "other", summary: "Dishwasher leaks" });
  // One unit of work: the case is opened before the ticket that needs it.
  expect(s.published.map((e) => e.type)).toEqual(["case.opened", "conversation.members_changed", "ticket.created"]);
  expect(s.published.at(-1)).toMatchObject({ type: "ticket.created", caseId: c.id });
});

it("draws the board: needs you, on track, closed today, only chatting", async () => {
  const s = services(orm);
  const cb = board(s);

  // A guest who asked for a person (u1, Anna).
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water, can I talk to a person?", audience: "everyone" }, { type: "guest" });
  const water = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: water.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, concierge);

  // The lift: Erik took it, then the owner has to approve.
  const lift = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift out of order", unitId: "u2", wholeBuilding: true }, lena);
  const liftTicket = await s.tickets.create(
    { caseId: lift.id, title: "Lift out of order", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: 480, playbookStep: null, guestFacing: false },
    lena,
  );
  await s.tickets.assign(liftTicket.id, { assignee: "Erik Lange" }, erik);
  await s.tickets.changeStatus(liftTicket.id, { to: "acknowledged" }, erik);
  await s.owners.estimate(liftTicket.id, { amountEur: 640 }, erik);

  // A dishwasher nobody has taken (team case from a loose ticket).
  const dish = await s.tickets.create({ caseId: null, title: "Dishwasher leaks", description: "Found at cleaning.", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: 600, playbookStep: null, guestFacing: false }, erik);

  const view = await cb.board({ scope: "all" }, viewer);
  // Lena was pulled in for Anna: hers. The lift waits for the owner (a named other person). The
  // dishwasher is due in ten hours: not "now".
  expect(view.needsYou.map((c) => [c.caseId, c.needsYou?.reason])).toEqual([[water.id, "guest_waiting"]]);
  expect(view.needsYou[0]).toMatchObject({ origin: "guest", guestName: "Anna Test", answering: "ai", needsYou: { headline: "Anna Test asked for a person" }, next: "you" });
  expect(view.waitingForOthers).toMatchObject([{ caseId: lift.id, origin: "team", place: "Test 1", guestName: null, answering: "none", stage: "assigned", line: "The owner has to approve €640 first.", next: "other", waitingFor: { name: "Helga Test" } }]);
  expect(view.onTrack).toMatchObject([{ caseId: dish.caseId, title: "Dishwasher leaks", stage: "reported", needsYou: null }]);
  expect(view.closedToday).toEqual([]);

  // The maintenance lead sees the work nobody took as theirs, and only cases with maintenance work:
  // Anna's case by its untaken maintenance job (her wait is Lena's), the lift waits for the owner.
  const team = await cb.board({ scope: "team", team: "property_management" }, { staffId: "jonas", name: "Jonas" });
  expect(team.needsYou.map((c) => [c.caseId, c.needsYou?.reason])).toEqual([[water.id, "unassigned"]]);
  expect(team.waitingForOthers?.map((c) => [c.caseId, c.waitingFor?.name])).toEqual([[lift.id, "Helga Test"]]);
  expect((await cb.board({ scope: "team", team: "cleaning" }, { staffId: "jonas", name: "Jonas" })).needsYou).toEqual([]);
  expect(team.onTrack.map((c) => c.caseId)).toEqual([dish.caseId]);

  // Mine: the case she was asked for, and the lift whose room she is in (it waits for the owner).
  const mine = await cb.board({ scope: "mine" }, viewer);
  expect(mine.needsYou.map((c) => c.caseId)).toEqual([water.id]);
  expect(mine.waitingForOthers?.map((c) => c.caseId)).toEqual([lift.id]);
  // Jonas (no team: a lead) is in no room: Anna's wait is Lena's for now, but nobody has taken the
  // boiler, and giving out untaken work is his move (each viewer by the first need that is theirs).
  const jonasMine = await cb.board({ scope: "mine" }, { staffId: "jonas", name: "Jonas" });
  expect(jonasMine.needsYou.map((c) => [c.caseId, c.needsYou?.reason])).toEqual([[water.id, "unassigned"]]);
  // A partner sees only their own.
  expect((await cb.board({ scope: "all", manager: "m_partner" }, viewer)).needsYou).toEqual([]);

  // Anna's case is fixed and confirmed by Fixie alone; then she only chats.
  await s.conversations.setMode(conv.id, { mode: "agent", assigneeId: null }, concierge);
  // Resolved while the repair is still open, it stays on the board until the work is done.
  await s.workflow.resolve({ caseId: water.id, guestConfirmed: true }, concierge);
  expect((await cb.board({ scope: "all" }, viewer)).closedToday).toEqual([]);
  for (const t of await s.tickets.list({ caseId: water.id, status: "open" })) await s.tickets.changeStatus(t.id, { to: "cancelled" }, concierge);
  await new Promise((r) => setTimeout(r, 5));
  await s.conversations.post(conv.id, { role: "guest", text: "Can we check out at noon on Sunday?", audience: "everyone" }, { type: "guest" });
  await s.conversations.post(conv.id, { role: "agent", text: "I've asked for a late check-out.", audience: "everyone" }, concierge);
  const later = await cb.board({ scope: "all" }, viewer);
  expect(later.closedToday).toMatchObject([{ caseId: water.id, stage: "confirmed", solvedByFixie: true }]);
  expect(later.chatting).toMatchObject([{ conversationId: conv.id, guestName: "Anna Test", place: "Unit u1", topic: "Late check-out" }]);
  expect(later.chatting[0]!.line).toMatch(/^Anna Test asked at \d{1,2}:\d\d\. Fixie answered\.$/);
});

it("is not solved by Fixie when a person did something", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  await s.tickets.changeStatus(tickets[0]!.id, { to: "done" }, erik);
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
  const [card] = (await board(s).board({ scope: "all" }, viewer)).closedToday;
  expect(card).toMatchObject({ caseId: c.id, solvedByFixie: false });
  expect(card!.line).toMatch(/^Fixed in \d+ minutes?\. Anna Test confirmed at /);
});

it("draws the case panel of a team case", async () => {
  const s = services(orm);
  const lift = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift out of order", unitId: "u2", wholeBuilding: true }, lena);
  const t = await s.tickets.create(
    { caseId: lift.id, title: "Lift out of order", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: 480, playbookStep: null, guestFacing: false },
    lena,
  );
  await s.tickets.changeStatus(t.id, { to: "acknowledged" }, erik);
  await s.owners.estimate(t.id, { amountEur: 640 }, erik);
  const d = await board(s).detail(lift.id, viewer);
  expect(d).toMatchObject({
    conversationId: lift.conversationId,
    // on hold for the owner says so.
    status: "Waiting for the owner",
    statusTone: "stuck",
    unitId: "u2",
    unitCode: "U2",
    members: [{ id: "lena", name: "Lena Meyer" }],
    subtitle: "Test 1 · 2 guests arrive tomorrow",
    documents: [],
  });
  expect(d.fix.callouts).toMatchObject([{ kind: "owner_approval", ticketId: t.id, ownerName: "Helga Test", limitEur: 300, approval: { status: "pending", amountEur: 640 } }]);
  expect(d.fix.steps.map((x) => x.state)).toEqual(["done", "done", "stuck", "todo", "todo"]);
  expect(d.fix.steps[0]!.detail).toBe("Lena Meyer reported it: Lift out of order.");
  expect(d.fix.steps[1]!.detail).toBe("Maintenance Berlin. Erik Lange accepted it.");
  // The callout has the owner's approval; the step adds nothing (the estimate had no note).
  expect(d.fix.steps[2]).toMatchObject({ label: "Blocked", detail: null });
  await expect(board(s).detail("case_nope", viewer)).rejects.toThrow(/No case/);
});

it("draws the case panel of a guest case: who could take it, and what follows", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  // Tom is busy elsewhere in Berlin; Erik (not on the team) recently did maintenance work too.
  const other = await s.tickets.create({ caseId: null, title: "Leak", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  await s.tickets.assign(other.id, { assignee: "Tom Weber" }, erik);
  const earlier = await s.tickets.create({ caseId: null, title: "Shelf", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  await s.tickets.assign(earlier.id, { assignee: "Erik Lange" }, erik);

  const d = await board(s).detail(c.id, viewer);
  expect(d.subtitle).toMatch(/^Anna Test · U1 · /);
  expect(d.card).toMatchObject({ origin: "guest", stage: "reported", answering: "ai" });
  // The "Who takes this?" callout says nobody has; the step names the team.
  expect(d.fix.steps[0]!.detail).toBe("Maintenance Berlin.");
  expect(d.fix.steps[4]!.label).toBe("Confirmed by Anna");
  // The candidates are the owning team's people (not its lead), with what each is on.
  expect(d.fix.callouts).toMatchObject([{ kind: "unassigned", candidates: [{ name: "Hannes Haas", note: "No open work right now" }, { name: "Tom Weber", note: "On Leak at U2" }] }]);
});

it("keeps team conversations away from the guest and out of the guest's room facts", async () => {
  const s = services(orm);
  const lift = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift", unitId: "u1", wholeBuilding: true }, lena);
  await s.conversations.post(lift.conversationId, { role: "staff", text: "Vendor comes tomorrow", audience: "team" }, lena);
  const guestConv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(guestConv.id, { role: "guest", text: "Hello", audience: "everyone" }, { type: "guest" });

  const stream = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  expect(await stream.servesGuest(lift.conversationId)).toBe(false);
  expect(await stream.servesGuest(guestConv.id)).toBe(true);
  await expect(stream.guestSnapshot(lift.conversationId)).rejects.toThrow(/No guest conversation/);
  expect((await stream.guestSnapshot(guestConv.id)).messages).toHaveLength(1);

  const inbox = new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
  // A team case's room has no guest: no room facts for the guest-side copilot.
  expect((await inbox.of(guestConv.id)).view.conversationId).toBe(guestConv.id);
  await expect(inbox.of(lift.conversationId)).rejects.toThrow(/No conversation/);

  // In the job view a team case's ticket is "not from a guest" (no case, no room link).
  const t = await s.tickets.create({ caseId: lift.id, title: "Lift", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  const old = new JobViewService(orm.em, s.conversations);
  expect((await old.list({ scope: "open" })).find((v) => v.id === t.id)).toMatchObject({ case: null, guest: null });
  expect((await old.detail(t.key)).conversation).toEqual([]);
  // Fixie's context for the team room comes from the case.
  expect(await old.teamRoom(lift.conversationId)).toMatchObject({ caseId: lift.id, summary: "Lift", place: "Test 1", tickets: [{ id: t.id }] });
  expect(await old.teamRoom(guestConv.id)).toBeNull();
});

it("lets the dispatcher's suggestions hang on a team case", async () => {
  const s = services(orm);
  const { SuggestionsService } = await import("../src/domain/suggestions.service.js");
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  const t = await s.tickets.create({ caseId: null, title: "Dishwasher leaks", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  const dispatcher: Actor = { type: "agent", agentId: "dispatcher" };
  const sug = await suggestions.propose(t.caseId!, { kind: "create", title: "Check the floor for water damage", description: "", team: "property_management", priority: "p3", scope: "reservation" }, "Water reached the floor.", dispatcher);
  expect(sug).toBeTruthy();
  // A move needs a guest: a team case has none.
  expect(await suggestions.propose(t.caseId!, { kind: "relocate", unitCode: "U1" }, "x", dispatcher)).toBeNull();
  // Nobody has taken the leak itself: that comes first; once Erik has it, the suggestion leads.
  expect((await board(s).board({ scope: "all" }, viewer)).needsYou[0]).toMatchObject({ caseId: t.caseId, needsYou: { reason: "unassigned" } });
  await s.tickets.assign(t.id, { assignee: "Erik Lange" }, erik);
  const card = (await board(s).board({ scope: "all" }, viewer)).needsYou[0]!;
  expect(card).toMatchObject({ caseId: t.caseId, needsYou: { reason: "decision", headline: "Dishwasher leaks, Unit u2", body: "Fixie suggests a new job: Check the floor for water damage." } });
  // Accepted, "this stay" means the apartment.
  const accepted = await suggestions.resolve(sug!.id, { decision: "accept" }, lena);
  expect(await s.tickets.get(accepted.resultTicketId!)).toMatchObject({ caseId: t.caseId, scope: { kind: "unit", unitId: "u2" } });
});
