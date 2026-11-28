/**
 * Suggestions that outlive the facts they were written from.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent, SuggestedChange } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { DispatcherAgentService } from "../src/dispatcher/dispatcher-agent.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { SuggestionsService } from "../src/domain/suggestions.service.js";
import { ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf, setParty } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const dispatcher: Actor = { type: "agent", agentId: "dispatcher" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const owner: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };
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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_l", kind: "property_management", name: "Local Ops Berlin", city: "Berlin", people: [] });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset."] }]);
  await em.flush();
});

/** No hot water, escalated, with the api's listeners and the dispatcher's withdrawals running (no model). */
async function hotWater(model?: ReturnType<typeof scriptedModel>["model"]) {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const cb = new CaseViewService(orm.em, noDocuments);
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  const runner = new DispatcherAgentService(orm.em, new AgentsService(s.cases, s.tickets, s.workflow, model), s.cases, s.conversations, s.tickets, s.workflow, suggestions, s.relocation, new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), cb));
  const dispatching: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void dispatching.push(runner.handle(e)));
  const done = async () => {
    await settle();
    await Promise.all(dispatching);
  };
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  await done();
  const fix = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "fix_boiler")!;
  // What the model would propose after each step, as it did in the test (stored as the dispatcher).
  const propose = async (change: SuggestedChange, reason: string) => {
    const out = await suggestions.propose(c.id, change, reason, dispatcher);
    expect(out).toBeTruthy();
    await new Promise((r) => setTimeout(r, 5)); // distinct createdAt, so "newest first" is visible
    return out!;
  };
  const pending = async () => (await suggestions.list({ caseId: c.id, status: "pending" })).map((x) => x.reason);
  const fixCallouts = async () =>
    (await cb.detail(c.id, viewer)).fix.callouts.filter((x) => x.kind === "suggestion").map((x) => (x.kind === "suggestion" ? x.body : ""));
  return { s, c, fix, cb, suggestions, runner, done, propose, pending, fixCallouts };
}

const prepare: SuggestedChange = { kind: "create", title: "Prepare the next guests", description: "", team: "guest_communication", priority: "p2", scope: "unit" };
const quote: SuggestedChange = { kind: "create", title: "Get a second quote", description: "", team: "property_management", priority: "p2", scope: "unit" };

it("1. the owner's story ends with only suggestions that agree with the approval", async () => {
  const { s, fix, done, propose, pending, fixCallouts, cb, c } = await hotWater();
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.owners.estimate(fix.id, { amountEur: 980, note: "A new heat exchanger" }, tom);
  await done();
  await propose(prepare, "The repair is on hold for a new heat exchanger and the owner's OK.");
  expect(await pending()).toHaveLength(1);

  await s.owners.decide(fix.id, "o1", { approved: false }, owner);
  await done();
  expect(await pending()).toEqual([]);

  await s.owners.estimate(fix.id, { amountEur: 900, note: "A new heat exchanger" }, tom);
  await done();
  await propose(prepare, "The repair is on hold for a new heat exchanger and the owner's OK.");
  await s.owners.decide(fix.id, "o1", { approved: false, note: "Please get a second quote first." }, owner);
  await done();
  await propose(quote, "The owner declined €900 and asked for a second quote first. Until there is one, the repair stays on hold.");
  expect(await pending()).toEqual(["The owner declined €900 and asked for a second quote first. Until there is one, the repair stays on hold."]);

  await s.owners.estimate(fix.id, { amountEur: 850, note: "Second quote" }, tom);
  await done();
  expect(await pending()).toEqual([]); // the estimate was replaced: the second quote is there
  await s.owners.decide(fix.id, "o1", { approved: true }, owner);
  await done();
  await propose({ kind: "widen", ticketKey: fix.key, to: "building" }, "The owner approved €850, so the repair can go ahead now.");
  expect(await pending()).toEqual(["The owner approved €850, so the repair can go ahead now."]);
  expect(await fixCallouts()).toEqual(["The owner approved €850, so the repair can go ahead now."]);
  // Withdrawn is kept for history, by the system, never as a person's "no".
  const all = await new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation).list({ caseId: c.id });
  expect(all.filter((x) => x.status === "stale")).toHaveLength(3);
  expect(all.filter((x) => x.status === "stale").every((x) => x.resolvedBy?.type === "system")).toBe(true);
  // The board counts the one that holds.
  const card = (await cb.board({ scope: "all" }, viewer)).needsYou.find((x) => x.caseId === c.id);
  expect(card?.needsYou?.reason).toBe("decision");
  expect(`${card?.needsYou?.headline} ${card?.needsYou?.body}`).not.toMatch(/declined|on hold|second quote/);
});

it("1. a block after the approval withdraws those, and moving the guest stands first", async () => {
  const { s, c, fix, done, propose, pending, fixCallouts, cb, suggestions } = await hotWater();
  await setParty(orm, "r1", 2); // so U2 fits the party
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.owners.estimate(fix.id, { amountEur: 850 }, tom);
  await s.owners.decide(fix.id, "o1", { approved: true }, owner);
  await done();
  const raise = await propose({ kind: "widen", ticketKey: fix.key, to: "building" }, "The owner approved €850, so the repair can go ahead now.");

  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "The part comes tomorrow." }, tom);
  await done();
  expect(await pending()).toEqual([]);
  expect((await suggestions.list({ caseId: c.id })).find((x) => x.id === raise.id)?.status).toBe("stale");

  // The model looks again; it writes the move first, then other work (newest last).
  await propose({ kind: "relocate", unitCode: "U2" }, "The part comes tomorrow; U2 is free for the rest of the stay.");
  await propose(prepare, "The repair waits for a part until tomorrow.");
  expect(await fixCallouts()).toEqual(["The part comes tomorrow; U2 is free for the rest of the stay.", "The repair waits for a part until tomorrow."]);
  // The board's card is about the move too (the block comes first as the reason; the Fix tab leads with the approval).
  const d = await cb.detail(c.id, viewer);
  expect(d.fix.callouts.filter((x) => x.kind === "suggestion")[0]).toMatchObject({ suggestion: { change: { kind: "relocate" } } });
});

it("1. newest first among the rest; a job done withdraws; withdrawn ones are not pending anywhere", async () => {
  const { s, c, fix, done, propose, fixCallouts, cb, suggestions } = await hotWater();
  const other = await s.tickets.create({ caseId: c.id, title: "Check the boiler before the next arrival", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  await done();
  await propose({ kind: "widen", ticketKey: other.key, to: "building" }, "older, about other work");
  await propose(quote, "newer, about other work");
  await propose({ kind: "create", title: "Bring a kettle", description: "", team: "cleaning", priority: "p2", scope: "reservation" }, "for the guest in house");
  // One sentence of why, as written, with its full stop.
  expect(await fixCallouts()).toEqual(["for the guest in house.", "newer, about other work.", "older, about other work."]);

  await s.tickets.changeStatus(other.id, { to: "cancelled", reason: "Not needed" }, tom);
  await done();
  expect(await suggestions.list({ caseId: c.id, status: "pending" })).toEqual([]);
  expect(await fixCallouts()).toEqual([]);
  const board = await cb.board({ scope: "all" }, viewer);
  expect([...board.needsYou, ...board.onTrack].some((x) => x.needsYou?.reason === "decision")).toBe(false);
  expect(fix.id).toBeTruthy();
});

it("7. a time set on a job nobody has taken yet reaches the guest; a block takes it back", async () => {
  const { s, c, fix, done, cb } = await hotWater();
  const eta = new Date(Date.now() + 90 * 60_000);
  await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  await done();
  const local = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" }).format(eta);
  const view = await s.workflow.guestCaseView(c.id);
  expect(view).toMatchObject({ guestStatus: `The technician expects to arrive around ${local}.`, eta: eta.toISOString(), etaLocal: local, stage: "visit" });
  // Nobody has taken it: the case still waits for a team, the board still says nobody has it.
  expect((await s.cases.get(c.id)).status).toBe("escalated");
  expect((await cb.detail(c.id, viewer)).fix.callouts.some((x) => x.kind === "unassigned")).toBe(true);

  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part on order" }, tom);
  await done();
  expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ eta: null, etaLocal: null });
  expect((await s.workflow.guestCaseView(c.id)).guestStatus).not.toContain(local);
});

it("9b. a technician's escalation line stays after a colleague writes; it is about who comes, not who answers", async () => {
  const { s, c, done } = await hotWater();
  await s.conversations.post(c.conversationId, { role: "staff", text: "Hi, I'm here to help.", audience: "everyone" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  await done();
  expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ statusIsEscalation: true, guestStatus: expect.stringContaining("technician") });
});

it("9. says when the guest's line is the escalation's: untaken yes; blocked untaken, accepted, timed, done no", async () => {
  const { s, c, fix, done } = await hotWater();
  const flag = async () => (await s.workflow.guestCaseView(c.id)).statusIsEscalation;
  expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ status: "escalated", statusIsEscalation: true });

  // Blocked before anyone accepted it (an estimate above the owner's limit): the delay line, which the chat never had.
  await s.owners.estimate(fix.id, { amountEur: 980, note: "A new heat exchanger" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  await done();
  expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ status: "escalated", statusIsEscalation: false });
  await s.owners.decide(fix.id, "o1", { approved: true }, owner);
  await done();
  expect(await flag()).toBe(true); // back to nobody has it

  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await done();
  expect(await flag()).toBe(false);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom);
  await done();
  expect(await flag()).toBe(false);
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  await done();
  expect(await flag()).toBe(false);
});

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };

it("3. every withdrawal is followed by a look, whoever caused it: an estimate within the limit, a move accepted from a suggestion", async () => {
  const { model } = scriptedModel([{ text: '{"suggestions":[]}' }]);
  const { s, c, fix, done, propose, pending, runner, suggestions } = await hotWater(model);
  runner.autoRun = true;
  try {
    await propose(prepare, "The repair takes a while.");
    // Within the owner's limit: only ticket.cost_estimated, no approval asked.
    await s.owners.estimate(fix.id, { amountEur: 120 }, tom);
    await done();
    expect(await pending()).toEqual([]);
    expect(runner.scheduled).toContain(c.id);

    // A move accepted from Fixie's suggestion while other work was suggested too.
    const move = await propose({ kind: "relocate", unitCode: "U2" }, "U2 is free for the rest of the stay.");
    await propose(quote, "Ask for a second quote.");
    await suggestions.resolve(move.id, { decision: "accept" }, lena);
    await done();
    // the move withdraws what was about the guest waiting there; the second quote is about the repair and stays.
    expect(await pending()).toEqual(["Ask for a second quote."]);
    expect(runner.scheduled).toContain(c.id);
  } finally {
    runner.onModuleDestroy();
  }
});

it("4. a job reopened withdraws everything written before; done or cancelled likewise", async () => {
  const { s, fix, done, propose, pending } = await hotWater();
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  await done();
  await propose({ kind: "create", title: "Tell the guest the case can be closed", description: "", team: "guest_communication", priority: "p3", scope: "reservation" }, "It is done: the case can be closed.");
  await s.tickets.changeStatus(fix.id, { to: "todo", reason: "The guest says it is cold again" }, lena);
  await done();
  expect(await pending()).toEqual([]);
});

const raiseFix = (key: string): SuggestedChange => ({ kind: "widen", ticketKey: key, to: "building" });

it("1a. answering the guest from the console (taking over the chat) keeps the move and the other suggestions; the move can be accepted", async () => {
  const { s, c, fix, done, propose, suggestions } = await hotWater();
  // The guest communication job answering the guest takes.
  const comms = await s.tickets.create({ caseId: c.id, title: "Answer Anna", description: "", team: "guest_communication", scope: { kind: "reservation", reservationId: "r1", unitId: "u1" }, priority: "p2", slaMinutes: 30, playbookStep: null, guestFacing: false }, concierge);
  await done();
  const move = await propose({ kind: "relocate", unitCode: "U2" }, "U2 is free for the rest of the stay.");
  const raise = await propose(raiseFix(fix.key), "Nobody has the repair yet.");
  await new ConversationsController(s.conversations, s.workflow).post(c.conversationId, { text: "Hi Anna, I'm Lena. Would you like to move to U2 tonight?", audience: "everyone" }, lena);
  await done();
  expect((await s.tickets.get(comms.id)).assignee).toBe("Lena Meyer"); // the real path assigned the job
  const status = async (id: string) => (await suggestions.list({ caseId: c.id })).find((x) => x.id === id)!.status;
  expect(await status(move.id)).toBe("pending");
  expect(await status(raise.id)).toBe("pending");
  expect(await suggestions.resolve(move.id, { decision: "accept" }, lena)).toMatchObject({ status: "accepted" });
});

it("1b. a technician taking the repair withdraws what is about the repair only; the move stays", async () => {
  const { s, c, fix, done, propose, suggestions } = await hotWater();
  const move = await propose({ kind: "relocate", unitCode: "U2" }, "U2 is free for the rest of the stay.");
  const raise = await propose(raiseFix(fix.key), "Nobody has the repair yet.");
  const kettle = await propose({ kind: "create", title: "Bring a kettle", description: "", team: "cleaning", priority: "p3", scope: "reservation" }, "Hot water for tea meanwhile.");
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await done();
  const status = async (id: string) => (await suggestions.list({ caseId: c.id })).find((x) => x.id === id)!.status;
  expect(await status(raise.id)).toBe("stale");
  expect(await status(move.id)).toBe("pending");
  expect(await status(kettle.id)).toBe("pending");
});

it("1c. a time on the guest-facing repair withdraws the move; a time on another job does not", async () => {
  const { s, c, fix, done, propose, suggestions } = await hotWater();
  const other = await s.tickets.create({ caseId: c.id, title: "Check the boiler before the next arrival", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  await done();
  const status = async (id: string) => (await suggestions.list({ caseId: c.id })).find((x) => x.id === id)!.status;
  const move = await propose({ kind: "relocate", unitCode: "U2" }, "U2 is free for the rest of the stay.");
  const aboutOther = await propose(raiseFix(other.key), "The next guests are close.");
  await s.tickets.setEta(other.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom);
  await done();
  expect(await status(aboutOther.id)).toBe("stale");
  expect(await status(move.id)).toBe("pending");

  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 2 * 3_600_000).toISOString() }, tom);
  await done();
  expect(await status(move.id)).toBe("stale");
});

it("5. a run that read the case before a withdrawing event stores nothing; decided where it is stored", async () => {
  const { s, c, fix, done, suggestions } = await hotWater();
  const readAt = new Date();
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part on order" }, tom); // committed between read and store
  await done();
  expect(await suggestions.propose(c.id, prepare, "Written from the old facts.", dispatcher, undefined, readAt)).toBeNull();
  expect(await suggestions.list({ caseId: c.id })).toEqual([]);
  await new Promise((r) => setTimeout(r, 1_100)); // past the commit margin
  expect(await suggestions.propose(c.id, prepare, "Written from the facts as they are.", dispatcher, undefined, new Date())).toBeTruthy();
});

it("11. resolving a withdrawn suggestion answers 409", async () => {
  const { s, fix, done, propose, suggestions } = await hotWater();
  const sug = await propose(prepare, "Before the block.");
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part on order" }, tom);
  await done();
  await expect(suggestions.resolve(sug.id, { decision: "accept" }, lena)).rejects.toMatchObject({ status: 409, message: "This suggestion was already stale" });
});

it("6. a time goes with the person taken off the job; a time set while nobody had it stays and is told", async () => {
  const { s, c, fix, done } = await hotWater();
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom);
  await done();
  await s.tickets.assign(fix.id, { assignee: null }, lena);
  await done();
  expect((await s.tickets.get(fix.id)).eta).toBeNull();
  const view = await s.workflow.guestCaseView(c.id);
  // The time the guest was told no longer holds, and the line says so: not the escalation's line.
  expect(view).toMatchObject({ eta: null, etaLocal: null, statusIsEscalation: false, guestStatus: "The time we gave you no longer holds. I'll write to you here when there is a new one." });
  expect(view.guestStatus).not.toMatch(/expects to arrive/);
  expect((await s.tickets.timeline(fix.id)).find((e) => e.type === "ticket.assigned" && e.assignee === null)).toMatchObject({ etaCleared: true });

  // Set while nobody has it: it stays, and stays when someone takes the job.
  const eta = new Date(Date.now() + 2 * 3_600_000);
  await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, lena);
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await done();
  expect((await s.tickets.get(fix.id)).eta).toBe(eta.toISOString());
});
