/**
 * After the guest is moved, the apartment's problem stays in view and its follow-ups stay.
 * Through the real services: what a move withdraws, the guest's open question, the board's row.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent, SuggestedChange } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { DispatcherAgentService } from "../src/dispatcher/dispatcher-agent.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { SuggestionsService } from "../src/domain/suggestions.service.js";
import { EventSchema, SuggestionSchema, TeamSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { caseToWrite } from "../src/documents/documents.service.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { scriptedModel } from "./mock-model.js";
import { ReservationSchema } from "../src/entities/index.js";
import { createTeam, createTestOrm, resetDb, services, tomorrowAt, equipmentOf, legacyReservation } from "./db.js";
import { HANDOVER_STEP } from "../src/domain/tickets.service.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { emptyUntil, guestNamesOf, inHouseInBuilding, loadCase, stayingIn } from "../src/documents/record.js";
import { KINDS } from "../src/documents/kinds.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { GuestController } from "../src/http/guest.controller.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const dispatcher: Actor = { type: "agent", agentId: "dispatcher" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const jonas: Actor = { type: "staff", staffId: "jonas", name: "Jonas Becker" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const viewer = { staffId: "jonas", name: "Jonas Becker" };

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
  // The next guests arrive in the apartment tomorrow at 16:00.
  em.create(ReservationSchema, legacyReservation({ id: "r2", code: "R-2", unit: "u1", guest: { name: "Ben Next", email: "ben@example.com", language: "en" }, checkIn: tomorrowAt(16), checkOut: new Date(tomorrowAt(16).getTime() + 3 * 86_400_000), guests: 2, channel: "direct", status: "upcoming", purpose: "leisure" }));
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
  const status = async (id: string) => (await orm.em.fork().findOneOrFail(SuggestionSchema, id)).status;
  return { s, c, conv, fix, cb, suggestions, done, status, runner };
}


const owner: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };
const change = {
  quote: { kind: "create", title: "Second quote for the cracked heat exchanger", description: "", team: "property_management", priority: "p2", scope: "unit" },
  nextGuests: { kind: "create", title: "Plan for the next guests without hot water", description: "", team: "guest_communication", priority: "p2", scope: "unit" },
  keys: { kind: "create", title: "Prepare U2 and hand over keys around 13:00", description: "", team: "property_management", priority: "p2", scope: "reservation" },
  refund: { kind: "create", title: "Offer Anna a refund for the night without hot water", description: "", team: "guest_communication", priority: "p3", scope: "reservation" },
  ask: { kind: "create", title: "Ask Anna whether she wants to move", description: "", team: "guest_communication", priority: "p2", scope: "reservation" },
  move: { kind: "relocate", unitCode: "U2" },
} satisfies Record<string, SuggestedChange>;

/** The tester's story up to the move: €980 declined with "Get a second quote", the suggestions, the guest's answer. */
async function declinedWithSuggestions(model?: ReturnType<typeof scriptedModel>["model"]) {
  const w = await hotWater(model);
  const { s, fix, done, suggestions, c } = w;
  // Fixie answered the guest's report (the concierge does in the api).
  await s.conversations.post(w.conv.id, { role: "agent", text: "I've asked for a technician.", audience: "everyone" }, concierge);
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.owners.estimate(fix.id, { amountEur: 980, note: "The heat exchanger is cracked." }, tom);
  await done();
  await s.owners.decide(fix.id, "o1", { approved: false, note: "Get a second quote." }, owner);
  await done();
  const ids: Record<string, string> = {};
  for (const [name, ch] of Object.entries(change)) {
    const out = await suggestions.propose(c.id, ch, `Reason for ${name}.`, dispatcher);
    expect(out, name).toBeTruthy();
    ids[name] = out!.id;
  }
  return { ...w, ids };
}

const move = async (w: Awaited<ReturnType<typeof hotWater>>, as: Actor = lena) => {
  const option = (await w.s.relocation.options(w.c.id)).find((o) => o.code === "U2")!;
  await w.s.relocation.relocate(w.c.id, { unitId: option.unitId }, as);
  await w.done();
};

it("moving the guest withdraws the move and on-site work for the stay (the keys); the second quote, the next guests, the refund and the word with the guest stay, and the case's closing does not expire them", async () => {
  const w = await declinedWithSuggestions();
  await move(w);
  const st = async (n: string) => w.status(w.ids[n]!);
  expect(await st("move")).toBe("stale");
  expect(await st("keys")).toBe("stale");
  for (const n of ["quote", "nextGuests", "ask", "refund"]) expect(await st(n), n).toBe("pending");
  // They stay on the Fix tab of the moved case, and new ones can still be proposed about the apartment.
  const d = await w.cb.detail(w.c.id, viewer);
  const shown = d.fix.callouts.flatMap((x) => (x.kind === "suggestion" ? [x.suggestion.id] : []));
  expect(shown.sort()).toEqual([w.ids.quote, w.ids.nextGuests, w.ids.ask, w.ids.refund].sort());
  expect(await w.suggestions.propose(w.c.id, { kind: "create", title: "Check the boiler pressure", description: "", team: "property_management", priority: "p3", scope: "unit" }, "x", dispatcher)).toBeTruthy();
  // Accepting one still works on the moved case.
  expect(await w.suggestions.resolve(w.ids.quote!, { decision: "accept" }, jonas)).toMatchObject({ status: "accepted" });
});

it("a case closed without a move still expires its suggestions", async () => {
  const w = await declinedWithSuggestions();
  await w.s.cases.setStatus(w.c.id, "resolved", jonas);
  await w.done();
  for (const n of ["quote", "nextGuests", "keys", "refund", "move"]) expect(await w.status(w.ids[n]!), n).toBe("stale");
});

it("after the move the dispatcher still looks at the case (to write for the new situation)", async () => {
  const { model } = scriptedModel([{ text: '{"suggestions":[]}' }]);
  const w = await declinedWithSuggestions(model);
  w.runner.autoRun = true;
  try {
    await move(w);
    expect(w.runner.scheduled).toContain(w.c.id);
  } finally {
    w.runner.onModuleDestroy();
  }
});

it("the guest's question survives the move (the move's message is an update); a plain yes is answered by it", async () => {
  const w = await declinedWithSuggestions();
  const chat = new ConversationsController(w.s.conversations, w.s.workflow);
  await chat.post(w.conv.id, { text: "Hi Anna, I'm Lena. Would you like to move to another apartment?", audience: "everyone" }, lena);
  await w.s.conversations.post(w.conv.id, { role: "guest", text: "yes please, we'll move. can we get there around 1pm?", audience: "everyone" }, { type: "guest" });
  await w.done();
  await move(w);
  const msgs = await w.s.conversations.messages(w.conv.id, { includeInternal: false });
  expect(msgs.at(-1)).toMatchObject({ role: "staff", kind: "update" });
  const d = await w.cb.detail(w.c.id, { staffId: "lena", name: "Lena Meyer" }, { team: "guest_communication" });
  expect(d.guestWaiting).toBe(true);
  expect(d.card.needsYou?.reason).toBe("guest_waiting");
});

it("a plain yes is answered by the move's message", async () => {
  const v = await declinedWithSuggestions();
  await new ConversationsController(v.s.conversations, v.s.workflow).post(v.conv.id, { text: "Would you like to move?", audience: "everyone" }, lena);
  await v.s.conversations.post(v.conv.id, { role: "guest", text: "Yes please, thank you!", audience: "everyone" }, { type: "guest" });
  await move(v);
  expect((await v.s.conversations.messages(v.conv.id, { includeInternal: false })).at(-1)?.kind).toBeUndefined();
  expect((await v.cb.detail(v.c.id, { staffId: "lena", name: "Lena Meyer" }, { team: "guest_communication" })).guestWaiting).toBe(false);
});

const lenaV = { staffId: "lena", name: "Lena Meyer" };
const rowOf = (w: Awaited<ReturnType<typeof hotWater>>) => async (v: { staffId: string; name: string; team?: "guest_communication" | "property_management" }, q: { team?: "guest_communication" | "property_management" } = {}) => {
  const b = await w.cb.board({ scope: "all", ...q }, v);
  const where = b.needsYou.some((x) => x.caseId === w.c.id) ? "needs" : (b.waitingForOthers ?? []).some((x) => x.caseId === w.c.id) ? "others" : b.onTrack.some((x) => x.caseId === w.c.id) ? "quiet" : "none";
  return { where, card: [...b.needsYou, ...(b.waitingForOthers ?? []), ...b.onTrack].find((x) => x.caseId === w.c.id)!, detail: await w.cb.detail(w.c.id, v, q) };
};

it("after the move the row is about the apartment; it needs the lead until a way forward with a time, then waits for nobody", async () => {
  const w = await declinedWithSuggestions();
  await move(w, jonas);
  const row = rowOf(w);
  const jon = await row(viewer);
  expect(jon.where).toBe("needs");
  expect(jon.card.needsYou?.headline).toBe("U1: no hot water, next guests tomorrow 16:00");
  expect(jon.card.needsYou?.body).toBe("Helga Test declined €980: “Get a second quote.”");
  expect(jon.detail.subtitle).toBe("Anna Test · now in U2, moved from U1");
  expect(jon.detail.status).toBe("Declined");
  // Guest communication has no guest waiting there.
  const len = await row(lenaV, { team: "guest_communication" });
  expect(len.where).not.toBe("needs");
  expect(len.card.line).toBe("U1: no hot water, next guests tomorrow 16:00. Helga Test declined €980: “Get a second quote.” And 1 more.");

  // A second estimate approved, then the part has a time given during the hold: 6 h before the next guests. Nobody is waited for.
  await w.s.owners.estimate(w.fix.id, { amountEur: 850, note: "Second quote." }, tom);
  await w.done();
  await w.s.owners.decide(w.fix.id, "o1", { approved: true }, owner);
  await w.done();
  await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", reason: "The new heat exchanger arrives tomorrow 10:00." }, tom);
  await w.s.tickets.setEta(w.fix.id, { eta: tomorrowAt(10).toISOString() }, tom);
  await w.done();
  const later = await row(viewer);
  expect(later.card.needsYou?.reason).not.toBe("blocked");
  expect(later.card.line).toContain("On hold until tomorrow 10:00, 6 h before the next guests: “The new heat exchanger arrives tomorrow 10:00.”");
  expect(later.detail.fix.steps.find((x) => x.label === "On hold")).toMatchObject({ state: "now", note: "until tomorrow 10:00" });
});

it("a guest in house on hold until tomorrow, no suggestion: guest communication on duty decides, everyone else reads who, until Lena leaves it as it is", async () => {
  const w = await hotWater();
  await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
  await w.s.tickets.changeStatus(w.fix.id, { to: "acknowledged" }, tom);
  await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", reason: "The part comes tomorrow." }, tom);
  await w.s.tickets.setEta(w.fix.id, { eta: tomorrowAt(10).toISOString() }, tom);
  await w.done();
  const row = rowOf(w);
  // Nobody answers Anna: Lena is on duty in guest communication, she decides.
  const len = await row({ ...lenaV, team: "guest_communication" }, { team: "guest_communication" });
  expect(len.where).toBe("needs");
  expect(len.card.needsYou?.body).toMatch(/^Anna has no hot water (tonight|today)\. On hold until tomorrow 10:00, 6 h before the next guests: “The part comes tomorrow\.”$/);
  expect(len.detail.fix.callouts[0]).toMatchObject({ kind: "hold_with_guest", canMove: true, leaveLabel: "Leave it until tomorrow 10:00" });
  // The lead reads one line under "Waiting for someone else", without the three actions.
  const jon = await row(viewer);
  expect(jon.where).toBe("others");
  expect(jon.card.needsYou?.body).toBe("Waits for Lena to decide: move, refund or leave it.");
  expect(jon.card.waitingFor?.name).toBe("Lena");
  expect(jon.detail.fix.callouts.some((x) => x.kind === "hold_with_guest")).toBe(false);
  // The job's own team reads the same line: one need, one person.
  const colleague = await row({ staffId: "erik", name: "Erik Maintenance", team: "property_management" }, { team: "property_management" });
  expect(colleague.where).toBe("others");
  expect(colleague.card.needsYou?.body).toBe("Waits for Lena to decide: move, refund or leave it.");
  expect(colleague.card.waitingFor?.name).toBe("Lena");
  // Only guest communication decides: not the technician, not the lead.
  await expect(w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, tom)).rejects.toThrow(/guest communication/);
  await expect(w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, jonas)).rejects.toThrow(/guest communication/);
  // Lena leaves it as it is until then: recorded once, and it waits for Tom.
  await w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, lena);
  await w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, lena);
  await w.done();
  const accepted = (await orm.em.fork().find(EventSchema, { caseId: w.c.id, type: "case.hold_accepted" })).length;
  expect(accepted).toBe(1);
  expect((await row({ ...lenaV, team: "guest_communication" }, { team: "guest_communication" })).where).not.toBe("needs");
});

it("hold-accepted refuses a job that is not on hold with a time, and a closed case", async () => {
  const w = await hotWater();
  await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
  await expect(w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, lena)).rejects.toThrow(/not on hold with a time/);
  await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", reason: "The part comes tomorrow." }, tom);
  await w.s.tickets.setEta(w.fix.id, { eta: tomorrowAt(10).toISOString() }, tom);
  await w.s.cases.setStatus(w.c.id, "resolved", jonas);
  await expect(w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, lena)).rejects.toThrow(/closed/);
});

it("a case that was moved, reopened and closed again is closed: hold-accepted is for a case closed by the move only", async () => {
  const w = await declinedWithSuggestions();
  await move(w, jonas);
  await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", reason: "The part comes tomorrow." }, tom);
  await w.s.tickets.setEta(w.fix.id, { eta: tomorrowAt(10).toISOString() }, tom);
  await w.done();
  await w.s.cases.setStatus(w.c.id, "in_progress", jonas);
  await w.s.cases.setStatus(w.c.id, "resolved", jonas);
  await expect(w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, lena)).rejects.toThrow(/closed/);
});

it("after the move the next guests check in (by the clock, not the status) while the repair is on hold: someone lives with it again", async () => {
  const w = await declinedWithSuggestions();
  await move(w, jonas);
  await w.s.owners.estimate(w.fix.id, { amountEur: 850, note: "Second quote." }, tom);
  await w.done();
  await w.s.owners.decide(w.fix.id, "o1", { approved: true }, owner);
  await w.done();
  await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", reason: "The part comes tomorrow." }, tom);
  await w.s.tickets.setEta(w.fix.id, { eta: tomorrowAt(10).toISOString() }, tom);
  await w.done();
  expect((await rowOf(w)(viewer)).card.needsYou?.reason).not.toBe("blocked");
  // Ben's check-in time has come (the dates move; the reservation stays "upcoming", as nothing changes it at check-in).
  await orm.em.fork().nativeUpdate(ReservationSchema, { id: "r2" }, { checkInAt: new Date(Date.now() - 60_000) });
  expect((await orm.em.fork().findOneOrFail(ReservationSchema, "r2")).lifecycleState).toBe("confirmed");
  const len = await rowOf(w)({ ...lenaV, team: "guest_communication" }, { team: "guest_communication" });
  expect(len.where).toBe("needs");
  expect(len.card.needsYou?.body).toMatch(/^Ben has no hot water (tonight|today)\. On hold until tomorrow 10:00/);
  expect(len.detail.fix.callouts[0]).toMatchObject({ kind: "hold_with_guest", guestName: "Ben Next", canMove: false });
});

it("a hold after an earlier promised time is no timed hold: it waits for the person with the job", async () => {
  const w = await hotWater();
  await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
  await w.s.tickets.setEta(w.fix.id, { eta: new Date(Date.now() + 30 * 60_000).toISOString() }, tom);
  await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", reason: "No part available, need to order." }, tom);
  await w.done();
  // Explicit times: the promise at 10 min ago, the hold now.
  await orm.em.fork().nativeUpdate(EventSchema, { ticketId: w.fix.id, type: "ticket.eta_set" }, { at: new Date(Date.now() - 10 * 60_000) });
  const d = await w.cb.detail(w.c.id, viewer);
  expect(d.card.needsYou?.reason).toBe("blocked");
  expect(JSON.stringify(d)).not.toContain("On hold until");
  expect(d.fix.callouts.some((x) => x.kind === "hold_with_guest")).toBe(false);
});

it("the check's due time moves only when it must, follows the repair's time, goes back when it is cleared, and follows a check created after the time", async () => {
  // The next guests arrive in 40 h: the check is due by its SLA (24 h), before the buffer before the arrival.
  await orm.em.fork().nativeUpdate(ReservationSchema, { id: "r2" }, { checkInAt: new Date(Date.now() + 40 * 3_600_000) });
  const w = await hotWater();
  const check = (await w.s.tickets.list({ caseId: w.c.id })).find((t) => t.playbookStep === "precheck_next_arrival")!;
  expect(check).toBeTruthy();
  const rule = check.dueAt!;
  await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
  // Tonight in 6 h: the check is due after that anyway. It does not move.
  await w.s.tickets.setEta(w.fix.id, { eta: new Date(Date.now() + 6 * 3_600_000).toISOString() }, tom);
  await w.done();
  expect((await w.s.tickets.get(check.id)).dueAt).toBe(rule);
  // In 30 h: the check follows to half an hour after it, through the dispatcher's rule.
  const late = new Date(Date.now() + 30 * 3_600_000);
  await w.s.tickets.setEta(w.fix.id, { eta: late.toISOString() }, tom);
  await w.done();
  expect((await w.s.tickets.get(check.id)).dueAt).toBe(new Date(late.getTime() + 30 * 60_000).toISOString());
  const timeline = await w.s.tickets.timeline(check.id);
  expect(timeline.find((e) => e.type === "ticket.due_set")).toMatchObject({ actor: { type: "agent", agentId: "dispatcher" } });
  // The sweep reads the same time.
  expect(await w.s.tickets.overdue(new Date(late.getTime()))).not.toContain(check.id);
  expect(await w.s.tickets.overdue(new Date(late.getTime() + 31 * 60_000))).toContain(check.id);
  // The time is cleared (Tom is taken off the job): the check goes back to what the rule gives.
  await w.s.tickets.assign(w.fix.id, { assignee: null }, jonas);
  await w.done();
  const back = Date.parse((await w.s.tickets.get(check.id)).dueAt!);
  expect(Math.abs(back - Date.parse(rule))).toBeLessThan(60_000);
});

it("a check created after the repair already has a time follows it", async () => {
  // No next arrival within 48 h at first: no check.
  await orm.em.fork().nativeUpdate(ReservationSchema, { id: "r2" }, { checkInAt: new Date(Date.now() + 72 * 3_600_000) });
  const w = await hotWater();
  expect((await w.s.tickets.list({ caseId: w.c.id })).some((t) => t.playbookStep === "precheck_next_arrival")).toBe(false);
  await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
  const eta = new Date(Date.now() + 30 * 3_600_000);
  await w.s.tickets.setEta(w.fix.id, { eta: eta.toISOString() }, tom);
  await w.done();
  // The next guests come in 40 h now; the dispatcher's rules open the check on the next change.
  await orm.em.fork().nativeUpdate(ReservationSchema, { id: "r2" }, { checkInAt: new Date(Date.now() + 40 * 3_600_000) });
  await w.s.tickets.changeStatus(w.fix.id, { to: "acknowledged" }, tom);
  await w.done();
  const check = (await w.s.tickets.list({ caseId: w.c.id })).find((t) => t.playbookStep === "precheck_next_arrival");
  expect(check).toBeTruthy();
  expect(check!.dueAt).toBe(new Date(eta.getTime() + 30 * 60_000).toISOString());
});

it("a due time moved by the rule asks the papers again", () => {
  expect(caseToWrite({ type: "ticket.due_set", caseId: "case_1", ticketId: "t", dueAt: new Date().toISOString(), reason: "x", id: "e", at: new Date().toISOString(), actor: { type: "system" } })).toBe("case_1");
});

it("a move closes no hand-over, ever: the person called for money, Fixie's reply, “yes please”, the move", async () => {
  const w = await declinedWithSuggestions();
  // The guest asks for tonight's money back; the concierge calls a person and answers.
  await w.s.conversations.post(w.conv.id, { role: "guest", text: "Can I get tonight's money back?", audience: "everyone" }, { type: "guest" });
  await w.s.workflow.escalate({ caseId: w.c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: true, handoverKind: "money" }, concierge);
  await w.done();
  await w.s.conversations.post(w.conv.id, { role: "agent", text: "Lena will answer you here.", audience: "everyone" }, concierge);
  await w.s.conversations.post(w.conv.id, { role: "guest", text: "yes please", audience: "everyone" }, { type: "guest" });
  const handover = async () => (await w.s.tickets.list({ caseId: w.c.id })).find((t) => t.playbookStep === HANDOVER_STEP);
  const open = await handover();
  expect(open?.status).toBe("todo");
  await move(w);
  // A plain yes: the move's message answers it (no update), and still closes no hand-over.
  const last = (await w.s.conversations.messages(w.conv.id, { includeInternal: false })).at(-1);
  expect(last?.kind).toBeUndefined();
  expect((await handover())!.status).toBe("todo");
});

it("the move's message is an update for every reader: it closes no hand-over and the room stays with the colleague", async () => {
  const w = await declinedWithSuggestions();
  const chat = new ConversationsController(w.s.conversations, w.s.workflow);
  await chat.post(w.conv.id, { text: "Hi Anna, I'm Lena. Would you like to move?", audience: "everyone" }, lena);
  await w.done();
  // The guest asks for a person again and asks something: a hand-over is open.
  await w.s.conversations.post(w.conv.id, { role: "guest", text: "yes, but can I get a refund for tonight?", audience: "everyone" }, { type: "guest" });
  await w.s.workflow.escalate({ caseId: w.c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: true }, concierge);
  await w.done();
  const handover = async () => (await w.s.tickets.list({ caseId: w.c.id })).find((t) => t.playbookStep === HANDOVER_STEP);
  const open = await handover();
  await move(w);
  expect((await w.s.conversations.messages(w.conv.id, { includeInternal: false })).at(-1)).toMatchObject({ kind: "update" });
  expect(open).toBeTruthy();
  expect((await handover())!.status).toBe(open!.status);
  // The colleague keeps the room while the question is open.
  expect((await w.s.conversations.get(w.conv.id)).mode).not.toBe("agent");
  const d = await w.cb.detail(w.c.id, lenaV, { team: "guest_communication" });
  expect(d.guestWaiting).toBe(true);
});

/** On hold until tomorrow 10:00 with Anna in house (the time given during the hold). */
async function inHouseHold() {
  const w = await hotWater();
  await w.s.conversations.post(w.conv.id, { role: "agent", text: "I've asked for a technician.", audience: "everyone" }, concierge);
  await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
  await w.s.tickets.changeStatus(w.fix.id, { to: "acknowledged" }, tom);
  await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", reason: "The part comes tomorrow." }, tom);
  await w.s.tickets.setEta(w.fix.id, { eta: tomorrowAt(10).toISOString() }, tom);
  await w.done();
  return w;
}

it("Jonas answers Anna once: the board names Lena (on duty) and the api accepts exactly her", async () => {
  const w = await inHouseHold();
  await new ConversationsController(w.s.conversations, w.s.workflow).post(w.conv.id, { text: "Hi Anna, the part comes tomorrow morning.", audience: "everyone" }, jonas);
  await w.done();
  expect((await w.s.conversations.get(w.conv.id)).assigneeId).toBe("jonas");
  const row = rowOf(w);
  // Jonas is the room's assignee but not of guest communication: no buttons, he reads who decides.
  const jon = await row(viewer);
  expect(jon.card.needsYou?.body).toBe("Waits for Lena to decide: move, refund or leave it.");
  expect(jon.detail.fix.callouts.some((x) => x.kind === "hold_with_guest")).toBe(false);
  const len = await row({ ...lenaV, team: "guest_communication" }, { team: "guest_communication" });
  expect(len.detail.fix.callouts.some((x) => x.kind === "hold_with_guest")).toBe(true);
  await expect(w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, jonas)).rejects.toThrow(/Only Lena Meyer decides/);
  await w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, lena);
});

it("a partner's apartment: the partner's guest communication decides, Arbio's people read who", async () => {
  const em = orm.em.fork();
  await em.nativeUpdate(UnitSchema, { id: "u1" }, { manager: "m_partner" });
  await createTeam(em, { manager: "m_partner", id: "t_pc", kind: "guest_communication", name: "Partner Guest Care", city: null, people: [{ id: "katrin", name: "Katrin Brandt" }], onDutyId: "katrin" });
  await createTeam(em, { manager: "m_partner", id: "t_pm", kind: "property_management", name: "Partner Maintenance", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
  const w = await inHouseHold();
  const row = rowOf(w);
  const kat = await row({ staffId: "katrin", name: "Katrin Brandt", team: "guest_communication" }, { team: "guest_communication" });
  expect(kat.where).toBe("needs");
  expect(kat.detail.fix.callouts[0]).toMatchObject({ kind: "hold_with_guest" });
  // Arbio's lead reads the status line, without the buttons; Arbio's guest communication cannot decide.
  const jon = await row(viewer);
  expect(jon.detail.status).toBe("Waiting for Katrin");
  expect(jon.card.needsYou?.body).toBe("Waits for Katrin to decide: move, refund or leave it.");
  expect(jon.detail.fix.callouts.some((x) => x.kind === "hold_with_guest")).toBe(false);
  await expect(w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, lena)).rejects.toThrow(/Katrin/);
  await w.s.cases.acceptHold(w.c.id, { ticketId: w.fix.id }, { type: "staff", staffId: "katrin", name: "Katrin Brandt" });
});

it("Ben checked in by the clock (still “upcoming”): the papers, the apartment page, the owner portal and the guest app all see him", async () => {
  const w = await declinedWithSuggestions();
  await move(w, jonas);
  // Before: nobody there until Ben arrives.
  let rec = (await loadCase(orm.em.fork(), w.c.id))!;
  expect(stayingIn(rec, new Date())).toBeNull();
  expect(emptyUntil(rec, new Date())).toBe(tomorrowAt(16).toISOString());
  // The clock moves, the status does not.
  await orm.em.fork().nativeUpdate(ReservationSchema, { id: "r2" }, { checkInAt: new Date(Date.now() - 60_000) });
  expect((await orm.em.fork().findOneOrFail(ReservationSchema, "r2")).lifecycleState).toBe("confirmed");
  const now = new Date();
  rec = (await loadCase(orm.em.fork(), w.c.id))!;
  // The repair order names who is in the apartment; nobody says it is empty.
  expect(stayingIn(rec, now)?.guest.fullName).toBe("Ben Next");
  expect(emptyUntil(rec, now)).toBeNull();
  const order = KINDS.repair_order.render(rec, { status: "sent", serial: 1, writtenAt: now, sentAt: now, signedAt: null } as never, new Map());
  expect(JSON.stringify(order.body)).toContain("Ben Next, 2 guests.");
  // Ben gets the building notice; the privacy check knows his name.
  expect(inHouseInBuilding(rec, now).map((r) => r.id)).toContain("r2");
  expect(guestNamesOf(rec, now)).toContain("Ben Next");
  // The apartment's page and the owner portal: someone is staying.
  const apt = await new ApartmentsService(orm.em, new JobViewService(orm.em, w.s.conversations), w.cb).detail("U1");
  expect(apt.tonight?.guestName).toBe("Ben Next");
  const portal = await new OwnerPortalService(orm.em).overview("o1");
  expect(portal.units.find((u) => u.code === "U1")?.occupied).toBe(true);
  // Ben opens the guest app for the apartment.
  const session = await new GuestController(orm.em, w.s.conversations, w.s.workflow).session({ unitCode: "U1" });
  expect(session.reservationId).toBe("r2");
});

it("a guest who left early or cancelled is not staying, whatever the dates say", async () => {
  await orm.em.fork().nativeUpdate(ReservationSchema, { id: "r1" }, { lifecycleState: "completed" });
  await expect(new GuestController(orm.em, services(orm).conversations, services(orm).workflow).session({ unitCode: "U1" })).rejects.toThrow();
  const portal = await new OwnerPortalService(orm.em).overview("o1");
  expect(portal.units.find((u) => u.code === "U1")?.occupied).toBe(false);
});

it("a finished repair keeps its floor: the check never falls back before it ended plus half an hour", async () => {
  await orm.em.fork().nativeUpdate(ReservationSchema, { id: "r2" }, { checkInAt: new Date(Date.now() + 40 * 3_600_000) });
  const w = await hotWater();
  const check = (await w.s.tickets.list({ caseId: w.c.id })).find((t) => t.playbookStep === "precheck_next_arrival")!;
  // The check's own rule gives a time in a few minutes (written almost a day ago).
  await orm.em.fork().nativeUpdate(TicketSchema, { id: check.id }, { createdAt: new Date(Date.now() - 23.9 * 3_600_000), dueAt: new Date(Date.now() + 6 * 60_000) });
  await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
  const eta = new Date(Date.now() + 30 * 3_600_000);
  await w.s.tickets.setEta(w.fix.id, { eta: eta.toISOString() }, tom);
  await w.done();
  expect((await w.s.tickets.get(check.id)).dueAt).toBe(new Date(eta.getTime() + 30 * 60_000).toISOString());
  // Done now: the check is due half an hour after that, not back at the rule's few minutes.
  await w.s.tickets.changeStatus(w.fix.id, { to: "acknowledged" }, tom);
  await w.s.tickets.changeStatus(w.fix.id, { to: "in_progress" }, tom);
  const doneAt = Date.now();
  await w.s.tickets.changeStatus(w.fix.id, { to: "done" }, tom);
  await w.done();
  const due = Date.parse((await w.s.tickets.get(check.id)).dueAt!);
  expect(Math.abs(due - (doneAt + 30 * 60_000))).toBeLessThan(60_000);
  const last = (await w.s.tickets.timeline(check.id)).filter((e) => e.type === "ticket.due_set").at(-1);
  expect(last).toMatchObject({ reason: expect.stringMatching(/^After “.+” \(done \d\d:\d\d\), before the next guests arrive\.$/) });
});

it("a capped due time says the repair comes after the check; eta_set comes before due_set, and both ask the papers", async () => {
  const w = await hotWater();
  const check = (await w.s.tickets.list({ caseId: w.c.id })).find((t) => t.playbookStep === "precheck_next_arrival")!;
  await orm.em.fork().nativeUpdate(TicketSchema, { id: check.id }, { createdAt: new Date(Date.now() - 23.9 * 3_600_000), dueAt: new Date(Date.now() + 6 * 60_000) });
  await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
  // Expected an hour before the next guests: the check cannot follow past arrival minus its 2 h.
  await w.s.tickets.setEta(w.fix.id, { eta: tomorrowAt(15).toISOString() }, tom);
  await w.done();
  expect((await w.s.tickets.get(check.id)).dueAt).toBe(tomorrowAt(14).toISOString());
  const dueSet = (await w.s.tickets.timeline(check.id)).find((e) => e.type === "ticket.due_set")!;
  expect(dueSet).toMatchObject({ reason: "Before the next guests arrive (16:00). “" + w.fix.title + "” is expected at 15:00, after this check." });
  // The order in the log: the repair's time, then the check's due time; each asks the papers again.
  const log = await orm.em.fork().find(EventSchema, { caseId: w.c.id, type: { $in: ["ticket.eta_set", "ticket.due_set"] } }, { orderBy: { at: "asc" } });
  expect(log.map((e) => e.type)).toEqual(["ticket.eta_set", "ticket.due_set"]);
  for (const e of log) expect(caseToWrite(e.payload)).toBe(w.c.id);
  // The lead reads the news.
  const jon = await rowOf(w)(viewer);
  expect(jon.card.needsYou).toMatchObject({ reason: "check_before_repair", body: `“${w.fix.title}” is expected tomorrow at 15:00, after the check before the next guests (tomorrow 14:00). They arrive tomorrow at 16:00.` });
});

it("lowering the check's priority does not freeze its due time", async () => {
  await orm.em.fork().nativeUpdate(ReservationSchema, { id: "r2" }, { checkInAt: new Date(Date.now() + 40 * 3_600_000) });
  const w = await hotWater();
  const check = (await w.s.tickets.list({ caseId: w.c.id })).find((t) => t.playbookStep === "precheck_next_arrival")!;
  await w.s.tickets.changePriority(check.id, { to: "p3" }, jonas);
  await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
  const eta = new Date(Date.now() + 30 * 3_600_000);
  await w.s.tickets.setEta(w.fix.id, { eta: eta.toISOString() }, tom);
  await w.done();
  expect((await w.s.tickets.get(check.id)).dueAt).toBe(new Date(eta.getTime() + 30 * 60_000).toISOString());
});
