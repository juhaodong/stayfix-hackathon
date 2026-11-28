/**
 * After a guest was moved to another apartment, the concierge knows it. The move and the last
 * case's outcome are facts in its context, and the moved case's own problem opens again for the new
 * apartment only on the guest's confirmation (the rules ask; the model passes confirmedInNewApartment).
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { MOVED_QUESTION, NOT_OPENED_AFTER_MOVE, NOT_OPENED_ON_THANKS, onlyThanks, refusedAfterMove, scriptedTurn } from "@stayfix/agents";
import type { Actor } from "@stayfix/contracts";
import { readUIMessageStream, type UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { localTimeText } from "../src/agents/local-times.js";
import { ChatService } from "../src/chat/chat.service.js";
import { CopilotService } from "../src/copilot/copilot.service.js";
import { CaseSchema, EventSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { JobViewService } from "../src/read/job-view.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { createTestOrm, resetDb, services, equipmentOf } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
/** A clean database with a boiler in u1; a test that runs both concierges calls it again in between. */
async function fresh() {
  await resetDb(orm);
  const em = orm.em.fork();
  (await em.findOneOrFail(UnitSchema, "u1")).equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset once."] }]);
  // The new apartment has its own boiler and its own steps.
  (await em.findOneOrFail(UnitSchema, "u2")).equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Vaillant ecoTEC", selfHelpSteps: ["Turn the red knob to 60."] }]);
  await em.flush();
}
beforeEach(fresh);

async function drain(stream: ReadableStream<UIMessageChunk>) {
  let text = "";
  for await (const m of readUIMessageStream({ stream })) text = m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
  return text;
}

/** No hot water (or another case type) at u1, escalated, then the guest is moved to u2 (as RelocationService does it) and the room is back with the AI. */
async function movedGuest(model?: ReturnType<typeof scriptedModel>["model"], playbookId = "no_hot_water") {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower", audience: "everyone" }, { type: "guest" });
  await s.conversations.post(conv.id, { role: "agent", text: "Sorry about that. Press reset once on the boiler.", audience: "everyone" }, agent);
  await s.conversations.post(conv.id, { role: "guest", text: "Still cold", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId, summary: "No hot water" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  await new Promise((r) => setTimeout(r, 5));
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  // the room goes back to the AI when its case closes.
  await s.conversations.setMode(conv.id, { mode: "agent" }, lena);
  await new Promise((r) => setTimeout(r, 5));
  const move = await orm.em.fork().findOneOrFail(EventSchema, { caseId: c.id, type: "reservation.relocated" });
  const ticketCount = async () => orm.em.fork().count(TicketSchema, {});
  return { s, agents, conv, c, tickets, move, ticketCount, chat: new ChatService(agents, s.conversations), scope: { conversationId: conv.id, reservationId: "r1" } };
}

it("after a move, a thank-you does not open the old problem again: open_case refuses with a reason and the turn still answers", async () => {
  const { model, prompts } = scriptedModel([
    { tools: [{ name: "open_case", input: { playbookId: "no_hot_water", summary: "No hot water at the new apartment" } }] },
    { text: "You're welcome, Anna! Enjoy the new apartment." },
  ]);
  const { s, conv, chat, ticketCount } = await movedGuest(model);
  const before = await ticketCount();

  const reply = await drain(chat.turn(conv.id, "Thanks a lot!"));

  expect(reply).toBe("You're welcome, Anna! Enjoy the new apartment.");
  expect(await s.cases.openCaseOf(conv.id)).toBeNull();
  expect(await orm.em.fork().count(CaseSchema, { conversation: conv.id })).toBe(1);
  expect(await ticketCount()).toBe(before);
  // The model was told why, as a tool result it can act on.
  expect(JSON.stringify(prompts[1])).toContain(NOT_OPENED_AFTER_MOVE);
  const stored = await s.conversations.messages(conv.id, { includeInternal: false });
  expect(stored.at(-1)).toMatchObject({ role: "agent", text: "You're welcome, Anna! Enjoy the new apartment." });
});

type Tool = { name: string; input: object };
type Step = Parameters<typeof scriptedModel>[0][number];
const open = (playbookId: string, extra: object = {}): Tool => ({ name: "open_case", input: { playbookId, summary: "From the guest's message", ...extra } });
const askPerson: Tool = { name: "report_progress", input: { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true } };
const report: Tool = { name: "report_progress", input: { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false } };
const call = (t: Tool): Step => ({ tools: [t] });
const say = (text: string): Step => ({ text });

/** A moved guest whose turns run on the rules concierge; `say` stores both sides like the chat does. */
async function rulesGuest(playbookId = "no_hot_water") {
  await fresh();
  const g = await movedGuest(undefined, playbookId);
  const said = async (text: string) => {
    await g.s.conversations.post(g.conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    const turn = await scriptedTurn(g.agents.deps.concierge, g.scope, text, await g.s.conversations.messages(g.conv.id, { includeInternal: false }));
    await g.s.conversations.post(g.conv.id, { role: "agent", text: turn.reply, audience: "everyone" }, agent);
    return turn.reply;
  };
  return { ...g, say: said };
}

/** A moved guest whose turns run on the mock model, which plays `steps` across the turns. */
async function modelGuest(steps: Step[], playbookId = "no_hot_water") {
  await fresh();
  const { model, prompts } = scriptedModel(steps);
  const g = await movedGuest(model, playbookId);
  return { ...g, prompts, say: (text: string) => drain(g.chat.turn(g.conv.id, text)) };
}

/** The case opened after the move (never the old one) and how many tickets it has. */
async function newCase(g: Awaited<ReturnType<typeof movedGuest>>) {
  const c = await g.s.cases.openCaseOf(g.conv.id);
  if (c) expect(c.id).not.toBe(g.c.id);
  return { c, tickets: c ? await orm.em.fork().count(TicketSchema, { case: c.id }) : 0 };
}

it("refusedAfterMove: only the moved case's own type, only without the confirmation, never a type without signals", () => {
  expect(refusedAfterMove("no_hot_water", { playbookId: "no_hot_water" })).toBe(true);
  expect(refusedAfterMove("no_hot_water", { playbookId: "no_hot_water", confirmedInNewApartment: true })).toBe(false);
  expect(refusedAfterMove("no_hot_water", { playbookId: "wifi_down" })).toBe(false);
  expect(refusedAfterMove("no_hot_water", { playbookId: "other" })).toBe(false);
  expect(refusedAfterMove("other", { playbookId: "other" })).toBe(false);
});

// A: moved out of an "other" case, the guest still reaches a colleague.
for (const text of ["Can I talk to someone?", "The fridge is leaking"]) {
  it(`A: moved out of an "other" case, "${text}" ends in a case and a ticket (rules and model)`, async () => {
    const rules = await rulesGuest("other");
    await rules.say(text);
    const r = await newCase(rules);
    expect(r.c).toMatchObject({ unitId: "u2" });
    expect(r.tickets).toBeGreaterThan(0);

    const model = await modelGuest([call(open("other")), call(text.includes("someone") ? askPerson : report), say("A colleague will reply here.")], "other");
    expect(await model.say(text)).toBe("A colleague will reply here.");
    expect((await newCase(model)).tickets).toBeGreaterThan(0);
  });
}

// B: the old problem in the new apartment: asked first, opened on yes.
for (const yes of ["Yes", "Yes, here too", "yes, in the new one"]) {
  it(`B (rules): the old problem named after the move → our question → "${yes}" → a case for the new apartment with its first steps`, async () => {
    const g = await rulesGuest();
    const question = await g.say("The hot water doesn't work here either");
    expect(question.startsWith(MOVED_QUESTION)).toBe(true);
    expect(question).toContain("The repair in Unit u1 goes on without you.");
    expect((await newCase(g)).c).toBeNull();
    const reply = await g.say(yes);
    expect((await newCase(g)).c).toMatchObject({ playbookId: "no_hot_water", unitId: "u2" });
    // The new apartment's own first step, never the old one's.
    expect(reply).toContain("Turn the red knob to 60.");
    expect(reply).not.toContain("Press reset once.");
  });
}

it("B (model): a careless first open_case is refused; after the guest's yes the call with confirmedInNewApartment opens", async () => {
  const g = await modelGuest([
    call(open("no_hot_water")),
    say("Do you mean your new apartment?"),
    call(open("no_hot_water", { confirmedInNewApartment: true })),
    say("I'm sorry. Press reset once on the boiler."),
  ]);
  await g.say("The hot water doesn't work here either");
  expect((await newCase(g)).c).toBeNull();
  expect(JSON.stringify(g.prompts[1])).toContain(NOT_OPENED_AFTER_MOVE);
  await g.say("Yes");
  expect((await newCase(g)).c).toMatchObject({ playbookId: "no_hot_water", unitId: "u2" });
});

it("B (model): a careful model asks first and opens with the flag on yes", async () => {
  const g = await modelGuest([say("Do you mean your new apartment?"), call(open("no_hot_water", { confirmedInNewApartment: true })), say("Let's sort it.")]);
  await g.say("The hot water doesn't work here either");
  expect((await newCase(g)).c).toBeNull();
  await g.say("Yes, here too");
  expect((await newCase(g)).c).toMatchObject({ playbookId: "no_hot_water", unitId: "u2" });
});

// C: words that fit the old apartment never open a case for the new one.
const OLD_APARTMENT = ["is the boiler still broken?", "Thanks! Also, will the boiler be fixed for the next guests?", "When will the boiler work again?", "Is the boiler fixed? I'm here now, thanks"];
for (const text of OLD_APARTMENT) {
  it(`C: "${text}" → no case and no reset steps (rules and a careless model)`, async () => {
    const rules = await rulesGuest();
    expect(await rules.say(text)).not.toMatch(/reset|red knob/i);
    expect((await newCase(rules)).c).toBeNull();

    const model = await modelGuest([call(open("no_hot_water")), say("The repair there goes on without you.")]);
    await model.say(text);
    expect((await newCase(model)).c).toBeNull();
  });
}

it('C: "is the boiler still broken?" → "No, I mean the old apartment" → no case, no ticket (rules and a careless model)', async () => {
  const rules = await rulesGuest();
  const before = await rules.ticketCount();
  await rules.say("is the boiler still broken?");
  const answer = await rules.say("No, I mean the old apartment");
  expect(answer).toBe("Alright, Anna: there's nothing you need to do. The repair in Unit u1 goes on without you.");
  expect((await newCase(rules)).c).toBeNull();
  expect(await rules.ticketCount()).toBe(before);

  const model = await modelGuest([call(open("no_hot_water")), say("Do you mean your new apartment?"), call(open("no_hot_water")), call(report), say("Nothing for you to do.")]);
  const ticketsBefore = await model.ticketCount();
  await model.say("is the boiler still broken?");
  await model.say("No, I mean the old apartment");
  expect((await newCase(model)).c).toBeNull();
  expect(await model.ticketCount()).toBe(ticketsBefore);
});

// D: a person, whatever else the message mentions.
it("D: \"I want to talk to someone about the boiler\" is handed over (rules, careful and careless model)", async () => {
  const text = "I want to talk to someone about the boiler";
  const rules = await rulesGuest();
  expect(await rules.say(text)).not.toMatch(/reset|red knob/i);
  const r = await newCase(rules);
  expect(r.c).toMatchObject({ playbookId: "other", unitId: "u2" });
  expect(r.tickets).toBeGreaterThan(0);

  const careful = await modelGuest([call(open("other")), call(askPerson), say("A colleague will reply here.")]);
  await careful.say(text);
  expect((await newCase(careful)).tickets).toBeGreaterThan(0);

  const careless = await modelGuest([call(open("no_hot_water")), call(open("other")), call(askPerson), say("A colleague will reply here.")]);
  await careless.say(text);
  expect((await newCase(careless)).c).toMatchObject({ playbookId: "other" });
  expect((await newCase(careless)).tickets).toBeGreaterThan(0);
});

// The earlier scenarios.
for (const text of ["Can I talk to someone?", "Kann ich mit jemandem sprechen?"]) {
  it(`after a move, "${text}" reaches a colleague (rules and model)`, async () => {
    const rules = await rulesGuest();
    await rules.say(text);
    const r = await newCase(rules);
    expect(r.c).toMatchObject({ playbookId: "other", unitId: "u2" });
    expect(r.tickets).toBeGreaterThan(0);

    const model = await modelGuest([call(open("other")), call(askPerson), say("OK, I'm on it.")]);
    expect(await model.say(text)).toBe("OK, I'm on it.");
    expect((await newCase(model)).tickets).toBeGreaterThan(0);
  });
}

for (const text of ["The fridge is leaking", "Where do I park?"]) {
  it(`after a move, "${text}" opens a case (rules and model)`, async () => {
    const rules = await rulesGuest();
    await rules.say(text);
    expect((await newCase(rules)).c).toMatchObject({ unitId: "u2" });
    const model = await modelGuest([call(open("other")), call(report), say("OK, I'm on it.")]);
    await model.say(text);
    expect((await newCase(model)).c).toMatchObject({ playbookId: "other", unitId: "u2" });
  });
}

it("after a move, a thank-you gets a thank-you from the rules, and no case", async () => {
  const rules = await rulesGuest();
  expect(await rules.say("Thanks!")).toMatch(/^You're welcome, Anna!/);
  expect((await newCase(rules)).c).toBeNull();
});

it("after a move, a photo-only message is answered (rules and model)", async () => {
  const photo = [{ mediaType: "image/png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) }];
  const rules = await movedGuest();
  expect(await drain(rules.chat.turn(rules.conv.id, "", photo))).toMatch(/^Thanks for the photo!/);
  expect((await newCase(rules)).c).toBeNull();

  await fresh();
  const { model } = scriptedModel([{ text: "Thanks for the photo. What's wrong?" }]);
  const g = await movedGuest(model);
  expect(await drain(g.chat.turn(g.conv.id, "", photo))).toBe("Thanks for the photo. What's wrong?");
  expect((await newCase(g)).c).toBeNull();
});

it("the context note says where the guest was moved from, when (local time) and how the last case ended; nothing of ours in the history", async () => {
  const { model, prompts } = scriptedModel([{ text: "You're welcome!" }]);
  const { conv, chat, tickets, move } = await movedGuest(model);
  await drain(chat.turn(conv.id, "Thanks a lot!"));

  const prompt = prompts[0] as { role: string; content: unknown }[];
  const note = prompt.map((m) => JSON.stringify(m.content)).find((t) => t.includes("Context for this turn"))!;
  const at = localTimeText(move.at, "Europe/Berlin");
  expect(note).toContain('\\"movedFrom\\":{\\"apartment\\":\\"Unit u1\\"');
  expect(note).toContain(`\\"atLocal\\":\\"${at}\\"`);
  expect(note).toContain('\\"because\\":\\"No hot water\\"');
  expect(note).toContain('\\"outcome\\":\\"moved\\"');
  expect(note).toContain(`The guest was moved from Unit u1 to Unit u2 at ${at}`);
  // The old problem is not the likely playbook any more: only what the guest wrote since the move counts.
  expect(note).toContain('\\"likelyPlaybook\\":null');
  // Guest-safe: no ticket keys, no teams, no colleagues.
  for (const t of tickets) expect(note).not.toContain(t.key);
  expect(note).not.toMatch(/maintenance|guest_communication|Lena/);
  // Our own words never go into the history as a message.
  expect(JSON.stringify(prompt.filter((m) => m.role !== "system"))).not.toContain("System note");
});

it("a conversation that was never moved has no movedFrom and opens cases as before", async () => {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const scope = { conversationId: conv.id, reservationId: "r1" };
  const stay = await agents.deps.concierge.stayContext(scope);
  expect(stay).not.toHaveProperty("movedFrom");
  expect(stay).not.toHaveProperty("lastCase");
  await s.conversations.post(conv.id, { role: "guest", text: "Where do I park?", audience: "everyone" }, { type: "guest" });
  await scriptedTurn(agents.deps.concierge, scope, "Where do I park?");
  // Unchanged: a question without a move still goes to a colleague as an "other" case.
  expect(await s.cases.openCaseOf(conv.id)).toMatchObject({ playbookId: "other" });
});

it("the copilot's facts say the case ended with a move, and its rules draft does not say it is sorted", async () => {
  const { model, prompts } = scriptedModel([{ text: '{"suggestedReply":"Hi Anna.","watchOuts":[]}' }]);
  const { s, conv } = await movedGuest(model);
  await s.conversations.post(conv.id, { role: "guest", text: "Thanks a lot!", audience: "everyone" }, { type: "guest" });
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model);
  const copilot = new CopilotService(new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)), s.workflow, agents, s.relocation);

  const rules = await copilot.suggest(conv.id, { rulesOnly: true });
  expect(rules.suggestedReply).not.toMatch(/sorted|fixed/i);
  expect(rules.suggestedReply).toContain("new apartment");

  await copilot.suggest(conv.id, { refresh: true });
  const facts = JSON.stringify(prompts[0]);
  expect(facts).toContain("The case ended with a move, not a fix: the guest was moved from Unit u1 to Unit u2");
});

/** The rules have asked MOVED_QUESTION about the hot water in the new apartment. */
async function askedRules() {
  const g = await rulesGuest();
  expect((await g.say("The hot water doesn't work here either")).startsWith(MOVED_QUESTION)).toBe(true);
  return g;
}

// E: right after our question, a different problem is a message like any other.
for (const text of ["the fridge is leaking", "there are cockroaches", "No, but the fridge is leaking"]) {
  it(`E: right after our question, "${text}" opens its own case, never "nothing you need to do" (rules and model)`, async () => {
    const g = await askedRules();
    const reply = await g.say(text);
    expect(reply).not.toContain("nothing you need to do");
    const r = await newCase(g);
    expect(r.c).toMatchObject({ unitId: "u2" });
    expect(r.c?.playbookId).not.toBe("no_hot_water");
    expect(r.tickets).toBeGreaterThan(0);

    const model = await modelGuest([say("Do you mean your new apartment?"), call(open("other")), call(report), say("A colleague will reply here.")]);
    await model.say("The hot water doesn't work here either");
    await model.say(text);
    expect((await newCase(model)).c).toMatchObject({ playbookId: "other", unitId: "u2" });
  });
}

// F: a yes or a no by how the message begins.
for (const text of ["Yes, there's no hot water here either", "Yes, it's still cold", "Ja", "Genau", "Ja, hier auch", "stimmt"]) {
  it(`F: "${text}" to our question is a yes: a case for the new apartment (rules)`, async () => {
    const g = await askedRules();
    expect(await g.say(text)).not.toMatch(new RegExp(`^${MOVED_QUESTION}`));
    expect((await newCase(g)).c).toMatchObject({ playbookId: "no_hot_water", unitId: "u2" });
  });
}
for (const text of ["No", "Nein", "nope, all good", "I mean the old apartment", "The previous one"]) {
  it(`F: "${text}" to our question is a no: no case (rules)`, async () => {
    const g = await askedRules();
    expect(await g.say(text)).toBe("Alright, Anna: there's nothing you need to do. The repair in Unit u1 goes on without you.");
    expect((await newCase(g)).c).toBeNull();
  });
}
it('F (model): "Ja" with confirmedInNewApartment opens the case', async () => {
  const g = await modelGuest([say("Meinen Sie Ihre neue Wohnung?"), call(open("no_hot_water", { confirmedInNewApartment: true })), say("Ok.")]);
  await g.say("Kein Warmwasser hier");
  await g.say("Ja");
  expect((await newCase(g)).c).toMatchObject({ playbookId: "no_hot_water", unitId: "u2" });
});

// G: a question about the old repair gets our question (which says the repair goes on), not "You're welcome".
for (const text of ["ok, and will the boiler be fixed?", "When will the boiler work again?", "Thanks! Also, will the boiler be fixed for the next guests?"]) {
  it(`G: "${text}" gets our question, not a thank-you (rules)`, async () => {
    const g = await rulesGuest();
    const reply = await g.say(text);
    expect(reply.startsWith(MOVED_QUESTION)).toBe(true);
    expect(reply).toContain("The repair in Unit u1 goes on without you.");
    expect((await newCase(g)).c).toBeNull();
  });
}
it('G: a plain "Thanks a lot!" still gets the thank-you (rules)', async () => {
  const g = await rulesGuest();
  expect(await g.say("Thanks a lot!")).toMatch(/^You're welcome, Anna!/);
});

// H: the flag on a thank-you opens nothing.
it("H (model): confirmedInNewApartment on a thank-you is refused, with the reason", async () => {
  const g = await modelGuest([call(open("no_hot_water", { confirmedInNewApartment: true })), say("You're welcome!")]);
  await g.say("Thanks a lot!");
  expect((await newCase(g)).c).toBeNull();
  expect(JSON.stringify(g.prompts[1])).toContain(NOT_OPENED_ON_THANKS);
  expect(onlyThanks("Thanks a lot!")).toBe(true);
  for (const t of ["Yes", "Yes, thanks", "Thanks, but the hot water doesn't work here either", "Thanks! Will the boiler be fixed?"]) expect(onlyThanks(t), t).toBe(false);
});

// I: a bare yes right after the steps is not "it works".
it("I (rules): after the yes opened the case with steps, a second bare \"Yes\" asks to try them; the case stays open", async () => {
  const g = await askedRules();
  expect(await g.say("Yes")).toContain("Turn the red knob to 60.");
  const opened = (await newCase(g)).c!;
  expect(await g.say("Yes")).toBe("Please try the steps above first, Anna, and tell me whether it worked.");
  expect((await g.s.cases.get(opened.id)).status).not.toMatch(/resolved|closed/);
  await g.say("It works now, thanks");
  expect((await g.s.cases.get(opened.id)).status).toBe("resolved");
});

// J: "I meant the old apartment" wins over a yes-word at the start; a negated yes is no yes.
for (const text of ["Right, I meant the old apartment", "Sure, it was the old one", "Yes the old one", "Right, but it's the previous flat I mean", "Stimmt nicht"]) {
  it(`J: "${text}" to our question opens nothing (rules)`, async () => {
    const g = await askedRules();
    const reply = await g.say(text);
    expect(reply).toBe("Alright, Anna: there's nothing you need to do. The repair in Unit u1 goes on without you.");
    expect((await newCase(g)).c).toBeNull();
  });
}
it('J: "Right, I meant the old apartment" then "No, I mean the old one": no case, no ticket (rules)', async () => {
  const g = await askedRules();
  const before = await g.ticketCount();
  await g.say("Right, I meant the old apartment");
  await g.say("No, I mean the old one");
  expect((await newCase(g)).c).toBeNull();
  expect(await g.ticketCount()).toBe(before);
});

// 1: a no followed by content is handled as a message.
it('"No. The fridge is leaking" to our question opens the fridge\'s case (rules)', async () => {
  const g = await askedRules();
  expect(await g.say("No. The fridge is leaking")).not.toContain("nothing you need to do");
  const r = await newCase(g);
  expect(r.c).toMatchObject({ unitId: "u2" });
  expect(r.c?.playbookId).not.toBe("no_hot_water");
  expect(r.tickets).toBeGreaterThan(0);
});

// 2: what is only thanks.
it("onlyThanks: a yes or a place is more than thanks; German thanks is thanks", () => {
  for (const t of ["Thanks, yes please", "Thank you, it's happening here as well", "Thanks, yes in the new apartment"]) expect(onlyThanks(t), t).toBe(false);
  for (const t of ["Danke", "Vielen Dank", "Dankeschön", "Thanks a lot!"]) expect(onlyThanks(t), t).toBe(true);
});
it('H (model): the flag on "Danke" is refused; on "Thanks, yes in the new apartment" it opens', async () => {
  const g = await modelGuest([call(open("no_hot_water", { confirmedInNewApartment: true })), say("Gern geschehen!")]);
  await g.say("Danke");
  expect((await newCase(g)).c).toBeNull();
  const h = await modelGuest([call(open("no_hot_water", { confirmedInNewApartment: true })), say("Let's sort it.")]);
  await h.say("Thanks, yes in the new apartment");
  expect((await newCase(h)).c).toMatchObject({ playbookId: "no_hot_water", unitId: "u2" });
});

// 3: the bare-yes guard is only for the turn after a case opened through our question; main is unchanged.
it("a never-moved conversation: a bare \"yes\" after the first steps confirms the fix (rules)", async () => {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const scope = { conversationId: conv.id, reservationId: "r1" };
  const said = async (text: string) => {
    await s.conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    const turn = await scriptedTurn(agents.deps.concierge, scope, text, await s.conversations.messages(conv.id, { includeInternal: false }));
    await s.conversations.post(conv.id, { role: "agent", text: turn.reply, audience: "everyone" }, agent);
    return turn.reply;
  };
  expect(await said("There's no hot water")).toContain("Press reset once.");
  const c = (await s.cases.openCaseOf(conv.id))!;
  expect(await said("yes")).toMatch(/^Great, glad that worked/);
  expect((await s.cases.get(c.id)).status).toBe("resolved");
});
