/**
 * A published playbook change is followed in full; one team line per event in the room; one
 * Fixie team note per guest turn; several guest messages read together and answered once.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { CHIP_MEANING, conversationContext, guestWordsForCase } from "@stayfix/agents";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { codePlaybook, resetLearnedPlaybooks, selfHelpSkipped, setLearnedPlaybooks } from "@stayfix/playbook";
import type { UIMessageChunk } from "ai";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService, contextNote, roundHistory } from "../src/chat/chat.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { MessageSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { CopilotService } from "../src/copilot/copilot.service.js";
import { draftChange } from "../src/learning/drafts.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { urgentDetailOf } from "../src/read/facts/guest.js";
import { JobViewService } from "../src/read/job-view.js";
import { JobRoomLinesReaction } from "../src/reactions/job-room-lines.reaction.js";
import { GuestStatusReaction } from "../src/reactions/guest-status.reaction.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const jonas: Actor = { type: "staff", staffId: "jonas", name: "Jonas Becker" };
const tech: Actor = { type: "staff", staffId: "debug", name: "Debug Tech" };
const F28 = "No hot water this morning. The boiler display shows F28.";
const RESET = "Press reset once and wait 2 minutes.";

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
  (await em.findOneOrFail(UnitSchema, "u1")).equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: [RESET], lastServicedAt: null, servicedBy: null } as never]);
  await em.flush();
});
afterEach(() => resetLearnedPlaybooks());

/** The change a person publishes from the Playbooks page ("Skip the reset when the boiler shows F28"). */
function publishF28() {
  const p = codePlaybook("no_hot_water")!;
  setLearnedPlaybooks([{ ...p, escalateWhen: [...p.escalateWhen, { kind: "guest_says", anyOf: ["F28"], line: "The boiler shows F28. Send a technician straight away.", skipsSelfHelp: true }] }]);
}

/**
 * A reply in progress, held until the test lets it go: the conversation's queue is busy while the
 * guest's messages arrive, the way a slow model reply keeps it busy (no timing luck in a full run).
 */
function busy(chat: ChatService, conversationId: string) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  void (chat as unknown as { serial: (k: string, w: () => Promise<void>) => Promise<void> }).serial(conversationId, () => gate);
  return release;
}
/** Until `n` guest messages are stored: asked of the database again until they are, however slow the machine. */
async function storedGuestMessages(s: ReturnType<typeof services>, conversationId: string, n: number) {
  while ((await s.conversations.messages(conversationId, { includeInternal: false })).filter((m) => m.role === "guest").length < n) await new Promise((r) => setTimeout(r, 10));
}

/**
 * A turn's stream, read to its end. `queued` resolves when the turn says its message is stored
 * (`data-guest-stored`): by then the message waits for a round and the turn's round is in the
 * conversation's queue. Tests that hold the queue wait on that event, never on a time.
 */
function collect(stream: ReadableStream<UIMessageChunk>) {
  let queued!: () => void;
  const inQueue = new Promise<void>((r) => (queued = r));
  const read = (async () => {
    const chunks: UIMessageChunk[] = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      if (value.type === "data-guest-stored") queued();
    }
    queued();
    return { chunks, text: chunks.flatMap((c) => (c.type === "text-delta" ? [c.delta] : [])).join("") };
  })();
  return Object.assign(read, { queued: inQueue });
}

type Tool = { execute: (input: unknown, ctx?: unknown) => Promise<unknown> };

/** The concierge's tools bound to one conversation, called the way the model calls them. */
async function toolsOf(agents: AgentsService, scope: { conversationId: string; reservationId: string }) {
  const tools = (await agents.mastra.getAgent("concierge").listTools()) as Record<string, Tool>;
  const ctx = { requestContext: conversationContext(scope) };
  return { call: (name: string, input: object = {}) => tools[name]!.execute(input, ctx) };
}

/** The guest said `text` at u1 and the concierge opened the hot-water case. */
async function conciergeOn(text: string) {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
  const tools = await toolsOf(new AgentsService(s.cases, s.tickets, s.workflow), { conversationId: conv.id, reservationId: "r1" });
  await tools.call("open_case", { playbookId: "no_hot_water", summary: "No hot water" });
  return { s, conv, ...tools };
}

// ---------------------------------------------------------------------------------------------
// 1. A published change is followed in full

it("before publishing the guest gets the steps; after, the same sentence hands over at once", async () => {
  const before = await conciergeOn(F28);
  const tried = (await before.call("report_progress", { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false })) as Record<string, any>;
  expect(tried.escalated).toBe(false);
  expect((await before.s.cases.openCaseOf(before.conv.id))?.status).toBe("self_serve");

  await resetDb(orm);
  const em = orm.em.fork();
  (await em.findOneOrFail(UnitSchema, "u1")).equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: [RESET], lastServicedAt: null, servicedBy: null } as never]);
  await em.flush();
  publishF28();
  const after = await conciergeOn(F28);
  const handed = (await after.call("report_progress", { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false })) as Record<string, any>;
  expect(handed.escalated).toBe(true);
  expect(String(handed.guestMessage).toLowerCase()).not.toContain("reset");
  expect((await after.s.cases.openCaseOf(after.conv.id))?.status).toBe("escalated");
});

it("the model: the context note, get_stay and read_playbook carry no steps after publishing, and say why in one line", async () => {
  publishF28();
  const s = services(orm);
  const { model, prompts } = scriptedModel([{ tools: [{ name: "get_stay", input: {} }, { name: "read_playbook", input: { playbookId: "no_hot_water" } }] }, { text: "I've asked a technician to fix the boiler." }]);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await collect(chat.turn(conv.id, F28));
  const seen = JSON.stringify(prompts);
  expect(seen).not.toContain(RESET);
  expect(seen).toContain("No reset for F28: it did not help in earlier cases.");
  // The playbook's own fallback steps are not given either.
  for (const step of codePlaybook("no_hot_water")!.selfServe!.fallbackSteps) expect(seen).not.toContain(step);
});

it("without the published change, the same sentence keeps its steps (code playbooks' own urgent words are not a skip)", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: F28, audience: "everyone" }, { type: "guest" });
  const stay = await s.workflow.guestContext({ conversationId: conv.id, reservationId: "r1" });
  const note = JSON.stringify(contextNote(stay, await s.conversations.messages(conv.id, { includeInternal: false })));
  expect(note).toContain(RESET);
  expect(note).not.toContain("No reset for F28");
});

// ---------------------------------------------------------------------------------------------
// 2. The team's line when a colleague set the time in the console (U2-8)

it("a colleague who changes the time in the console is not the one coming: 'The time for … is now 12:10 (Jonas changed it).'", async () => {
  const s = services(orm);
  const rooms = new JobRoomLinesReaction(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
  const running: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void running.push(rooms.handle(e)));
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  const fix = tickets.find((t) => t.guestFacing)!;
  await s.tickets.assign(fix.id, { assignee: "Debug Tech" }, tech);
  const eta = new Date();
  eta.setUTCHours(11, 10, 0, 0);
  await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, jonas);
  await Promise.all(running);
  const lines = (await s.conversations.messages(conv.id, { includeInternal: true })).filter((m) => m.internal && m.author?.id === "fixie").map((m) => m.text);
  expect(lines).toContain(`The time for “${fix.title}” is now 12:10 (Jonas changed it).`);
  expect(lines.join("\n")).not.toContain("Jonas Becker expects to be there");
});

// ---------------------------------------------------------------------------------------------
// 3. One Fixie team note per guest turn

it("one team note per guest turn; the hand-over line stands on its own with its reason, and the urgency stays on the board", async () => {
  const s = services(orm);
  const em = orm.em.fork();
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await em.flush();
  const { model } = scriptedModel([
    { tools: [{ name: "open_case", input: { playbookId: "locked_out", summary: "Locked out at the door" } }] },
    { tools: [{ name: "report_progress", input: { selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "At the apartment door, the keypad stays dark; outside 40 min with bags, phone at 9%." } }] },
    { tools: [{ name: "call_colleague", input: { kind: "money", reason: "Anna asks for a refund for tonight after being locked out." } }] },
    { text: "I've asked a colleague, who will answer you here." },
  ]);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await collect(chat.turn(conv.id, "I'm locked out, the keypad is dark, I have bags and my phone is at 9%. I want a refund for tonight."));
  const notes = (await s.conversations.messages(conv.id, { includeInternal: true })).filter((m) => m.internal && m.role === "agent" && m.author?.id === "fixie").map((m) => m.text);
  expect(notes).toHaveLength(2);
  // The hand-over line, at once, with its reason intact.
  expect(notes).toContain("Fixie added Lena Meyer: Anna asks for a refund for tonight after being locked out.");
  // The turn's one note: the summary, the urgency in it.
  const summary = notes.find((n) => !n.startsWith("Fixie added"))!;
  expect(summary).toContain("phone at 9%");
  // The board's urgent detail reads Fixie's notes (never the hand-over line): the urgency is there.
  expect(urgentDetailOf(notes, [], "Anna Test")).toMatch(/9%/);
});

it("a held note is kept only once its transaction commits: a rolled-back escalation leaves no note", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const release = s.conversations.holdNotes(conv.id);
  await expect(
    s.bus.run(async (uow) => {
      await s.conversations.postFixieNote(conv.id, "Escalated: boiler shows F28.", agent, uow);
      throw new Error("rolled back");
    }),
  ).rejects.toThrow("rolled back");
  await s.bus.run((uow) => s.conversations.postFixieNote(conv.id, "No hot water since this morning.", agent, uow));
  await release();
  const notes = (await s.conversations.messages(conv.id, { includeInternal: true })).filter((m) => m.internal).map((m) => m.text);
  expect(notes).toEqual(["No hot water since this morning."]);
});

// ---------------------------------------------------------------------------------------------
// 4. Several guest messages are read together and answered once

it("messages that wait when a reply starts are read together and answered once; the others' streams end empty", async () => {
  const s = services(orm);
  // The first round's model call is an event the test waits on: it has read "hi".
  let firstRead!: () => void;
  const readHi = new Promise<void>((r) => (firstRead = r));
  const { model, prompts } = scriptedModel([
    { text: "Hi Anna, how can I help?", gate: () => (firstRead(), Promise.resolve()) },
    { text: "Sorry the oven does not heat although its light goes on. With guests at 7, I've asked a technician." },
  ]);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  // The first message's reply runs while four more arrive (the guest app's outbox sends each once stored).
  const releaseFirst = busy(chat, conv.id);
  const first = collect(chat.turn(conv.id, "hi"));
  await first.queued;
  const releaseRest = busy(chat, conv.id);
  releaseFirst();
  // The first round has read "hi" (the model was called) before the others arrive.
  await readHi;
  const rest = ["the oven", "it doesnt heat", "light goes on but cold", "we have guests for dinner at 7"].map((t) => collect(chat.turn(conv.id, t)));
  await Promise.all(rest.map((r) => r.queued));
  releaseRest();
  const [one, ...others] = await Promise.all([first, ...rest]);
  expect(one!.text).toBe("Hi Anna, how can I help?");
  // One more model call, which read all four.
  expect(prompts).toHaveLength(2);
  const read = JSON.stringify(prompts[1]);
  for (const t of ["the oven", "it doesnt heat", "light goes on but cold", "we have guests for dinner at 7"]) expect(read).toContain(t);
  const replies = others.filter((o) => o.text);
  expect(replies).toHaveLength(1);
  // Every message was stored and confirmed on its own stream; no reply to a message already answered.
  for (const o of others) expect(o.chunks.some((c) => c.type === "data-guest-stored")).toBe(true);
  expect(others.filter((o) => o.chunks.some((c) => c.type === "data-agent-stored"))).toHaveLength(1);
  const stored = await s.conversations.messages(conv.id, { includeInternal: false });
  expect(stored.filter((m) => m.role === "guest")).toHaveLength(5);
  expect(stored.filter((m) => m.role === "agent")).toHaveLength(2);
});

it("only a rule marked skipsSelfHelp skips: a learned playbook's 'no power' rule with a line keeps the child-lock step", () => {
  const hob = { ...codePlaybook("other")!, id: "hob_wont_turn_on", selfServe: { fallbackSteps: ["Hold the key symbol for 3 seconds to turn off the child lock."], maxRounds: 1 }, escalateWhen: [{ kind: "guest_says" as const, anyOf: ["no power", "fuse"], line: "Nothing else in the kitchen has power, or the guest smells burning." }] };
  expect(selfHelpSkipped(hob as never, "the hob has no power")).toBeNull();
  // What the learner drafts for "skip the reset" is marked.
  const draft = draftChange(codePlaybook("no_hot_water")!, { playbookId: "no_hot_water", fact: "F28", isCode: true, caseIds: ["a", "b"], failed: ["a", "b"], minutesLost: 10 }).draft as { escalateWhen: unknown[] };
  expect(draft.escalateWhen).toContainEqual(expect.objectContaining({ kind: "guest_says", anyOf: ["F28"], skipsSelfHelp: true }));
});

it("after a skip, nothing announces the reset: no intro, and the escalation line does not thank for trying", async () => {
  publishF28();
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: F28, audience: "everyone" }, { type: "guest" });
  const stay = await s.workflow.guestContext({ conversationId: conv.id, reservationId: "r1" });
  const note = JSON.stringify(contextNote(stay, await s.conversations.messages(conv.id, { includeInternal: false })));
  expect(note).not.toContain("boiler reset fixes it");
  expect(note).not.toContain("Thanks for trying");
  const tools = await toolsOf(agents, { conversationId: conv.id, reservationId: "r1" });
  await tools.call("open_case", { playbookId: "no_hot_water", summary: "No hot water" });
  const handed = (await tools.call("report_progress", { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false })) as Record<string, any>;
  expect(handed.guestMessage).not.toContain("Thanks for trying");
  expect(handed.guestMessage).toContain("I've asked for a technician to fix the boiler.");
});

it("what counts is what the guest said about this problem: since the last case ended (or a move), not since our last message", () => {
  const history = [
    { role: "guest", text: "The boiler shows F28.", createdAt: "2026-11-25T08:00:00.000Z" },
    { role: "agent", text: "A technician fixed it.", createdAt: "2026-11-25T12:00:00.000Z" },
    { role: "guest", text: "No hot water again, the boiler shows F28.", createdAt: "2026-11-27T08:00:00.000Z" },
    { role: "agent", text: "Is it cold at every tap?", createdAt: "2026-11-27T08:00:05.000Z" },
    { role: "guest", text: "yes", createdAt: "2026-11-27T08:01:00.000Z" },
  ];
  // The case of the 25th ended at noon: its F28 does not count; this morning's does, after our question too.
  expect(guestWordsForCase({ wordsSince: "2026-11-25T12:00:01.000Z" }, history)).toBe("No hot water again, the boiler shows F28.\nyes");
  // Before a move nothing counts.
  expect(guestWordsForCase({ wordsSince: null, movedFrom: { at: "2026-11-27T08:00:30.000Z" } }, history)).toBe("yes");
});

it("an F28 in a case closed earlier does not escalate a new hot-water case, nor skip its steps", async () => {
  publishF28();
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: F28, audience: "everyone" }, { type: "guest" });
  const old = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  await s.cases.setStatus(old.id, "resolved", agent);
  await s.conversations.post(conv.id, { role: "guest", text: "The hot water is gone again.", audience: "everyone" }, { type: "guest" });
  const fresh = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const r = await s.workflow.escalate({ caseId: fresh.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, agent);
  expect(r.escalated).toBe(false);
  const stay = await s.workflow.guestContext({ conversationId: conv.id, reservationId: "r1" });
  expect(JSON.stringify(contextNote(stay, await s.conversations.messages(conv.id, { includeInternal: false })))).toContain(RESET);
});

it("after a skip the status line and read_playbook do not thank for trying or announce steps", async () => {
  publishF28();
  const s = services(orm);
  const { model, prompts } = scriptedModel([{ tools: [{ name: "read_playbook", input: { playbookId: "no_hot_water" } }] }, { text: "I've asked a technician." }]);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await collect(chat.turn(conv.id, F28));
  const tool = JSON.stringify(prompts[1]);
  expect(tool).not.toContain("Thanks for trying");
  expect(tool).not.toContain("boiler reset fixes it");
  // The rules escalate at once (the F28 rule): the guest's line has no "Thanks for trying."
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent).catch(async () => (await s.cases.openCaseOf(conv.id))!);
  const r = await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, agent);
  expect(r.escalated).toBe(true);
  const line = (await s.cases.openCaseOf(conv.id))!.guestStatus!;
  expect(line).toBe("I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way.");
});

it("a tapped quick reply inside a burst is read by its meaning: the model is given the meaning, not only the words", async () => {
  const s = services(orm);
  const streams = { chipsOffered: async () => ["worked"] } as never;
  const { model, prompts } = scriptedModel([{ text: "Glad it works now." }]);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations, streams);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const release = busy(chat, conv.id);
  const all = [collect(chat.turn(conv.id, "👍👍", [], "worked")), collect(chat.turn(conv.id, "danke!"))];
  await Promise.all(all.map((r) => r.queued));
  release();
  const replies = (await Promise.all(all)).filter((r) => r.text);
  expect(replies.map((r) => r.text)).toEqual(["Glad it works now."]);
  expect(prompts).toHaveLength(1);
  const read = JSON.stringify(prompts[0]);
  expect(read).toContain(CHIP_MEANING.worked);
  expect(read).toContain("danke!");
});

it("several held notes of one turn say the guest's language once", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const release = s.conversations.holdNotes(conv.id);
  await s.bus.run((uow) => s.conversations.postFixieNote(conv.id, "Kein Warmwasser seit heute früh. Guest writes in German.", agent, uow));
  await s.bus.run((uow) => s.conversations.postFixieNote(conv.id, "Phone at 8%. Guest writes in German.", agent, uow));
  await release();
  const note = (await s.conversations.messages(conv.id, { includeInternal: true })).filter((m) => m.internal).map((m) => m.text).join(" ");
  expect(note.match(/Guest writes in German/g)).toHaveLength(1);
});

it("only the appliance the rule is about loses its steps", async () => {
  publishF28();
  const s = services(orm);
  const em = orm.em.fork();
  (await em.findOneOrFail(UnitSchema, "u1")).equipmentAndAmenities = equipmentOf([
    { kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: [RESET], lastServicedAt: null, servicedBy: null },
    { kind: "washing_machine", model: "Bosch", selfHelpSteps: ["Close the door until it clicks."], lastServicedAt: null, servicedBy: null },
  ]) as never;
  await em.flush();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: F28, audience: "everyone" }, { type: "guest" });
  const stay = await s.workflow.guestContext({ conversationId: conv.id, reservationId: "r1" });
  const note = JSON.stringify(contextNote(stay, await s.conversations.messages(conv.id, { includeInternal: false })));
  expect(note).not.toContain(RESET);
  expect(note).toContain("Close the door until it clicks.");
});

it("the copilot drafts no reset steps for a colleague when the published change skips them", async () => {
  publishF28();
  const s = services(orm);
  const inbox = new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
  const copilot = new CopilotService(inbox, s.workflow, new AgentsService(s.cases, s.tickets, s.workflow), s.relocation);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: F28, audience: "everyone" }, { type: "guest" });
  await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const draft = await copilot.suggest(conv.id);
  expect(draft.suggestedReply).not.toContain(RESET);
  expect(draft.nextStep.why).toBe("No reset for F28: it did not help in earlier cases.");
});

it("two messages stored in the same millisecond come back in the order they were stored", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const at = new Date();
  const em = orm.em.fork();
  for (const [id, text] of [["msg_z", "first"], ["msg_a", "second"], ["msg_m", "third"]] as const) {
    em.create(MessageSchema, { id, conversation: conv.id, role: "guest", text, audience: "everyone", author: null, attachments: null, kind: null, cause: null, createdAt: at } as never);
    await em.flush();
  }
  expect((await s.conversations.messages(conv.id, { includeInternal: false })).map((m) => m.text)).toEqual(["first", "second", "third"]);
});

it("a message stored after a round read what waited is not seen by that round, and the next round answers it once", async () => {
  const s = services(orm);
  const { model, prompts } = scriptedModel([{ text: "Sorry about the boiler." }, { text: "Thanks, noted the display." }]);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  // Between the round's read and the turn's history read (the turn's first call reads the room), the guest writes again.
  const get = s.conversations.get.bind(s.conversations);
  let late: Promise<{ chunks: UIMessageChunk[]; text: string }> | null = null;
  s.conversations.get = (async (id: string) => {
    if (!late) {
      late = collect(chat.turn(conv.id, "the display shows F28"));
      await storedGuestMessages(s, conv.id, 2);
    }
    return get(id);
  }) as typeof s.conversations.get;
  const first = await collect(chat.turn(conv.id, "No hot water"));
  const second = await late!;
  expect(first.text).toBe("Sorry about the boiler.");
  expect(JSON.stringify(prompts[0])).not.toContain("the display shows F28");
  expect(second.text).toBe("Thanks, noted the display.");
  expect(prompts).toHaveLength(2);
  // The second round reads our reply, then the guest's message: the history ends with the guest.
  const p = prompts[1] as { role: string; content: unknown }[];
  expect(p.at(-1)!.role).toBe("user");
  expect(JSON.stringify(p.at(-1)!.content)).toContain("the display shows F28");
  expect(JSON.stringify(p.at(-2)!.content)).toContain("Sorry about the boiler.");
});

it("tried or not is one fact: steps handed, 'just send someone' — no thanks in the hand-over, the status line or the next update", async () => {
  const s = services(orm);
  const em = orm.em.fork();
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin" });
  await em.flush();
  const reaction = new GuestStatusReaction(s.workflow);
  const running: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => void running.push(reaction.handle(e)));
  const { model, prompts } = scriptedModel([
    { tools: [{ name: "open_case", input: { playbookId: "no_hot_water", summary: "No hot water" } }] },
    { tools: [{ name: "report_progress", input: { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false } }] },
    { tools: [{ name: "give_steps", input: {} }] },
    { text: `I'm sorry. Please try this:\n1. ${RESET}\nTell me whether it worked.` },
    { tools: [{ name: "report_progress", input: { selfServeFailed: false, selfServeRounds: 1, guestRequestedHuman: true } }] },
    { text: "A technician is asked." },
  ]);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const first = await collect(chat.turn(conv.id, "There is no hot water."));
  expect(first.text).toContain(RESET);
  await collect(chat.turn(conv.id, "Just send someone please."));
  const handOver = JSON.stringify((prompts.at(-1) as { role: string; content: unknown }[]).filter((m) => m.role === "tool"));
  expect(handOver).toContain("I've asked for a technician to fix the boiler.");
  expect(handOver).not.toContain("Thanks for trying");
  const c = (await s.cases.openCaseOf(conv.id))!;
  expect(c.status).toBe("escalated");
  expect(c.guestStatus).not.toContain("Thanks for trying");
  // The job is taken, then cancelled: the case waits for a team again and the escalation's line is said
  // in the chat as an update, still without thanks.
  const fix = (await s.tickets.list({ caseId: c.id })).find((t) => t.guestFacing)!;
  await s.tickets.assign(fix.id, { assignee: "Debug Tech" }, tech);
  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tech);
  await Promise.all(running);
  await s.tickets.changeStatus(fix.id, { to: "cancelled", reason: "Wrong job" }, tech);
  for (let n = 0; n < running.length; ) {
    const batch = running.slice(n);
    n = running.length;
    await Promise.all(batch);
  }
  const updates = (await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.kind === "update").map((m) => m.text);
  expect(updates.length).toBeGreaterThan(0);
  expect(updates).toContain("I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way.");
  expect(updates.join(" ")).not.toContain("Thanks for trying");
});

it("a second escalation reads the same stored fact as the status line", async () => {
  const s = services(orm);
  const em = orm.em.fork();
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin" });
  await em.flush();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const once = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  // A second escalation whose own input says nothing failed (a round of steps, no "still not working").
  const again = await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  expect(again.escalated).toBe(true);
  const line = (await s.cases.openCaseOf(conv.id))!.guestStatus!;
  expect(line.startsWith("Thanks for trying.")).toBe(true);
  expect(again.guestMessage?.startsWith("Thanks for trying.")).toBe(true);
  // The case's jobs by title, for the room's pairing of updates without a cause (cancelled ones too).
  const [first] = once.tickets;
  await s.tickets.changeStatus(first!.id, { to: "cancelled", reason: "test" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  const detail = await new CaseViewService(orm.em).detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  expect(detail.jobTitles).toContain(first!.title);
});

/** A stored message as `roundHistory` reads it. */
const stored = (seq: number, role: "guest" | "agent" | "staff", text: string, over: Record<string, unknown> = {}) =>
  ({ id: `m${seq}`, conversationId: "c", role, text, audience: "everyone", internal: false, author: null, attachments: [], seq, createdAt: new Date(Date.UTC(2026, 10, 27, 10, 0, seq)).toISOString(), ...over }) as never;
const said = (m: { text: string }[]) => m.map((x) => x.text);

it("a conversation from before rounds keeps its old guest messages while a request is storing a new one", () => {
  // Nothing has a round yet; "old" was stored before this process started, "new" is the message being stored.
  const all = [stored(1, "guest", "old"), stored(2, "agent", "old reply"), stored(3, "guest", "new")];
  const startedAt = new Date(Date.UTC(2026, 10, 27, 10, 0, 2, 500)).toISOString();
  expect(said(roundHistory(all, "R", { storing: true, startedAt }))).toEqual(["old", "old reply"]);
  // Nothing is storing: the model reads all of it (a round that reads "new" appends it itself).
  expect(said(roundHistory(all, "R", { storing: false, startedAt }))).toEqual(["old", "old reply", "new"]);
});

it("a message that a round without a reply read stays right after where it was read, before later replies", () => {
  // hi (R1 read it, replied), A stored before R1 and read at seq 3 by a round that stored nothing, then B waits for this round.
  const all = [
    stored(1, "guest", "hi", { round: "R1", roundAt: 1 }),
    stored(2, "guest", "A", { round: "RA", roundAt: 3 }),
    stored(3, "agent", "R1 text", { round: "R1" }),
    stored(4, "guest", "B", { round: "RB", roundAt: 3 }),
  ];
  expect(said(roundHistory(all, "RB"))).toEqual(["hi", "R1 text", "A", "B"]);
});

it("a safety fault named beside a stay change is in the note to open as its own case; a cold hallway is not a heating case", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const noteFor = async (text: string) => {
    await s.conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    const stay = await s.workflow.guestContext({ conversationId: conv.id, reservationId: "r1" });
    return JSON.parse(JSON.stringify(contextNote(stay, await s.conversations.messages(conv.id, { includeInternal: false })))) as { content: string };
  };
  const late = await noteFor("Can we stay until 13:00? We hardly slept because the smoke detector kept beeping.");
  expect(late.content).toContain('"safetyNamed"');
  expect(late.content).toContain('"smoke_detector"');
  const cold = await noteFor("The code does not work and it's freezing in this hallway.");
  expect(cold.content).not.toContain('"safetyNamed"');
});
