import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DomainEvent } from "@stayfix/contracts";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { DocumentsService } from "../src/documents/documents.service.js";
import { DOMAIN_EVENT, makeEvent } from "../src/domain/event-bus.js";
import { EventSchema, TeamSchema } from "../src/entities/index.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { releasedByMove } from "../src/read/facts/moves.js";
import { TeamsService } from "../src/read/teams.service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, recordingBus, resetDb, services } from "./db.js";
import { shortWhen } from "./day-word.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const lena = { type: "staff", staffId: "lena", name: "Lena Meyer" } as const;
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const viewer = { staffId: "lena", name: "Lena Meyer", team: "guest_communication" as const };
const jonas = { staffId: "jonas", name: "Jonas Becker" };
const guest: Actor = { type: "guest" };
const MIN = 60_000;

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_l", kind: "property_management", name: "Local team Berlin", city: "Berlin" });
  await em.flush();
});

async function hotWater() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower.", audience: "everyone" }, guest);
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  await settle();
  const fix = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "fix_boiler")!;
  return { s, settle, conv, c, fix, cb: new CaseViewService(orm.em, noDocuments) };
}

/** Lena joins the room and answers: the AI steps back. */
async function colleagueAnswers(s: ReturnType<typeof services>, convId: string) {
  await s.conversations.setMode(convId, { mode: "assisted", assigneeId: "lena" }, lena);
  await s.conversations.post(convId, { role: "staff", text: "Hi, I'm Lena. I'm on it.", audience: "everyone" }, lena);
}

const pause = (ms = 20) => new Promise((r) => setTimeout(r, ms));

describe("a guest a person has to answer always reaches the board", () => {
  it("after a move: the guest writes again, the moved case needs you", async () => {
    const { s, settle, conv, c, cb } = await hotWater();
    await colleagueAnswers(s, conv.id);
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await settle();
    let board = await cb.board({ scope: "all" }, viewer);
    expect(board.needsYou.find((x) => x.caseId === c.id)?.needsYou?.reason).not.toBe("guest_waiting");
    await pause();
    await s.conversations.post(conv.id, { role: "guest", text: "Thanks! Can you also send me a confirmation of stay?", audience: "everyone" }, guest);
    // The room went back to Fixie with the move; nobody answers (Fixie neither): it needs a person.
    const later = new Date(Date.now() + 4 * MIN);
    board = await cb.board({ scope: "all" }, viewer, later);
    expect(board.needsYou[0]).toMatchObject({ caseId: c.id, needsYou: { reason: "guest_waiting", headline: "Anna Test is waiting for an answer" }, word: "Waiting for you" });
    expect(board.needsYou[0]!.needsYou!.body).toContain("confirmation of stay");
    // Not in the quiet list, and never "Nobody has answered" there.
    expect(board.chatting).toEqual([]);
    // Lena's own board ("Mine") too, and the case's header says the same word.
    expect((await cb.board({ scope: "mine" }, viewer, later)).needsYou[0]?.caseId).toBe(c.id);
    expect((await cb.detail(c.id, viewer, {}, later)).status).toBe("Waiting for you");
    // "My team" for guest communication too, although the case has only repair tickets.
    expect((await cb.board({ scope: "team", team: "guest_communication" }, viewer, later)).needsYou.map((x) => x.caseId)).toContain(c.id);
    // Answered: it leaves "needs you".
    await s.conversations.post(conv.id, { role: "staff", text: "Here it is.", audience: "everyone" }, lena);
    expect((await cb.board({ scope: "all" }, viewer, later)).needsYou.some((x) => x.needsYou?.reason === "guest_waiting")).toBe(false);
  });

  it("after the case was closed: a new message needs you; one the person who closed it read does not", async () => {
    const { s, settle, conv, c, fix, cb } = await hotWater();
    await colleagueAnswers(s, conv.id);
    await s.conversations.post(conv.id, { role: "guest", text: "It works now, thank you!", audience: "everyone" }, guest);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.cases.setStatus(c.id, "closed", lena);
    await settle();
    expect((await cb.board({ scope: "all" }, viewer)).needsYou.find((x) => x.caseId === c.id)).toBeUndefined();
    await pause();
    await s.conversations.post(conv.id, { role: "guest", text: "One more thing: where do I leave the keys?", audience: "everyone" }, guest);
    const board = await cb.board({ scope: "all" }, viewer, new Date(Date.now() + 4 * MIN));
    expect(board.needsYou[0]).toMatchObject({ caseId: c.id, needsYou: { reason: "guest_waiting" } });
    expect(board.chatting).toEqual([]);
  });

  it("without a case: a colleague is in the room, the guest writes, a card opens the chat", async () => {
    const s = services(orm);
    const cb = new CaseViewService(orm.em, noDocuments);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "Can we park in the yard?", audience: "everyone" }, guest);
    await colleagueAnswers(s, conv.id);
    await pause();
    await s.conversations.post(conv.id, { role: "guest", text: "And can we check out at 14:00?", audience: "everyone" }, guest);
    const board = await cb.board({ scope: "all" }, viewer);
    expect(board.needsYou).toHaveLength(1);
    expect(board.needsYou[0]).toMatchObject({ caseId: conv.id, conversationId: conv.id, place: "Unit u1", guestName: "Anna Test", needsYou: { reason: "guest_waiting" } });
    expect(board.needsYou[0]!.line).toMatch(/^Anna wrote at \d{1,2}:\d\d, just now\. Nobody has answered\.$/);
    expect(board.chatting).toEqual([]);
    // Within seconds: no grace while a person is in the room.
    expect((await cb.board({ scope: "mine" }, viewer)).needsYou[0]?.conversationId).toBe(conv.id);
  });

  it("leaves the guests Fixie answers alone in the quiet list, as before", async () => {
    const s = services(orm);
    const cb = new CaseViewService(orm.em, noDocuments);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "Where can we park?", audience: "everyone" }, guest);
    let board = await cb.board({ scope: "all" }, viewer);
    expect(board.needsYou).toEqual([]);
    expect(board.chatting[0]!.line).toMatch(/Fixie is answering\.$/);
    await s.conversations.post(conv.id, { role: "agent", text: "There's a garage next door.", audience: "everyone" }, concierge);
    board = await cb.board({ scope: "all" }, viewer, new Date(Date.now() + 10 * MIN));
    expect(board.needsYou).toEqual([]);
    expect(board.chatting).toMatchObject([{ conversationId: conv.id, topic: "Where to park" }]);
    expect(board.chatting[0]!.line).toMatch(/Fixie answered\.$/);
  });
});

describe("who waits does not depend on a time window", () => {
  it("keeps a guest without a case on the board a day and more later", async () => {
    const s = services(orm);
    const cb = new CaseViewService(orm.em, noDocuments);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await colleagueAnswers(s, conv.id);
    await pause();
    await s.conversations.post(conv.id, { role: "guest", text: "Can we check out at 14:00 on Sunday?", audience: "everyone" }, guest);
    const saturday = new Date(Date.now() + 30 * 60 * MIN);
    const board = await cb.board({ scope: "all" }, viewer, saturday);
    expect(board.needsYou).toMatchObject([{ conversationId: conv.id, needsYou: { reason: "guest_waiting" } }]);
    expect(board.chatting).toEqual([]);
    // The Teams page counts the same guest for guest communication.
    const teams = await new TeamsService(orm.em, cb).list({}, saturday);
    expect(teams.find((t) => t.id === "t_c")!.work.guestsWaiting).toBe(1);
  });

  it("brings back a case closed days ago when its guest wrote after the closing", async () => {
    const { s, settle, conv, c, fix, cb } = await hotWater();
    await colleagueAnswers(s, conv.id);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.cases.setStatus(c.id, "closed", lena);
    await settle();
    // Someone takes the room again (the hand-back gave it to Fixie), the guest writes, nobody answers.
    await s.conversations.setMode(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
    await pause();
    await s.conversations.post(conv.id, { role: "guest", text: "I think I left my charger there.", audience: "everyone" }, guest);
    const days = new Date(Date.now() + 4 * 24 * 60 * MIN);
    const board = await cb.board({ scope: "all" }, viewer, days);
    expect(board.needsYou.find((x) => x.caseId === c.id)?.needsYou?.reason).toBe("guest_waiting");
    const teams = await new TeamsService(orm.em, cb).list({}, days);
    expect(teams.find((t) => t.id === "t_c")!.work.guestsWaiting).toBe(1);
  });
});

describe("hand the room back to Fixie when the case is over", () => {
  async function withConcierge() {
    const s = services(orm);
    const documents = new DocumentsService(orm.em, s.emitter, s.conversations, s.cases);
    const running: Promise<void>[] = [];
    s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void running.push(documents.handle(e)));
    const settleAll = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
    const settle = async () => {
      await settleAll();
      await pause(50);
      while (running.length) await Promise.all(running.splice(0));
      await settleAll();
    };
    const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, documents), s.conversations);
    const say = async (convId: string, text: string) => {
      const reader = chat.turn(convId, text).getReader();
      while (!(await reader.read()).done);
      await settle();
    };
    return { s, settle, say, cb: new CaseViewService(orm.em, documents) };
  }

  it("after a move: Fixie answers again; a thank-you needs nobody; a paper request waits for an OK", async () => {
    const { s, settle, say, cb } = await withConcierge();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower.", audience: "everyone" }, guest);
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
    await colleagueAnswers(s, conv.id);
    await settle();
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await settle();
    const room = await s.conversations.get(conv.id);
    expect(room.mode).toBe("agent");
    // The colleague is still in the room and can write again.
    expect(room.members.map((m) => m.id)).toContain("lena");
    // The guest app keeps the moved strip (its stage and line) after the room went back to Fixie.
    expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ stage: "moved", guestStatus: expect.stringMatching(/^Your new apartment is /) });

    await say(conv.id, "Thanks!");
    expect((await s.workflow.guestCaseView(c.id)).stage).toBe("moved");
    const later = new Date(Date.now() + 10 * MIN);
    expect((await cb.board({ scope: "all" }, viewer, later)).needsYou.some((x) => x.needsYou?.reason === "guest_waiting")).toBe(false);

    await say(conv.id, "Could I get a confirmation of my stay for my employer?");
    const board = await cb.board({ scope: "all" }, viewer, later);
    const card = board.needsYou.find((x) => x.needsYou?.reason === "document");
    expect(card?.needsYou?.body).toMatch(/^The stay confirmation for Anna waits for your OK\.$/);
    expect(board.needsYou.some((x) => x.needsYou?.reason === "guest_waiting")).toBe(false);
  });

  it("does not hand back a room whose case is still open", async () => {
    const { s, settle, conv, fix } = await hotWater();
    await colleagueAnswers(s, conv.id);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await settle();
    expect((await s.conversations.get(conv.id)).mode).toBe("assisted");
  });
});

describe("order, untaken work, one word", () => {
  it("puts the case where a guest in house waits for open work before a team case without a guest", async () => {
    const { s, c, cb } = await hotWater();
    // A team case blocked on the owner (the lift), older than the guest's case.
    const lift = await s.cases.openTeam({ playbookId: "other", summary: "Lift out of order", unitId: "u2", wholeBuilding: false }, lena);
    const job = await s.tickets.create(
      { caseId: lift.id, title: "Repair the lift", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.tickets.changeStatus(job.id, { to: "blocked", reason: "Waits for the owner" }, lena);
    const board = await cb.board({ scope: "all" }, jonas);
    const ids = board.needsYou.map((x) => x.caseId);
    expect(ids.indexOf(c.id)).toBeLessThan(ids.indexOf(lift.id));
    expect(board.needsYou.find((x) => x.caseId === lift.id)?.needsYou?.reason).toBe("blocked");
  });

  it("counts the jobs nobody has taken below 'Nothing needs you', and a team's own", async () => {
    const { s, c, fix, cb } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    const check = await s.tickets.create(
      { caseId: c.id, title: "Check hot water before next arrival", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false },
      lena,
    );
    // Lena does not assign work: nothing needs her, but a job has nobody.
    const board = await cb.board({ scope: "all" }, viewer);
    expect(board.needsYou).toEqual([]);
    expect(board.untaken).toBe(1);
    const team = await cb.board({ scope: "all", teamId: "t_m" }, viewer);
    expect(team).toMatchObject({ team: { id: "t_m", name: "Maintenance Berlin" }, untaken: 1 });
    expect((await cb.board({ scope: "all", teamId: "t_l" }, viewer)).untaken).toBe(0);
    await s.tickets.assign(check.id, { assignee: "Mia Fischer" }, lena);
    expect((await cb.board({ scope: "all" }, viewer)).untaken).toBe(0);
  });

  it("gives the card the header's word", async () => {
    const { s, c, fix, cb } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part arrives tomorrow at 10:00" }, tom);
    const d = await cb.detail(c.id, viewer);
    expect(d.status).toBe("Blocked");
    expect(d.card.word).toBe("Blocked");
    // The hold waits for Tom: under "Waiting for someone else", with the same word.
    const b = await cb.board({ scope: "all" }, viewer);
    expect(b.waitingForOthers?.find((x) => x.caseId === c.id)).toMatchObject({ word: "Blocked", waitingFor: { name: "Tom" } });
  });
});

describe("work done in the chat is not a visit", () => {
  it("says 'done by', once in the step, and on the board", async () => {
    const s = services(orm);
    const cb = new CaseViewService(orm.em, noDocuments);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "The Wi-Fi is down.", audience: "everyone" }, guest);
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, concierge);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
    const chat = (await s.tickets.list({ caseId: c.id })).find((t) => t.team === "guest_communication")!;
    await orm.em.fork().nativeUpdate("Ticket", { id: chat.id }, { guestFacing: true });
    await s.tickets.assign(chat.id, { assignee: "Lena Meyer" }, lena);
    const eta = new Date(Date.now() + 40 * MIN);
    await s.tickets.setEta(chat.id, { eta: eta.toISOString() }, lena);
    const mine = await cb.detail(c.id, viewer);
    const step = mine.fix.steps.find((x) => x.stage === "in_progress")!;
    expect(step.note).toBe(`done by ${shortWhen(eta)}`);
    expect(step.detail).toBe("Guest Communication. You have it.");
    expect(JSON.stringify(mine)).not.toMatch(/arrives/);
    const theirs = await cb.detail(c.id, jonas);
    expect(theirs.card.line).toMatch(new RegExp(`^Lena expects to be done by ${shortWhen(eta)}\\.`));
  });
});

describe("the Fix tab after the guest was moved", () => {
  it("follows the repair the move released, tells the move where it happened, then the repair done", async () => {
    const { s, settle, conv, c, fix, cb } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    // The owner approved a cost, then the part turned out to come tomorrow.
    await s.owners.estimate(fix.id, { amountEur: 980, note: "New heat exchanger" }, tom);
    await s.owners.decide(fix.id, "o1", { approved: true }, { type: "owner", ownerId: "o1", name: "Helga Test" });
    await pause();
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part arrives tomorrow at 10:00" }, tom);
    const check = await s.tickets.create(
      { caseId: c.id, title: "Check hot water before next arrival", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false },
      lena,
    );
    await colleagueAnswers(s, conv.id);
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await settle();

    let d = await cb.detail(c.id, jonas);
    expect(d.status).toBe("Blocked");
    expect(d.fix.steps.map((x) => [x.label, x.state])).toEqual([
      ["Reported", "done"],
      ["Assigned", "done"],
      ["Moved to U2", "done"],
      ["Blocked", "stuck"],
      ["Fixed", "todo"],
    ]);
    expect(d.fix.steps[2]).toMatchObject({ kind: "move", detail: "Lena moved Anna." });
    expect(d.fix.steps[3]).toMatchObject({ ticketId: fix.id, detail: "Part arrives tomorrow at 10:00." });
    expect(d.fix.steps[3]!.note).toMatch(/^since /);
    // The granted approval is not news any more, and there is no "move the guest".
    expect(d.fix.callouts.some((x) => x.kind === "owner_approval")).toBe(false);
    expect(JSON.stringify(d.fix.callouts)).not.toMatch(/relocate/);
    expect(d.fix.next.map((n) => n.ticketId)).toEqual([check.id]);

    // The repair is done: Fixed is ticked with who and when; the check stays a next job, untaken.
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    d = await cb.detail(c.id, jonas);
    expect(d.status).toBe("Waiting for you");
    expect(d.fix.steps.map((x) => [x.label, x.state])).toEqual([
      ["Reported", "done"],
      ["Assigned", "done"],
      ["Moved to U2", "done"],
      ["In progress", "done"],
      ["Fixed", "done"],
    ]);
    expect(d.fix.steps[4]!.ticketId).toBe(fix.id);
    expect(d.fix.steps[4]!.detail).toMatch(/^Tom Weber fixed it at \d{1,2}:\d\d\.$/);
    expect(d.fix.next).toMatchObject([{ ticketId: check.id, line: "Maintenance Berlin. Nobody has taken it yet." }]);
    expect(d.fix.callouts).toMatchObject([{ kind: "unassigned", ticketId: check.id }]);
    // Lena does not assign work: the header says nobody has taken it, not "Waiting for you".
    expect((await cb.detail(c.id, viewer)).status).toBe("Nobody has taken it");
  });
});

describe("a moved case without a live repair tells what happened", () => {
  it("the repair was cancelled: the steps reached and the move, nothing now or to do", async () => {
    const { s, settle, conv, c, fix, cb } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await colleagueAnswers(s, conv.id);
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await s.tickets.changeStatus(fix.id, { to: "cancelled" }, lena);
    await settle();
    const d = await cb.detail(c.id, jonas);
    expect(d.fix.steps.map((x) => [x.label, x.state])).toEqual([
      ["Reported", "done"],
      ["Assigned", "done"],
      ["Moved to U2", "done"],
    ]);
    expect(d.guestNowIn).toBe("U2");
  });

  it("the move released nothing: Reported and the move", async () => {
    const s = services(orm);
    const cb = new CaseViewService(orm.em, noDocuments);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "The apartment is too noisy.", audience: "everyone" }, guest);
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "other", summary: "Too noisy" }, concierge);
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    const d = await cb.detail(c.id, jonas);
    expect(d.fix.steps.map((x) => [x.label, x.state])).toEqual([
      ["Reported", "done"],
      ["Moved to U2", "done"],
    ]);
  });

  it("picks the oldest of several jobs released in one command by its age", () => {
    const at = new Date("2026-11-26T18:00:00Z");
    const ev = (type: string, ticketId: string | null) => ({ at, ticketId, payload: { type, text: "Guest moved to U2" } as unknown as DomainEvent });
    const events = [ev("reservation.relocated", null), ev("ticket.comment", "young"), ev("ticket.comment", "old")];
    const tickets = [
      { id: "young", createdAt: new Date("2026-11-26T17:00:00Z") },
      { id: "old", createdAt: new Date("2026-11-26T16:00:00Z") },
    ];
    expect(releasedByMove(events, tickets)).toBe("old");
  });
});

describe("one team-only line per technician action; raising the priority leaves a trace", () => {
  it("writes a block with its reason as one line, and says who raised the priority", async () => {
    const { s, settle, conv, fix } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await settle();
    const before = (await s.conversations.messages(conv.id, { includeInternal: true })).length;
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Heat exchanger is cracked." }, tom);
    await settle();
    await s.tickets.changePriority(fix.id, { to: "p1" }, lena);
    await settle();
    // The team's lines (Fixie's updates to the guest are not the jobs' room lines).
    const lines = (await s.conversations.messages(conv.id, { includeInternal: true })).slice(before).filter((m) => m.kind !== "update").map((m) => m.text);
    expect(lines).toEqual([`Tom Weber marked “${fix.title}” blocked: Heat exchanger is cracked.`, `Lena raised “${fix.title}” to P1.`]);
  });

  it("keeps a question's mark, a later comment, and Fixie's accepted note out of the block line", async () => {
    const { s, settle, conv, fix } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await settle();
    let before = (await s.conversations.messages(conv.id, { includeInternal: true })).length;
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Can someone open the cellar?" }, tom);
    await settle();
    let lines = (await s.conversations.messages(conv.id, { includeInternal: true })).slice(before).filter((m) => m.kind !== "update").map((m) => m.text);
    expect(lines).toEqual([`Tom Weber marked “${fix.title}” blocked: Can someone open the cellar?`]);

    // Blocked without a reason, then a comment of his own a moment later: both are said.
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await settle();
    before = (await s.conversations.messages(conv.id, { includeInternal: true })).length;
    await s.tickets.changeStatus(fix.id, { to: "blocked" }, tom);
    await pause(600);
    await s.tickets.comment(fix.id, { text: "Back after lunch", internal: true }, tom);
    await settle();
    lines = (await s.conversations.messages(conv.id, { includeInternal: true })).slice(before).filter((m) => m.kind !== "update").map((m) => m.text);
    expect(lines).toEqual([`Tom Weber marked “${fix.title}” blocked.`, `On “${fix.title}”: Back after lunch`]);
  });

  it("says the sweeper's raise as late", async () => {
    const { s, settle, conv, fix } = await hotWater();
    await orm.em.fork().nativeUpdate("Ticket", { id: fix.id }, { dueAt: new Date(Date.now() - MIN), priority: "p3" });
    await s.tickets.markSlaBreached(fix.id, { type: "system" });
    await settle();
    const lines = (await s.conversations.messages(conv.id, { includeInternal: true })).filter((m) => m.kind !== "update").map((m) => m.text);
    expect(lines).toContain(`“${fix.title}” is late and was raised to P2.`);
  });
});

describe("a unit of work that lost a deadlock runs again", () => {
  const deadlock = () => Object.assign(new Error("deadlock detected"), { name: "DeadlockException", code: "40P01" });

  it("runs it again on a fresh transaction and publishes its events once", async () => {
    const { bus, published } = recordingBus(orm);
    let calls = 0;
    const out = await bus.run(async ({ em, emit }) => {
      calls++;
      await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: `t_x${calls}`, kind: "cleaning", name: `Try ${calls}`, city: "Berlin" });
      await em.flush();
      emit(makeEvent("playbook.proposal_changed", { type: "system" }, { proposalId: "prop_x", status: "pending" }));
      if (calls === 1) throw deadlock();
      return calls;
    });
    expect(out).toBe(2);
    expect(published.filter((e) => e.type === "playbook.proposal_changed")).toHaveLength(1);
    // The first try was rolled back: only the second one's write and event are stored.
    const em = orm.em.fork();
    expect((await em.find(TeamSchema, { id: { $in: ["t_x1", "t_x2"] } })).map((t) => t.id)).toEqual(["t_x2"]);
    expect(await em.count(EventSchema, { type: "playbook.proposal_changed" })).toBe(1);
  });

  it("a deadlock inside a joined call reruns the caller's whole unit of work, not the inner call alone", async () => {
    const { bus, published } = recordingBus(orm);
    let outer = 0;
    let inner = 0;
    await bus.run(async (uow) => {
      outer++;
      await createTeam(uow.em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: `t_outer${outer}`, kind: "cleaning", name: `Outer ${outer}`, city: "Berlin" });
      await uow.em.flush();
      await bus.within(uow, async ({ em, emit }) => {
        inner++;
        await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: `t_inner${inner}`, kind: "cleaning", name: `Inner ${inner}`, city: "Berlin" });
        await em.flush();
        emit(makeEvent("playbook.proposal_changed", { type: "system" }, { proposalId: "prop_y", status: "pending" }));
        if (inner === 1) throw deadlock();
      });
    });
    // The inner call did not retry on its own: the outer unit ran twice, the inner one once per run.
    expect([outer, inner]).toEqual([2, 2]);
    const em = orm.em.fork();
    const ids = (await em.find(TeamSchema, { id: { $like: "t_%er%" } })).map((t) => t.id).sort();
    expect(ids).toEqual(["t_inner2", "t_outer2"]);
    expect(published.filter((e) => e.type === "playbook.proposal_changed")).toHaveLength(1);
  });

  it("gives up after two more tries, and never retries a caller's transaction", async () => {
    const { bus, published } = recordingBus(orm);
    let calls = 0;
    await expect(bus.run(async () => (calls++, Promise.reject(deadlock())))).rejects.toThrow(/deadlock/);
    expect(calls).toBe(3);
    let inner = 0;
    await expect(bus.run((uow) => bus.within(uow, async () => (inner++, Promise.reject(new Error("not a deadlock")))))).rejects.toThrow(/not a deadlock/);
    expect(inner).toBe(1);
    expect(published).toEqual([]);
  });
});
