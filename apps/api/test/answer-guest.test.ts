/** Answering the guest is taking the work, and the case reads as the colleague's. */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { HANDOVER_STEP } from "../src/domain/case-workflow.service.js";
import { TeamSchema } from "../src/entities/index.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const lena = { type: "staff", staffId: "lena", name: "Lena Meyer" } as const;
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };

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
  await em.flush();
});

async function waitingGuest() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The Wi-Fi is down. Can I talk to a person?", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, concierge);
  await settle();
  return { s, settle, conv, c };
}

it("gives the colleague who answers the guest the untaken guest-communication work, in one unit of work", async () => {
  const { s, settle, conv, c } = await waitingGuest();
  // Work of other teams, and guest-comms work somebody already has, stay as they are.
  const repair = await s.tickets.create({ caseId: c.id, title: "Replace the router", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  const taken = await s.tickets.create({ caseId: c.id, title: "Call the provider", description: "", team: "guest_communication", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  await s.tickets.assign(taken.id, { assignee: "Mia Fischer" }, concierge);
  const cb = new CaseViewService(orm.em, noDocuments);
  expect((await cb.board({ scope: "all" }, { staffId: "lena", name: "Lena Meyer" })).needsYou[0]).toMatchObject({ caseId: c.id, needsYou: { reason: "guest_waiting" } });

  const before = s.published.length;
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi, I'm Lena. Checking the line now.", audience: "everyone" }, lena);
  await settle();

  const tickets = await s.tickets.list({ caseId: c.id });
  const by = (step: string | null, title?: string) => tickets.find((t) => (title ? t.title === title : t.playbookStep === step))!;
  expect(by("check_internet")).toMatchObject({ team: "guest_communication", assignee: "Lena Meyer", status: "todo" });
  expect(by(HANDOVER_STEP).status).toBe("done");
  expect(by(null, "Replace the router").assignee).toBeNull();
  expect(by(null, "Call the provider").assignee).toBe("Mia Fischer");
  expect((await s.tickets.get(repair.id)).assignee).toBeNull();
  // The takeover answers the "asked for a person" ticket; it is not handed to Lena first.
  expect(by(HANDOVER_STEP).assignee).toBeNull();
  // The mode change and the assignment were one command: published together, as Lena.
  const theirs = s.published.slice(before);
  const mode = theirs.findIndex((e) => e.type === "conversation.mode_changed");
  const assigned = theirs.findIndex((e) => e.type === "ticket.assigned" && e.ticketId === by("check_internet").id);
  expect(mode).toBeGreaterThanOrEqual(0);
  expect(assigned).toBe(mode + 1);
  expect(theirs[assigned]!.actor).toEqual(lena);

  // The case reads as hers and on track.
  const board = await cb.board({ scope: "all" }, { staffId: "lena", name: "Lena Meyer" });
  expect(board.needsYou.map((x) => x.caseId)).not.toContain(c.id);
  const detail = await cb.detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  expect(detail).toMatchObject({ status: "Assigned", statusTone: "plain", assignee: { id: "lena", name: "Lena Meyer" }, card: { stage: "assigned", answering: "person" } });
  // Her own open work: the step says so (and when it is due), with its actions; no "nothing needed".
  expect(detail.fix.steps[1]).toMatchObject({ state: "now", detail: expect.stringMatching(/^Guest Communication\. You have it\. Due /), actions: ["set_eta", "mark_fixed"] });
  expect(detail.fix.callouts).toEqual([]);
  expect(detail.card.line).toMatch(/^You have it\. Due /);
});

it("takes nothing when the AI takes the chat back, or when someone else is made the one answering", async () => {
  const { s, settle, conv, c } = await waitingGuest();
  const check = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "check_internet")!;
  await s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: "jonas" }, lena);
  expect((await s.tickets.get(check.id)).assignee).toBeNull();
  await s.workflow.answerGuest(conv.id, { mode: "agent", assigneeId: null }, lena);
  expect((await s.tickets.get(check.id)).assignee).toBeNull();
  // A technician does not answer the guest.
  await s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: null }, tom);
  expect((await s.tickets.get(check.id)).assignee).toBeNull();
  await settle();
});

it("gives guest-communication work opened while a colleague answers to that colleague from the start", async () => {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The Wi-Fi is down.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, concierge);
  // Lena answers during self-serve (no ticket yet), then escalates from the copilot.
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi, I'm Lena.", audience: "everyone" }, lena);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, lena);
  await settle();
  const check = tickets.find((t) => t.playbookStep === "check_internet")!;
  expect(check.assignee).toBe("Lena Meyer");
  const assigned = s.published.find((e) => e.type === "ticket.assigned" && e.ticketId === check.id);
  expect(assigned?.actor).toEqual(lena);
  // Work of another team opened now is not hers.
  const repair = await s.tickets.create({ caseId: c.id, title: "Replace the router", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, { type: "agent", agentId: "dispatcher" });
  expect(repair.assignee).toBeNull();
  const detail = await new CaseViewService(orm.em, noDocuments).detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  expect(detail.card).toMatchObject({ stage: "assigned", needsYou: null });
});

it("releases what the colleague took by answering and has not started when they hand back", async () => {
  const { s, settle, conv, c } = await waitingGuest();
  const ctrl = new ConversationsController(s.conversations, s.workflow);
  const started = await s.tickets.create({ caseId: c.id, title: "Send a hotspot code", description: "", team: "guest_communication", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  const given = await s.tickets.create({ caseId: c.id, title: "Call the provider", description: "", team: "guest_communication", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  await ctrl.post(conv.id, { text: "Hi, I'm Lena.", audience: "everyone" }, lena);
  await settle();
  const check = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "check_internet")!;
  await s.tickets.changeStatus(started.id, { to: "in_progress" }, lena);
  // A lead gives Lena the call: that one was not taken by answering.
  await s.tickets.assign(given.id, { assignee: "Mia Fischer" }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
  await s.tickets.assign(given.id, { assignee: "Lena Meyer" }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
  expect((await s.tickets.get(check.id)).assignee).toBe("Lena Meyer");

  await ctrl.leave(conv.id, "lena", lena);
  await settle();
  expect(await s.conversations.get(conv.id)).toMatchObject({ mode: "agent", assigneeId: null });
  expect((await s.tickets.get(check.id)).assignee).toBeNull(); // not started: back to the team
  expect((await s.tickets.get(started.id)).assignee).toBe("Lena Meyer"); // started: hers
  expect((await s.tickets.get(given.id)).assignee).toBe("Lena Meyer"); // given by a lead: hers
  const cb = new CaseViewService(orm.em, noDocuments);
  expect((await cb.board({ scope: "all" }, { staffId: "jonas", name: "Jonas Becker" })).needsYou.find((x) => x.caseId === c.id)?.needsYou?.reason).toBe("unassigned");
});

it("leaves the room quiet when the colleague answering takes the work", async () => {
  const { s, settle, conv } = await waitingGuest();
  const before = (await s.conversations.messages(conv.id, { includeInternal: true })).length;
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi, I'm Lena.", audience: "everyone" }, lena);
  await settle();
  const added = (await s.conversations.messages(conv.id, { includeInternal: true })).slice(before);
  // Only her reply: no "took … and joined the room" (she is in it), nothing about the "asked for a person" ticket.
  expect(added.map((m) => [m.role, m.internal, m.text])).toEqual([["staff", false, "Hi, I'm Lena."]]);
});

it("does nothing when the takeover cannot finish: the mode change and the assignment are one unit of work", async () => {
  const { s, conv, c } = await waitingGuest();
  const original = s.tickets.assign.bind(s.tickets);
  s.tickets.assign = async () => {
    throw new Error("boom");
  };
  try {
    await expect(s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: "lena" }, lena)).rejects.toThrow("boom");
  } finally {
    s.tickets.assign = original;
  }
  expect(await s.conversations.get(conv.id)).toMatchObject({ mode: "agent", assigneeId: null });
  expect((await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "check_internet")!.assignee).toBeNull();
  expect(s.published.some((e) => e.type === "conversation.mode_changed")).toBe(false);
});

it("refuses PATCH mode on a team conversation, and routes it through the takeover otherwise", async () => {
  const { s, settle, conv } = await waitingGuest();
  const ctrl = new ConversationsController(s.conversations, s.workflow);
  const team = await s.cases.openTeam({ playbookId: "other", summary: "Leak", unitId: "u2", wholeBuilding: false }, lena);
  await expect(ctrl.mode(team.conversationId, { mode: "assisted", assigneeId: "lena" }, lena)).rejects.toThrow(/no guest/);
  expect((await s.conversations.get(team.conversationId)).mode).toBe("agent");
  await expect(ctrl.mode(conv.id, { mode: "human", assigneeId: "lena" }, lena)).resolves.toMatchObject({ mode: "human", assigneeId: "lena" });
  await settle();
  expect((await s.tickets.list({ caseId: (await s.cases.latestCaseOf(conv.id))!.id })).find((t) => t.playbookStep === "check_internet")!.assignee).toBe("Lena Meyer");
});

it("says 'moved' only while the move is what closed the case", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  const cb = new CaseViewService(orm.em, noDocuments);
  const viewer = { staffId: "lena", name: "Lena Meyer" };
  let d = await cb.detail(c.id, viewer);
  expect(d.card).toMatchObject({ place: "Unit u1", stage: "confirmed" });
  // The repair stays for the next guest: the case is on the board until it is done.
  // the row is about the apartment now.
  // No next guests in this fixture: the apartment and its work.
  expect(d.card.line).toBe("U1: no hot water. Nobody has taken it yet.");
  expect(d.subtitle).toBe("Anna Test · now in U2, moved from U1");
  // The repair stays open for the next guest: nobody took it, so the steps say so.
  // The move where it happened, then the repair as it stands: nobody has taken it.
  expect(d.fix.steps.map((x) => [x.label, x.state])).toEqual([
    ["Reported", "now"],
    ["Assigned", "todo"],
    ["Moved to U2", "done"],
    ["In progress", "todo"],
    ["Fixed", "todo"],
  ]);
  expect(d.fix.steps[2]).toMatchObject({ kind: "move", detail: "Lena moved Anna." });

  // Reopened, and later the guest confirms: that closing is not the move.
  await s.cases.setStatus(c.id, "in_progress", lena);
  await new Promise((r) => setTimeout(r, 2_100));
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
  d = await cb.detail(c.id, viewer);
  expect(d.card.line).not.toMatch(/Moved/);
  expect(d.fix.steps[4]).toMatchObject({ label: "Confirmed by Anna", detail: "Anna confirmed it is fixed." });
  expect(d.subtitle).toBe("Anna Test · now in U2, moved from U1");
});
