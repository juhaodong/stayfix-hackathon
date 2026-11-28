/**
 * Through the services: a guest who writes again after a person took over, the owner's decision in
 * the sentences, stale suggestions, the colleague's draft, the owner's lists, the guest's status line.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { CopilotService } from "../src/copilot/copilot.service.js";
import { DispatcherAgentService } from "../src/dispatcher/dispatcher-agent.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { SuggestionsService } from "../src/domain/suggestions.service.js";
import { ReservationSchema, TeamMemberSchema, UnitSchema } from "../src/entities/index.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf, legacyReservation, setParty } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const lena = { type: "staff", staffId: "lena", name: "Lena Meyer" } as const;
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
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset."] }]);
  const r1 = await em.findOneOrFail(ReservationSchema, "r1");
  r1.guest = { ...r1.guest, composition: { numberOfGuests: 6, adults: 6, children: 0, infants: 0, pets: 0 } };
  await em.flush();
});

/** A guest with no hot water who asked for a person, with the api's listeners running. */
async function hotWater() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.conversations.post(conv.id, { role: "guest", text: "Still nothing. Can I talk to a real person?", audience: "everyone" }, { type: "guest" });
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true, note: "Guest asks to talk to a real person" }, concierge);
  await settle();
  const fix = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "fix_boiler")!;
  return { s, settle, conv, c, fix, cb: new CaseViewService(orm.em, noDocuments) };
}

it("1. shows a guest who writes again after a person answered, at once, above a suggestion", async () => {
  const { s, settle, conv, c, cb } = await hotWater();
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  await suggestions.propose(c.id, { kind: "create", title: "Bring a kettle", description: "", team: "cleaning", priority: "p3", scope: "unit" }, "The repair takes hours.", { type: "agent", agentId: "dispatcher" });
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi, I'm Lena. Tom has the boiler.", audience: "everyone" }, lena);
  await settle();
  // Answered: nobody has taken the boiler the guest waits for, which comes before the suggestion.
  expect((await cb.board({ scope: "all" }, viewer)).needsYou[0]).toMatchObject({ caseId: c.id, needsYou: { reason: "unassigned" } });

  await s.conversations.post(conv.id, { role: "guest", text: "Still waiting. Is Tom coming today? We have small kids here.", audience: "everyone" }, { type: "guest" });
  // No three-minute grace while a person answers: nobody else will.
  const board = await cb.board({ scope: "all" }, viewer);
  expect(board.needsYou[0]).toMatchObject({ caseId: c.id, needsYou: { reason: "guest_waiting", headline: "Anna Test is waiting for an answer" } });
  expect(board.needsYou[0]!.needsYou!.body).toContain("Anna wrote at");
  expect(board.needsYou[0]!.needsYou!.body).toContain("“Still waiting. Is Tom coming today? We have small kids here.”");
  expect(board.needsYou[0]!.line).toMatch(/^Anna wrote at \d{1,2}:\d\d, just now\. Nobody has answered\.$/);
  const d = await cb.detail(c.id, viewer);
  expect(d).toMatchObject({ status: "Waiting for you", statusTone: "waiting" });
});

it("2. says the owner's decision, never the old block reason; withdraws suggestions that no longer hold", async () => {
  const { s, settle, c, fix, cb } = await hotWater();
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  const runner = new DispatcherAgentService(orm.em, new AgentsService(s.cases, s.tickets, s.workflow), s.cases, s.conversations, s.tickets, s.workflow, suggestions, s.relocation, new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), cb));
  const dispatching: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void dispatching.push(runner.handle(e)));
  const done = async () => {
    await settle();
    await Promise.all(dispatching);
  };

  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.owners.estimate(fix.id, { amountEur: 640, note: "A new heat exchanger" }, tom);
  await done();
  const proposed = await suggestions.propose(c.id, { kind: "widen", ticketKey: fix.key, to: "building" }, `${fix.key} is blocked until Helga Test approves the €640 cost.`, { type: "agent", agentId: "dispatcher" });
  expect(proposed).toBeTruthy();

  // The owner's card is the request itself (what for, the limit, who asked): the system's line for
  // the team ("Waiting for Helga Test's OK…") never reaches the portal.
  const portal = await new OwnerPortalService(orm.em).overview("o1");
  const asked = portal.awaitingApproval.find((t) => t.id === fix.id)!;
  expect(asked).toMatchObject({ notes: [], askedBy: "Tom Weber", approval: { amountEur: 640, reason: "A new heat exchanger", limitEur: 300 } });
  expect(JSON.stringify(asked)).not.toMatch(/Waiting for/);

  await s.owners.decide(fix.id, "o1", { approved: false, note: "Too expensive. Please get a second quote first." }, owner);
  await done();
  // The pending suggestion was written before the decision: withdrawn by the system.
  expect(await suggestions.list({ caseId: c.id, status: "pending" })).toEqual([]);
  expect((await suggestions.list({ caseId: c.id }))[0]).toMatchObject({ status: "stale", resolvedBy: { type: "system" } });

  const card = (await cb.board({ scope: "all" }, viewer)).needsYou.find((x) => x.caseId === c.id)!;
  // (Anna's handover is still open, so she is first; the block is said from the decision.)
  const d = await cb.detail(c.id, viewer);
  expect(d.fix.callouts.find((x) => x.kind === "owner_approval")).toMatchObject({ approval: { status: "declined", note: "Too expensive. Please get a second quote first." } });
  const lines = [card.line, card.needsYou?.body ?? "", d.status].join(" ");
  expect(lines).not.toMatch(/Waiting for Helga Test's OK/);

  // Lena takes over the chat; then only the block is left, said from the owner's answer.
  await new ConversationsController(s.conversations, s.workflow).post(d.conversationId, { text: "Hi Anna, I'm Lena.", audience: "everyone" }, lena);
  await done();
  const blocked = (await cb.board({ scope: "all" }, viewer)).needsYou.find((x) => x.caseId === c.id)!;
  expect(blocked).toMatchObject({ needsYou: { reason: "blocked" }, line: "The owner declined €640: “Too expensive. Please get a second quote first.”" });
  expect(blocked.needsYou!.body).toMatch(/^The owner declined €640: “Too expensive\. Please get a second quote first\.” Anna Test and 5 others are staying there (tonight|today)\./);
  expect((await cb.detail(c.id, viewer)).status).toBe("Declined");
});

it("2. withdraws suggestions when the owner approves", async () => {
  const { s, settle, c, fix } = await hotWater();
  const cb = new CaseViewService(orm.em, noDocuments);
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  const runner = new DispatcherAgentService(orm.em, new AgentsService(s.cases, s.tickets, s.workflow), s.cases, s.conversations, s.tickets, s.workflow, suggestions, s.relocation, new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), cb));
  const dispatching: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void dispatching.push(runner.handle(e)));
  await s.owners.estimate(fix.id, { amountEur: 450 }, tom);
  await settle();
  await Promise.all(dispatching);
  await suggestions.propose(c.id, { kind: "widen", ticketKey: fix.key, to: "building" }, "Blocked until Helga Test approves the €450 cost.", { type: "agent", agentId: "dispatcher" });
  await s.owners.decide(fix.id, "o1", { approved: true }, owner);
  await settle();
  await Promise.all(dispatching);
  expect(await suggestions.list({ caseId: c.id, status: "pending" })).toEqual([]);
  const d = await cb.detail(c.id, viewer);
  expect(d.fix.callouts.some((x) => x.kind === "suggestion")).toBe(false);
});

it("3. drafts the colleague's own first words, from the facts as they change", async () => {
  const { s, settle, conv, fix } = await hotWater();
  const copilot = new CopilotService(new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)), s.workflow, new AgentsService(s.cases, s.tickets, s.workflow), s.relocation);
  const draft = async () => (await copilot.suggest(conv.id, { rulesOnly: true, reader: { name: "Lena Meyer" } })).suggestedReply;
  const toldGuest = (await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role === "agent").map((m) => m.text);
  expect(await draft()).toBe("Hi Anna, I'm Lena. I've asked our team to send someone for the boiler, and I'll tell you here as soon as someone has it.");
  expect(toldGuest).not.toContain(await draft());

  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
  await settle();
  // Assigned, not accepted: nothing is presented as settled.
  expect(await draft()).toBe("Hi Anna, I'm Lena. We have given it to a technician; I'll tell you here when they are on their way.");
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom);
  expect(await draft()).toMatch(/^Hi Anna, I'm Lena\. The technician has the boiler and will be there around \d\d:\d\d\.$/);

  // Once she has introduced herself, she does not again.
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi Anna, I'm Lena.", audience: "everyone" }, lena);
  expect(await draft()).toMatch(/^The technician has the boiler and will be there around/);
});

it("offers no draft when nothing changed since the colleague last wrote, and the new fact when one did", async () => {
  const { s, settle, conv, fix } = await hotWater();
  const copilot = new CopilotService(new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)), s.workflow, new AgentsService(s.cases, s.tickets, s.workflow), s.relocation);
  const draft = async () => (await copilot.suggest(conv.id, { rulesOnly: true, reader: { name: "Lena Meyer" } })).suggestedReply;
  const ctrl = new ConversationsController(s.conversations, s.workflow);
  // Lena sends Fixie's draft as it is; the guest writes again.
  await ctrl.post(conv.id, { text: await draft(), audience: "everyone" }, lena);
  await s.conversations.post(conv.id, { role: "guest", text: "Still waiting. Is someone coming today? We have small kids here.", audience: "everyone" }, { type: "guest" });
  // Same facts: no draft (not her own sentence again); the box is empty and she writes.
  expect(await draft()).toBe("");

  // Somebody took the work: the draft says so.
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
  await settle();
  expect(await draft()).toBe("We have given it to a technician; I'll tell you here when they are on their way.");
  await ctrl.post(conv.id, { text: "We have given it to a technician; I'll tell you here when they are on their way.", audience: "everyone" }, lena);
  expect(await draft()).toBe("");

  // A time was set: the draft has it.
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom);
  expect(await draft()).toMatch(/^The technician has the boiler and will be there around \d\d:\d\d\.$/);
  // Blocked: the new fact again, without a time.
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part on order" }, tom);
  expect(await draft()).toBe("The technician has the boiler. It is on hold and will take longer than planned. I'll write to you here when I know more.");
});

it("6. keeps the owner's lists to repair work, without guests' names, and names the building for building work", async () => {
  const { s, c, fix } = await hotWater();
  await s.tickets.create({ caseId: c.id, title: "Ask Anna Test when the plumber may come", description: "Anna prefers mornings.", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  const lift = await s.tickets.create({ caseId: null, title: "Lift out of order", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  const portal = await new OwnerPortalService(orm.em).overview("o1");
  const all = [...portal.awaitingApproval, ...portal.recent];
  // No guest communication: not the "asked for a person" ticket.
  expect(all.some((t) => /asked for a person/.test(t.title))).toBe(false);
  expect(all.map((t) => t.id)).toContain(fix.id);
  const named = all.find((t) => t.title.includes("plumber"))!;
  expect(named.title).toBe("Ask the guest when the plumber may come");
  expect(named.description).toBe("the guest prefers mornings.");
  expect(JSON.stringify(portal)).not.toMatch(/Anna/);
  expect(all.find((t) => t.id === lift.id)!.unitCode).toBe("Test 1, Berlin");
});

it("1. follows the work's current state in the guest's line: assign, un-assign, accept, hand back", async () => {
  const { s, settle, c, fix } = await hotWater();
  const jonas: Actor = { type: "staff", staffId: "jonas", name: "Jonas Becker" };
  const line = async () => (await s.cases.get(c.id)).guestStatus;
  const escalated = await line();
  expect(escalated).toBe("Thanks for trying. I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way.");

  // Assigned by a lead, not accepted yet: nobody has taken it for the guest, the escalation's line.
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, jonas);
  await settle();
  expect(await line()).toBe(escalated);
  expect((await s.cases.get(c.id)).status).toBe("escalated");

  // Un-assigned: back to the escalation's line, and the case waits for a team again.
  await s.tickets.assign(fix.id, { assignee: null }, jonas);
  await settle();
  expect(await line()).toBe(escalated);
  expect((await s.cases.get(c.id)).status).toBe("escalated");

  // Accepted: the playbook's text, as before.
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await settle();
  expect(await line()).toBe("A technician has taken your case.");
});

it("1. hands back to the AI: the guest-communication work is nobody's again, and the line says so", async () => {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The Wi-Fi is down.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  const check = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "check_internet")!;
  // Make the guest wait for it, as the Wi-Fi playbook's line is about it.
  await orm.em.fork().nativeUpdate("Ticket", { id: check.id }, { guestFacing: true });
  const ctrl = new ConversationsController(s.conversations, s.workflow);
  await ctrl.post(conv.id, { text: "Hi, I'm Lena.", audience: "everyone" }, lena);
  await settle();
  expect((await s.cases.get(c.id)).guestStatus).toBe("A colleague has your case and will answer you here.");
  await ctrl.leave(conv.id, "lena", lena);
  await settle();
  expect((await s.tickets.get(check.id)).assignee).toBeNull();
  expect((await s.cases.get(c.id)).guestStatus).not.toMatch(/has your case|is on it/);
});

it("2. never names a colleague or claims presence in the status line; Fixie says it once in the chat", async () => {
  const { s, settle, conv, c } = await hotWater();
  const said = (await s.conversations.messages(conv.id, { includeInternal: false })).map((m) => m.text);
  // Never a name, never that someone is here ("I'll tell you here" is where we write).
  expect((await s.cases.get(c.id)).guestStatus).not.toMatch(/Lena|\bis here\b|here now/);
  const ctrl = new ConversationsController(s.conversations, s.workflow);
  await ctrl.post(conv.id, { text: "Hi Anna, I'm Lena.", audience: "everyone" }, lena);
  await ctrl.leave(conv.id, "lena", lena);
  await settle();
  expect((await s.cases.get(c.id)).guestStatus).not.toMatch(/Lena|here now/);
  // The escalation's answer to the guest says who will answer (the rules concierge sends it as Fixie's reply).
  const again = await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true }, concierge);
  expect(again.guestMessage).toBe("Lena from our team will answer you here.");
  expect(said.join(" ")).not.toMatch(/here now/);
});

it("10. with nobody on duty, says that the team was told and someone will answer", async () => {
  const em = orm.em.fork();
  await em.nativeUpdate(TeamMemberSchema, { team: "t_c" }, { onDuty: false });
  const { s, c } = await hotWater();
  const again = await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true }, concierge);
  expect(again.guestMessage).toBe("I've passed this to our team, and a colleague will answer you here.");
});

it("3. masks the guest's name in every field the owner sees, only that guest's, at Unicode word boundaries", async () => {
  const em = orm.em.fork();
  const r1 = await em.findOneOrFail(ReservationSchema, "r1");
  r1.guest = { ...r1.guest, fullName: "Chloé Tanaka", firstName: "Chloé", lastName: "Tanaka" };
  em.create(ReservationSchema, legacyReservation({
    id: "r_jonas", code: "R-J", unit: "u2", guest: { name: "Jonas García", email: "j@example.com", language: "es" },
    checkIn: new Date(Date.now() - 86_400_000), checkOut: new Date(Date.now() + 86_400_000), guests: 1, channel: "direct", status: "in_house", purpose: "leisure",
  }));
  await em.flush();
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const t = await s.tickets.create({ caseId: c.id, title: "Call chloé about the boiler", description: "Ms Tanaka prefers mornings. Chloé's kids sleep until 9.", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  await s.tickets.comment(t.id, { text: "Jonas Becker asked Tom to go. TANAKA is home after 18:00.", internal: true }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
  // a team note (internal) never reaches the owner; a comment that is not internal does, redacted.
  await s.tickets.comment(t.id, { text: "TANAKA is home after 18:00, on +49 170 5550101.", internal: false }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
  await s.owners.estimate(t.id, { amountEur: 500, note: "Chloé wants it today; a new pump" }, tom);
  // The other guest, Jonas García, has a case too: his name is not taken out of Chloé's ticket.
  const conv2 = await s.conversations.findOrStart({ reservationId: "r_jonas", channel: "app_chat" });
  await s.cases.open({ conversationId: conv2.id, playbookId: "other", summary: "Noise" }, concierge);

  const portal = await new OwnerPortalService(orm.em).overview("o1");
  const v = portal.awaitingApproval.find((x) => x.id === t.id)!;
  expect(v.title).toBe("Call the guest about the boiler");
  expect(v.description).toBe("the guest prefers mornings. the guest's kids sleep until 9.");
  expect(v.approval!.reason).toBe("the guest wants it today; a new pump");
  expect(v.notes.map((n) => n.text)).toEqual(["the guest is home after 18:00, on [phone]."]);
  expect(JSON.stringify(portal)).not.toMatch(/Chlo|Tanaka/i);
});

it("3. writes a generated reason from the work's name, not the raw title", async () => {
  const { s, fix } = await hotWater();
  await orm.em.fork().nativeUpdate("Ticket", { id: fix.id }, { title: "Fix Anna's boiler" });
  await s.owners.estimate(fix.id, { amountEur: 640 }, tom);
  const v = (await new OwnerPortalService(orm.em).overview("o1")).awaitingApproval.find((x) => x.id === fix.id)!;
  expect(v.approval!.reason).toMatch(/^Estimated €640 for /);
  expect(v.approval!.reason).not.toMatch(/Anna/);
});

it("4. lists a guest-communication job that waits for this owner's OK", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "other", summary: "Hob will not turn on" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  const review = tickets.find((t) => t.team === "guest_communication")!;
  await s.owners.estimate(review.id, { amountEur: 450, note: "New hob" }, lena);
  const portal = await new OwnerPortalService(orm.em).overview("o1");
  expect(portal.awaitingApproval.map((x) => x.id)).toEqual([review.id]);
});

it("5. withdraws every suggestion written before the change, and the brief says it may come back", async () => {
  const { s, settle, c, fix } = await hotWater();
  const cb = new CaseViewService(orm.em, noDocuments);
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  const runner = new DispatcherAgentService(orm.em, new AgentsService(s.cases, s.tickets, s.workflow), s.cases, s.conversations, s.tickets, s.workflow, suggestions, s.relocation, new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), cb));
  const dispatching: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void dispatching.push(runner.handle(e)));
  const dispatcher: Actor = { type: "agent", agentId: "dispatcher" };
  const other = await s.tickets.create({ caseId: c.id, title: "Check the boiler before the next arrival", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  const aboutFix = await suggestions.propose(c.id, { kind: "widen", ticketKey: fix.key, to: "building" }, "The guest has small children.", dispatcher);
  const aboutOther = await suggestions.propose(c.id, { kind: "widen", ticketKey: other.key, to: "building" }, "The next guest is close.", dispatcher);
  await setParty(orm, "r1", 2); // so U2 fits the party
  const move = await suggestions.propose(c.id, { kind: "relocate", unitCode: "U2" }, "U2 is free.", dispatcher);
  expect([aboutFix, aboutOther, move].every(Boolean)).toBe(true);
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part on order" }, tom);
  await Promise.all(dispatching);
  const by = async (id: string) => (await suggestions.list({ caseId: c.id })).find((x) => x.id === id)!.status;
  expect(await by(aboutFix!.id)).toBe("stale");
  expect(await by(move!.id)).toBe("stale");
  // also the one about other work; it was written from the same reading of the case.
  expect(await by(aboutOther!.id)).toBe("stale");
  await settle();
  await Promise.all(dispatching);
  const brief = await runner.brief(c.id);
  const withdrawn = brief.split('Withdrawn by the system because the facts changed (not a "no": propose one again if it still holds now):')[1]!.split("\n\n")[0]!;
  expect(withdrawn).toContain(fix.key);
  expect(withdrawn).toContain('"relocate"');
  expect(withdrawn).toContain(other.key);
});

it("8. drafts no arrival time while the work is blocked, in words a guest uses", async () => {
  const em = orm.em.fork();
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "smart_lock", model: "Nuki", selfHelpSteps: ["Hold the button."] }]);
  await em.flush();
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The door code does not work.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "locked_out", summary: "Keypad" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, concierge);
  const visit = (await s.tickets.list({ caseId: c.id })).find((t) => t.guestFacing)!;
  await s.tickets.assign(visit.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.setEta(visit.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom);
  const copilot = new CopilotService(new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)), s.workflow, new AgentsService(s.cases, s.tickets, s.workflow), s.relocation);
  const draft = async () => (await copilot.suggest(conv.id, { rulesOnly: true, reader: { name: "Lena Meyer" } })).suggestedReply;
  expect(await draft()).not.toMatch(/smart_lock/);
  await s.tickets.changeStatus(visit.id, { to: "blocked", reason: "Needs a new lock" }, tom);
  const blocked = await draft();
  expect(blocked).toMatch(/is on hold and will take longer than planned/);
  expect(blocked).not.toMatch(/around \d/);
  expect(blocked).toMatch(/door lock/);
});

it("1. a notice posted into the chat is not an answer to a guest who waits", async () => {
  const { s, settle, conv, c, cb } = await hotWater();
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi, I'm Lena.", audience: "everyone" }, lena);
  await settle();
  await s.conversations.post(conv.id, { role: "guest", text: "Any news?", audience: "everyone" }, { type: "guest" });
  // A building notice reaches the guest's chat as a visible system line.
  await s.conversations.post(conv.id, { role: "system", text: "Notice for the building: the lift is out of order.", audience: "everyone" }, { type: "system" });
  const card = (await cb.board({ scope: "all" }, viewer)).needsYou.find((x) => x.caseId === c.id)!;
  expect(card.needsYou?.reason).toBe("guest_waiting");
  // The guest's last words, alone: Lena wrote to the guest since their message before. Not the notice.
  expect(card.needsYou!.body).toContain("“Any news?”");
  expect(card.needsYou!.body).not.toMatch(/lift/);
});

