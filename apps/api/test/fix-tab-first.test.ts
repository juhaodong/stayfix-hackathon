/**
 * The Fix tab puts the decision that matters first. Through the real services: no more priority suggestions, the guest's "No, still not working" on the
 * Fix tab, and work that the facts overtook.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent, SuggestedChange } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { DispatcherAgentService } from "../src/dispatcher/dispatcher-agent.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { SuggestionsService } from "../src/domain/suggestions.service.js";
import { SuggestionSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { Migration20261127100000 } from "../src/migrations/Migration20261127100000.js";
import { HANDOVER_STEP } from "../src/domain/tickets.service.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";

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
  await createTeam(em, { manager: "m_arbio", id: "t_c", kind: "guest_comms", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await createTeam(em, { manager: "m_arbio", id: "t_m", kind: "maintenance", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await createTeam(em, { manager: "m_arbio", id: "t_l", kind: "local_ops", name: "Local Ops Berlin", city: "Berlin", people: [] });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.appliances = [{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset."] }];
  await em.flush();
});

/** No hot water, escalated, with the api's listeners and the dispatcher's withdrawals running (no model). */
async function hotWater() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const cb = new CaseViewService(orm.em, noDocuments);
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  const runner = new DispatcherAgentService(orm.em, new AgentsService(s.cases, s.tickets, s.workflow), s.cases, s.conversations, s.tickets, s.workflow, suggestions, s.relocation, new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), cb));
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
  return { s, c, conv, fix, cb, suggestions, done, status };
}

it("nothing proposes a priority change; an old pending one is never shown, reading changes nothing, and the migration withdraws it", async () => {
  const { c, fix, cb, suggestions, status, s } = await hotWater();
  expect(await suggestions.propose(c.id, { kind: "priority", ticketKey: fix.key, to: "p2" }, "Raise it.", dispatcher)).toBeNull();
  const em = orm.em.fork();
  em.create(SuggestionSchema, { id: "sug_old", case: c.id, ticket: fix.id, change: { kind: "priority", ticketKey: fix.key, to: "p2" }, reason: "The guest is outside.", status: "pending", createdBy: dispatcher, resolvedBy: null, resolvedAt: null, resultTicket: null });
  await em.flush();
  const published: DomainEvent[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void published.push(e));
  // The read never shows it: "Who takes …?" leads; and reading writes nothing.
  const d = await cb.detail(c.id, viewer);
  expect(d.fix.callouts.map((x) => x.kind)).toEqual(["unassigned"]);
  expect(d.card.needsYou?.reason).not.toBe("decision");
  expect(await status("sug_old")).toBe("pending");
  expect(published).toEqual([]);
  // The migration withdraws it once, kept for history (no event).
  const m = new Migration20261127100000(orm.em.getDriver(), orm.config);
  await m.up();
  for (const q of m.getQueries()) await orm.em.getConnection().execute(String(q));
  const row = await orm.em.fork().findOneOrFail(SuggestionSchema, "sug_old");
  expect(row).toMatchObject({ status: "stale", resolvedBy: { type: "system" } });
  expect(row.resolvedAt).toBeTruthy();
  await expect(suggestions.resolve("sug_old", { decision: "accept" }, jonas)).rejects.toThrow(/already stale/);
});

it("an old priority suggestion still pending can be accepted or dismissed without a crash", async () => {
  const { c, fix, s, suggestions } = await hotWater();
  const em = orm.em.fork();
  em.create(SuggestionSchema, { id: "sug_a", case: c.id, ticket: fix.id, change: { kind: "priority", ticketKey: fix.key, to: "p1" }, reason: "Old.", status: "pending", createdBy: dispatcher, resolvedBy: null, resolvedAt: null, resultTicket: null });
  em.create(SuggestionSchema, { id: "sug_b", case: c.id, ticket: fix.id, change: { kind: "priority", ticketKey: fix.key, to: "p3" }, reason: "Old.", status: "pending", createdBy: dispatcher, resolvedBy: null, resolvedAt: null, resultTicket: null });
  await em.flush();
  expect(await suggestions.resolve("sug_a", { decision: "accept" }, jonas)).toMatchObject({ status: "accepted" });
  expect((await s.tickets.get(fix.id)).priority).toBe("p1");
  expect(await suggestions.resolve("sug_b", { decision: "dismiss" }, jonas)).toMatchObject({ status: "dismissed" });
});

const secondTech: SuggestedChange = { kind: "create", title: "Send a second technician", description: "", team: "maintenance", priority: "p1", scope: "reservation" };
const kettle: SuggestedChange = { kind: "create", title: "Bring a kettle", description: "", team: "local_ops", priority: "p3", scope: "reservation" };

it("a person taking the job the guest waits for, with a time, withdraws that team's new work written before it was first taken; other teams' work stays", async () => {
  const { s, c, fix, cb, suggestions, done, status } = await hotWater();
  const status1 = await suggestions.propose(c.id, { kind: "status", ticketKey: fix.key, to: "acknowledged" }, "Nobody has taken the repair.", dispatcher);
  const more = await suggestions.propose(c.id, secondTech, "Nobody has taken the repair and the guest has no hot water.", dispatcher);
  const other = await suggestions.propose(c.id, kettle, "Hot water for tea meanwhile.", dispatcher);
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 30 * 60_000).toISOString() }, tom);
  await done();
  expect(await status(status1!.id)).toBe("stale");
  expect(await status(more!.id)).toBe("stale");
  expect(await status(other!.id)).toBe("pending");
  const d = await cb.detail(c.id, viewer);
  expect(d.fix.callouts.map((x) => (x.kind === "suggestion" ? x.suggestion.id : x.kind))).toEqual([other!.id]);
});

it("giving the job back withdraws no new work: nobody has the job then", async () => {
  const { s, c, fix, suggestions, done, status } = await hotWater();
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await done();
  const more = await suggestions.propose(c.id, secondTech, "Tom may not make it tonight.", dispatcher);
  await s.tickets.assign(fix.id, { assignee: null }, tom);
  await done();
  expect(await status(more!.id)).toBe("pending");
});

it("new work written after the job was first taken stays when the job's time changes (the dripping tap)", async () => {
  const { s, c, fix, suggestions, done, status } = await hotWater();
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 30 * 60_000).toISOString() }, tom);
  await done();
  const tap = await suggestions.propose(c.id, { kind: "create", title: "Fix the dripping tap", description: "", team: "maintenance", priority: "p3", scope: "unit" }, "Anna says the kitchen tap drips.", dispatcher);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 50 * 60_000).toISOString() }, tom);
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, jonas);
  await done();
  expect(await status(tap!.id)).toBe("pending");
});

it("answering the guest (Ask Anna first) assigns guest communication's guest-facing job; the move and guest communication's new work stay, and the move can still be made", async () => {
  const { s, c, conv, suggestions, done, status } = await hotWater();
  // A guest-facing job of guest communication, as wifi-down's check_internet or early-checkin's check_turnover.
  const comms = await s.tickets.create({ caseId: c.id, title: "Check the internet with Anna", description: "", team: "guest_comms", scope: { kind: "reservation", reservationId: "r1", unitId: "u1" }, priority: "p2", slaMinutes: 30, playbookStep: null, guestFacing: true }, concierge);
  await done();
  const move = await suggestions.propose(c.id, { kind: "relocate", unitCode: "U2" }, "U2 is free for the rest of the stay.", dispatcher);
  const refund = await suggestions.propose(c.id, { kind: "create", title: "Offer Anna a refund for tonight", description: "", team: "guest_comms", priority: "p2", scope: "reservation" }, "No hot water tonight.", dispatcher);
  // "Ask Anna first": Lena sends the move question to the guest; answering assigns the job to her.
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi Anna, I'm Lena. Would you like to move to U2 tonight?", audience: "everyone" }, lena);
  await done();
  expect((await s.tickets.get(comms.id)).assignee).toBe("Lena Meyer");
  await s.conversations.post(conv.id, { role: "guest", text: "Yes please, that would be great.", audience: "everyone" }, { type: "guest" });
  await done();
  expect(await status(move!.id)).toBe("pending");
  expect(await status(refund!.id)).toBe("pending");
  // Handing back to the AI releases the job: nothing withdrawn either.
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Thanks, moving you now.", audience: "everyone" }, lena);
  await done();
  expect(await status(refund!.id)).toBe("pending");
  expect(await suggestions.resolve(move!.id, { decision: "accept" }, lena)).toMatchObject({ status: "accepted" });
});

it("a hand-over the concierge reopens after Lena answered is not “<Guest> says it is not fixed”", async () => {
  const { s, c, conv, fix, cb, done } = await hotWater();
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await done();
  // The guest asks for a person: the hand-over job; Lena answers (it is done by her); the guest asks again (the concierge reopens it).
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, concierge);
  await done();
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi Anna, I'm Lena.", audience: "everyone" }, lena);
  await done();
  const handover = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === HANDOVER_STEP)!;
  if (handover.status !== "done") await s.tickets.changeStatus(handover.id, { to: "done" }, lena);
  await s.conversations.post(conv.id, { role: "guest", text: "I want to talk to a person again.", audience: "everyone" }, { type: "guest" });
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: true }, concierge);
  await done();
  expect((await s.tickets.get(handover.id)).status).toBe("todo");
  const d = await cb.detail(c.id, viewer);
  expect(d.fix.callouts.some((x) => x.kind === "not_fixed")).toBe(false);
  expect(JSON.stringify(d.fix)).not.toMatch(/Ask Lena|Lena marked it done|reopened by the guest/);
});

it("done, then the guest says it still does not work: “<Guest> says it is not fixed”, one line of history, and the question goes to the room", async () => {
  const { s, c, conv, fix, cb, done } = await hotWater();
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 30 * 60_000).toISOString() }, tom);
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  await done();
  // The guest answers through the concierge, which brings the job back (the rules' "still not working").
  await s.conversations.post(conv.id, { role: "guest", text: "No, still not working", audience: "everyone" }, { type: "guest" });
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, concierge);
  await done();
  expect((await s.tickets.get(fix.id)).status).toBe("todo");

  const d = await cb.detail(c.id, viewer);
  const first = d.fix.callouts[0]!;
  expect(first.kind).toBe("not_fixed");
  if (first.kind !== "not_fixed") return;
  const hhmm = /\d\d:\d\d/;
  expect(first.title).toBe("Anna says it is not fixed");
  expect(first.body).toMatch(new RegExp(`^Tom marked it done at ${hhmm.source}\\. Anna answered: “No, still not working”\\.$`));
  expect(first).toMatchObject({ worker: "Tom", mention: "Tom", ticketKey: fix.key, asked: false });
  expect(first.question).toMatch(/^@Tom Anna says “.+” still does not work after it was marked done at \d\d:\d\d\. Can you look at it again\?$/);
  // The checklist keeps one line of that round; no old arrival time is shown as if it held.
  const steps = d.fix.steps.map((x) => `${x.state} ${x.label} ${x.note ?? ""} ${x.detail ?? ""}`);
  expect(steps.join("\n")).toMatch(/Marked done \d\d:\d\d, reopened by the guest \d\d:\d\d\./);
  expect(steps.join("\n")).not.toMatch(/arrives|expected/);

  // "Ask Tom": the question as a team-only room line, as the console posts it; then it was asked.
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: first.question, audience: "team" }, jonas);
  await done();
  const room = await s.conversations.messages(conv.id, { includeInternal: true });
  expect(room.some((m) => m.internal && m.text === first.question && m.author?.name === "Jonas Becker")).toBe(true);
  expect((await cb.detail(c.id, viewer)).fix.callouts[0]).toMatchObject({ kind: "not_fixed", asked: true });

  // The team accepts it again with a time: the callout goes, the history line stays.
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 20 * 60_000).toISOString() }, tom);
  await done();
  const after = await cb.detail(c.id, viewer);
  expect(after.fix.callouts.some((x) => x.kind === "not_fixed")).toBe(false);
  expect(after.fix.steps.map((x) => x.detail ?? "").join(" ")).toMatch(/Marked done \d\d:\d\d, reopened by the guest/);
});

it("the board's row and the panel's first callout agree, for Lena and Jonas, through the hot-water story", async () => {
  const { s, c, fix, cb, suggestions, done } = await hotWater();
  const people: [string, { staffId: string; name: string }, { team?: "guest_comms" }][] = [
    ["Lena", { staffId: "lena", name: "Lena Meyer" }, { team: "guest_comms" }],
    ["Jonas", { staffId: "jonas", name: "Jonas Becker" }, {}],
  ];
  const keyOf = (x: { kind: string; suggestion?: { id: string }; ticketId?: string }) => (x.kind === "suggestion" ? x.suggestion!.id : x.ticketId ? `${x.kind}:${x.ticketId}` : x.kind);
  let compared = 0;
  const check = async (moment: string) => {
    for (const [who, v, q] of people) {
      const board = await cb.board({ scope: "all", ...q }, v);
      const card = [...board.needsYou, ...board.onTrack].find((x) => x.caseId === c.id);
      const d = await cb.detail(c.id, v, q);
      const first = d.fix.callouts[0];
      const reason = card?.needsYou?.reason;
      const expected: Record<string, string> = { unassigned: "unassigned", not_fixed: "not_fixed", decision: "suggestion", blocked: "owner_approval" };
      if (reason && expected[reason]) {
        expect(first?.kind, `${moment} as ${who}: the row says ${reason}`).toBe(expected[reason]);
        compared++;
      }
      if (first && d.fix.lead) expect(d.fix.lead === keyOf(first) || (first.kind === "owner_approval" && first.quiet), `${moment} as ${who}`).toBe(true);
    }
  };
  await check("nobody has the repair");
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.owners.estimate(fix.id, { amountEur: 980, note: "A new heat exchanger" }, tom);
  await done();
  await suggestions.propose(c.id, { kind: "relocate", unitCode: "U2" }, "The repair waits for the owner. U2 is free for the rest of the stay.", dispatcher);
  await check("the owner asked a minute ago, a move suggested");
  await s.owners.decide(fix.id, "o1", { approved: false, note: "Is this not under warranty?" }, { type: "owner", ownerId: "o1", name: "Helga Test" });
  await done();
  await suggestions.propose(c.id, { kind: "relocate", unitCode: "U2" }, "The owner declined. U2 is free for the rest of the stay.", dispatcher);
  await check("the owner declined, a move suggested");
  expect(compared).toBeGreaterThanOrEqual(4);
});
