/**
 * The concierge says only what is true, does what it offered, and pulls a person in for money,
 * with the real reason. The model's flows run the real Mastra loop on a scripted model.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { claimsComing, clearLanguageOf, detectLanguage, newFactsOnly, shortTitle, TruthNet, truthful } from "@stayfix/agents";
import { PERSON_CALL_RANK, PERSON_CALL_WORDS } from "@stayfix/playbook";
import { readUIMessageStream, type UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { TeamSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const agent: Actor = { type: "agent", agentId: "concierge" };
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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_l", kind: "property_management", name: "Local team Berlin", city: "Berlin" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Vaillant ecoTEC plus", selfHelpSteps: ["Open the cupboard left of the sink.", "Press the flame button for 3 seconds."] }]);
  await em.flush();
});

async function drain(stream: ReadableStream<UIMessageChunk>) {
  const [a, b] = stream.tee();
  const chunks: UIMessageChunk[] = [];
  const collect = (async () => {
    const reader = b.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  })();
  let text = "";
  for await (const m of readUIMessageStream({ stream: a })) text = m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
  await collect;
  return { text, chunks };
}

function withModel(steps: Parameters<typeof scriptedModel>[0]) {
  const s = services(orm);
  const { model, prompts } = scriptedModel(steps);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model);
  return { s, prompts, chat: new ChatService(agents, s.conversations) };
}

function withRules() {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  expect(agents.hasModel).toBe(false);
  return { s, chat: new ChatService(agents, s.conversations) };
}

const notes = async (s: ReturnType<typeof services>, conversationId: string) =>
  (await s.conversations.messages(conversationId, { includeInternal: true })).filter((m) => m.internal && m.author?.id === "fixie").map((m) => m.text);
const board = () => new CaseViewService(orm.em, noDocuments);

describe("nothing is coming before someone accepted", () => {
  it("the model's 'is coming' becomes the true sentence while nobody has accepted, and stays once someone has", async () => {
    const { s, chat } = withModel([
      { tools: [{ name: "open_case", input: { playbookId: "locked_out", summary: "Locked out" } }] },
      { tools: [{ name: "report_progress", input: { selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false, note: "Keypad dead, guest outside." } }] },
      { text: "I'm sorry. A colleague is coming with a key. Please wait at the door." },
      // Second turn, after Tom accepted: the net is not for that state (the prompt is).
      { text: "A colleague is coming with a key." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const one = await drain(chat.turn(conv.id, "I'm locked out, the keypad does nothing"));
    expect(one.text).toBe("I'm sorry. I've asked the team to send someone with a key. I'll tell you here as soon as someone is on the way. Please wait at the door.");
    const stored = (await s.conversations.messages(conv.id, { includeInternal: false })).at(-1)!;
    expect(stored.text).toBe(one.text);
    expect(JSON.stringify(one.chunks)).not.toContain("is coming");

    const c = (await s.cases.openCaseOf(conv.id))!;
    expect((await s.workflow.guestCaseView(c.id)).progress).toBe("waiting");
    const [job] = (await s.tickets.list({ caseId: c.id })).filter((t) => t.guestFacing);
    await s.tickets.changeStatus(job!.id, { to: "acknowledged" }, tom);
    expect((await s.workflow.guestCaseView(c.id)).progress).toBe("coming");
    const two = await drain(chat.turn(conv.id, "Is someone coming?"));
    expect(two.text).toBe("A colleague is coming with a key.");
    await s.tickets.changeStatus(job!.id, { to: "in_progress" }, tom);
    expect((await s.workflow.guestCaseView(c.id)).progress).toBe("started");
  });

  it("the net speaks the guest's language: a German 'unterwegs' before anyone accepted", async () => {
    const { s, chat } = withModel([
      { tools: [{ name: "open_case", input: { playbookId: "locked_out", summary: "Locked out" } }] },
      { tools: [{ name: "report_progress", input: { selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false } }] },
      { text: "Das tut mir leid. Ein Kollege ist mit einem Schlüssel unterwegs." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const { text } = await drain(chat.turn(conv.id, "Ich komme nicht in die Wohnung, das Tastenfeld geht nicht"));
    expect(text).toBe("Das tut mir leid. Ich habe das Team gebeten, jemanden mit einem Schlüssel zu schicken. Ich sage Ihnen hier Bescheid, sobald jemand unterwegs ist.");
  });

  it("does not say the true sentence twice when the model already said it", async () => {
    const { s, chat } = withModel([
      { tools: [{ name: "open_case", input: { playbookId: "locked_out", summary: "Locked out" } }] },
      { tools: [{ name: "report_progress", input: { selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false } }] },
      { text: "I've asked the team to send someone with a key. I'll tell you here as soon as someone is on the way. A colleague is on the way." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const { text } = await drain(chat.turn(conv.id, "Locked out"));
    expect(text).toBe("I've asked the team to send someone with a key. I'll tell you here as soon as someone is on the way.");
  });

  it("tells the model the fact and the rule in its context", async () => {
    const { s, chat, prompts } = withModel([{ text: "OK." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "locked_out", summary: "Locked out" }, agent);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, agent);
    await drain(chat.turn(conv.id, "Ich stehe immer noch draußen, bitte schnell"));
    const prompt = JSON.stringify(prompts[0]);
    expect(prompt).toContain('\\"progress\\":\\"waiting\\"');
    expect(prompt).toContain("nobody has accepted the job yet");
    expect(prompt).toContain("German (the language of the guest's latest message)");
  });

  it("the rules concierge's own lines are true: no 'sending a colleague' before anyone accepted", async () => {
    const { s, chat } = withRules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "locked_out", summary: "Locked out" }, agent);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, agent);
    const { text } = await drain(chat.turn(conv.id, "Okay, I'm still outside"));
    expect(claimsComing(text)).toBe(false);
    expect(text).toContain("I've asked the team to send someone with a key. I'll tell you here as soon as someone is on the way.");
  });
});

describe("the safety net, sentence by sentence", () => {
  const asked = { progress: "waiting" as const, playbookId: "wifi_down" };
  const fix = (t: string, opts: Parameters<typeof truthful>[2] = {}) => truthful(t, asked, opts).text;

  it("leaves alone what has no person as its subject", () => {
    for (const t of [
      "The heating is coming on now.",
      "The Wi-Fi is coming back in a few minutes.",
      "Your confirmation will arrive by email.",
      "Die Bestätigung kommt gleich per E-Mail.",
      "Es gibt ein Café in der Nähe mit gutem WLAN.",
      "There is a café nearby with good Wi-Fi.",
    ])
      expect(fix(t)).toBe(t);
  });

  it("acts only while a job was asked for and nobody accepted it", () => {
    const claim = "A colleague is on the way.";
    for (const progress of [undefined, "coming", "started", "on_hold", "late"] as const) expect(truthful(claim, { progress, playbookId: "wifi_down" }).text).toBe(claim);
    expect(truthful(claim, null).text).toBe(claim);
  });

  it("catches what the first net missed", () => {
    const line = "I've asked the team to send someone. I'll tell you here as soon as someone is on the way.";
    for (const t of ["They'll be there in 20 minutes.", "A technician will come by.", "I'll send someone.", "Nobody has given a time yet, but a colleague is on the way."]) expect(fix(t)).toContain(line);
    expect(fix("Nobody has given a time yet, but a colleague is on the way.")).toBe(`Nobody has given a time yet. ${line}`);
    expect(fix("Ein Kollege wird vorbeikommen.")).toBe("Ich habe das Team gebeten, jemanden zu schicken. Ich sage Ihnen hier Bescheid, sobald jemand unterwegs ist.");
    expect(fix("Wir schicken jemanden.")).toContain("Ich habe das Team gebeten");
    expect(fix("El técnico llegará pronto.")).toBe("He pedido al equipo que envíe a alguien. Le aviso aquí en cuanto alguien esté en camino.");
    expect(fix("Il tecnico arriverà presto.", { lang: "it" })).toBe("Ho chiesto al team di mandare qualcuno. Le scrivo qui appena qualcuno è in viaggio.");
  });

  it("catches work claimed before it started, also by a colleague's first name", () => {
    expect(fix("A colleague is checking the connection.")).toBe("I've asked a colleague from our team to take care of it.");
  });

  it("a colleague pulled in who has not written is not handling it, whatever the job's state", () => {
    const net = new TruthNet({ progress: undefined, playbookId: "noise_at_night" }, { lang: "de" });
    net.setNames(["Lena"], ["Lena"]);
    expect(net.check("Lena aus unserem Team kümmert sich um Ihren Wunsch.")).toBe("Lena aus unserem Team antwortet Ihnen hier.");
    const en = new TruthNet(null, { lang: "en" });
    en.setNames(["Lena"], ["Lena"]);
    expect(en.check("Lena is already looking into your refund.")).toBe("Lena from our team will answer you here.");
    en.setNames(["Lena"], []);
    expect(en.check("Lena is looking into it.")).toBe("Lena is looking into it.");
  });

  it("keeps the rest of the sentence and never drops another sentence", () => {
    expect(truthful("Sorry about that, a colleague is coming with a key, please wait at the door.", { progress: "waiting", playbookId: "locked_out" }).text).toBe(
      "Sorry about that. I've asked the team to send someone with a key. I'll tell you here as soon as someone is on the way. Please wait at the door.",
    );
    expect(fix("A colleague is coming. Please wait inside, a technician is on the way.")).toBe(
      "I've asked the team to send someone. I'll tell you here as soon as someone is on the way. Please wait inside.",
    );
  });

  it("a condition is no claim", () => {
    for (const t of ["I'll tell you here as soon as someone is on the way.", "Ich sage Ihnen hier Bescheid, sobald jemand unterwegs ist.", "Once a colleague is on the way, I'll tell you."]) expect(fix(t)).toBe(t);
  });

  it("never gives a time for a colleague's answer, in any state", () => {
    expect(truthful("Lena from our team will answer you here shortly.", null).text).toBe("Lena from our team will answer you here.");
    expect(truthful("Lena antwortet Ihnen gleich hier.", null).text).toBe("Lena antwortet Ihnen hier.");
  });

  it("the stream gate does not repeat a sentence the message already said", () => {
    const net = new TruthNet(asked);
    expect(net.check("I've asked the team to send someone. ")).toBe("I've asked the team to send someone. ");
    expect(net.check("I've asked the team to send someone. ")).toBe("");
  });
});

describe("money is a person's decision, at once", () => {
  it("the model calls a person in the same turn, with the reason kind; the board says it is a refund", async () => {
    const { s, chat } = withModel([
      { tools: [{ name: "call_colleague", input: { kind: "money", reason: "Anna asks for a refund for last night." } }] },
      { text: "A colleague from our team decides about refunds and will answer you here." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const { text, chunks } = await drain(chat.turn(conv.id, "I want a refund for last night."));
    expect(text).toBe("A colleague from our team decides about refunds and will answer you here.");
    expect(chunks.filter((c) => c.type === "data-activity").map((c) => (c as { data: { label: string } }).data.label)).toContain("Asking a colleague…");
    const c = (await s.cases.latestCaseOf(conv.id))!;
    expect(c.summary).toBe("Refund request");
    expect(await s.tickets.list({ caseId: c.id })).toEqual([expect.objectContaining({ team: "guest_communication", handoverKind: "money", title: "Anna asks for a refund (U1)" })]);
    expect(await notes(s, conv.id)).toEqual(["Fixie added Lena Meyer: Anna asks for a refund for last night."]);
    const view = await board().board({ scope: "all" }, viewer);
    expect(view.needsYou[0]).toMatchObject({ caseId: c.id, needsYou: { reason: "guest_waiting", headline: "Anna Test asks for a refund", handoverKind: "money" } });
  });

  it("during the self-serve steps it pulls a person in and dispatches nothing", async () => {
    const { s, chat } = withModel([{ tools: [{ name: "call_colleague", input: { kind: "money", reason: "Anna asks whether there is a discount." } }] }, { text: "A colleague from our team decides that and will answer you here." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.cases.setStatus(c.id, "self_serve", agent);
    await drain(chat.turn(conv.id, "Is there a discount for this?"));
    const tickets = await s.tickets.list({ caseId: c.id });
    expect(tickets.map((t) => [t.team, t.handoverKind])).toEqual([["guest_communication", "money"]]);
    expect((await s.cases.get(c.id)).status).toBe("self_serve");
  });

  it("inside an open case the stronger reason wins on the hand-over; urgency ranks first", async () => {
    expect(PERSON_CALL_RANK.urgent).toBeGreaterThan(PERSON_CALL_RANK.money);
    expect(PERSON_CALL_RANK.money).toBeGreaterThan(PERSON_CALL_RANK.asked_for_person);
    expect(PERSON_CALL_RANK.asked_for_person).toBeGreaterThan(PERSON_CALL_RANK.needs_answer);
    const conv = await services(orm).conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const s = services(orm);
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    const scope = { conversationId: conv.id, reservationId: "r1" };
    const kind = async () => (await s.tickets.list({ caseId: c.id })).find((t) => t.team === "guest_communication")!;
    await s.workflow.callPerson(scope, { kind: "needs_answer", reason: "Anna asks when the technician comes; there is no time yet." }, agent);
    expect(await kind()).toMatchObject({ handoverKind: "needs_answer", title: "Anna is waiting for an answer (U1)" });
    expect(await notes(s, conv.id)).toContain("Fixie added Lena Meyer: Anna asks when the technician comes; there is no time yet.");
    await s.workflow.callPerson(scope, { kind: "money", reason: "Anna asks for compensation for the cold showers." }, agent);
    expect(await kind()).toMatchObject({ handoverKind: "money", title: "Anna asks for a refund (U1)" });
    expect((await notes(s, conv.id)).at(-1)).toBe("Anna asks for compensation for the cold showers.");
    await s.workflow.callPerson(scope, { kind: "urgent", reason: "Anna says her baby needs a bath now; nobody has accepted the job yet." }, agent);
    expect(await kind()).toMatchObject({ handoverKind: "urgent", title: "Anna says it is urgent (U1)" });
    const again = await s.workflow.callPerson(scope, { kind: "asked_for_person", reason: "Anna asks for a person." }, agent);
    expect(await kind()).toMatchObject({ handoverKind: "urgent" });
    expect(again.alreadyAsked).toBe(true);
    // The board says why a person was called, never "nobody has taken it" from the stored kind. Urgency
    // stays first; the money asked on the way is the second sentence until it is decided.
    expect((await board().board({ scope: "all" }, viewer)).needsYou[0]!.needsYou).toMatchObject({ headline: "Anna Test is waiting for an answer", handoverKind: "urgent", body: expect.stringMatching(/ Also asks for a refund\.$/) });
  });

  it("after a move the question belongs to the moved case: no new case, not 'only chatting'", async () => {
    const { s, chat } = withModel([{ tools: [{ name: "call_colleague", input: { kind: "money", reason: "Anna asks how much money she gets back after the move." } }] }, { text: "A colleague from our team decides this and will answer you here." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await s.conversations.setMode(conv.id, { mode: "agent" }, lena);
    await new Promise((r) => setTimeout(r, 5));
    await drain(chat.turn(conv.id, "How much money do we get back, and when?"));
    expect((await s.cases.list({ conversationId: conv.id })).map((x) => x.id)).toEqual([c.id]);
    expect((await s.tickets.list({ caseId: c.id })).find((t) => t.handoverKind)).toMatchObject({ handoverKind: "money", status: "todo" });
    const view = await board().board({ scope: "all" }, viewer);
    expect(view.needsYou.find((x) => x.caseId === c.id)?.needsYou).toMatchObject({ headline: "Anna Test asks for a refund" });
    expect(view.chatting.map((x) => x.conversationId)).not.toContain(conv.id);
  });

  it("two earlier cases: the move's case takes it, not the latest (a Wi-Fi case fixed after the move)", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const water = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.escalate({ caseId: water.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    await s.relocation.relocate(water.id, { unitId: "u2" }, lena);
    await new Promise((r) => setTimeout(r, 5));
    const wifi = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, agent);
    await s.workflow.resolve({ caseId: wifi.id, guestConfirmed: true }, agent);
    await s.workflow.callPerson({ conversationId: conv.id, reservationId: "r1" }, { kind: "money", reason: "Anna asks for money back for the hot water." }, agent);
    expect((await s.tickets.list({ caseId: water.id })).some((t) => t.handoverKind === "money")).toBe(true);
    expect((await s.tickets.list({ caseId: wifi.id })).some((t) => t.handoverKind)).toBe(false);
  });

  it("several earlier cases and no move: a case of its own, whose first note names them", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    for (const playbookId of ["no_hot_water", "wifi_down"]) {
      const c = await s.cases.open({ conversationId: conv.id, playbookId, summary: playbookId }, agent);
      await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    }
    await s.workflow.callPerson({ conversationId: conv.id, reservationId: "r1" }, { kind: "money", reason: "Anna asks for a refund." }, agent);
    const own = (await s.cases.latestCaseOf(conv.id))!;
    expect(own.summary).toBe("Refund request");
    expect((await notes(s, conv.id))[0]).toBe("Earlier in this stay: No hot water (closed); Wi-Fi not working (closed).");
  });

  it("a refund, then a new problem before anyone answered: the refund still needs you; a colleague's answer closes every hand-over", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const water = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.resolve({ caseId: water.id, guestConfirmed: true }, agent);
    await s.workflow.callPerson({ conversationId: conv.id, reservationId: "r1" }, { kind: "money", reason: "Anna asks for a refund for the cold night." }, agent);
    const wifi = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, agent);
    expect(wifi.id).not.toBe(water.id);
    const view = await board().board({ scope: "all" }, viewer);
    expect(view.needsYou.find((x) => x.caseId === water.id)?.needsYou).toMatchObject({ headline: "Anna Test asks for a refund" });
    // Lena answers in the room: the reaction closes every open hand-over of the conversation.
    const closed = await s.workflow.closeHandover(conv.id, lena);
    expect(closed.map((t) => t.caseId)).toEqual([water.id]);
    expect(await orm.em.fork().count(TicketSchema, { playbookStep: "guest_asked_for_person", status: "todo" })).toBe(0);
  });

  it("the rules concierge does the same: a person now, no amount, no date, the guest's own word once", async () => {
    const { s, chat } = withRules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const { text } = await drain(chat.turn(conv.id, "I want a refund for last night."));
    expect(text).toBe("A colleague from our team decides about a refund, so I can't promise anything myself. Lena from our team will answer you here.");
    const c = (await s.cases.latestCaseOf(conv.id))!;
    expect(await s.tickets.list({ caseId: c.id })).toEqual([expect.objectContaining({ handoverKind: "money" })]);
    expect(await notes(s, conv.id)).toEqual(["Fixie added Lena Meyer: Anna asks for a refund."]);
    const again = await drain(chat.turn(conv.id, "Bekommen wir eine Entschädigung?"));
    expect(again.text).toBe("A colleague from our team already has your question and will answer you here. I can't promise anything myself.");
  });

  it("the rules concierge: compensation for a problem fixed yesterday is money first, no new case and no reset steps", async () => {
    const { s, chat } = withRules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const water = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.resolve({ caseId: water.id, guestConfirmed: true }, agent);
    const { text } = await drain(chat.turn(conv.id, "We had no hot water yesterday, we want compensation."));
    expect(text).toBe("A colleague from our team decides about compensation, so I can't promise anything myself. Lena from our team will answer you here.");
    expect((await s.cases.list({ conversationId: conv.id })).map((x) => x.id)).toEqual([water.id]);
  });

  it("the rules concierge asks a person for 'when?' without a time, as 'waiting for an answer'", async () => {
    const { s, chat } = withRules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    const { text } = await drain(chat.turn(conv.id, "Can someone come this morning? When?"));
    expect(text).toBe("There is no time yet, Anna. Lena from our team will answer you here.");
    expect(await notes(s, conv.id)).toContain("Fixie added Lena Meyer: Anna asks when someone comes; there is no time yet.");
    expect((await s.tickets.list({ caseId: c.id })).find((t) => t.team === "guest_communication")).toMatchObject({ handoverKind: "needs_answer" });
  });

  it("the rules' word lists: no false money, move or when", () => {
    for (const t of ["devolución de las llaves", "Is there a voucher for the gym?"]) expect(PERSON_CALL_WORDS.money.test(t)).toBe(false);
    for (const t of ["No hay devolución del dinero?", "I want a refund", "Können wir eine Erstattung bekommen?"]) expect(PERSON_CALL_WORDS.money.test(t)).toBe(true);
    expect(PERSON_CALL_WORDS.move.test("The noise is from the other apartment.")).toBe(false);
    expect(PERSON_CALL_WORDS.move.test("Can we move to another apartment?")).toBe(true);
  });
});

describe("do what was offered, without a confirmation word", () => {
  it("the rules concierge asks a person in the turn the guest asks to move, and never asks for a 'yes'", async () => {
    const { s, chat } = withRules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "noise_at_night", summary: "Noise" }, agent);
    await s.cases.setStatus(c.id, "self_serve", agent);
    const { text } = await drain(chat.turn(conv.id, "It's still loud... can we move to another room?"));
    expect(text).not.toMatch(/\b(reply|say|type) .?yes/i);
    expect(claimsComing(text)).toBe(false);
    expect(await notes(s, conv.id)).toContain("Fixie added Lena Meyer: Anna asks to move to another apartment.");
    expect((await s.tickets.list({ caseId: c.id })).find((t) => t.team === "guest_communication")).toMatchObject({ handoverKind: "needs_answer" });
  });

  it("the rules concierge does not ask how long after the guest said it, and reads no 'when' in 'third time'", async () => {
    const { s, chat } = withRules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(chat.turn(conv.id, "The neighbours upstairs are so loud, music, I can't sleep."));
    const two = await drain(chat.turn(conv.id, "Upstairs, for an hour now."));
    expect(two.text).not.toContain("How long");
  });
});

describe("no line twice (each change of the work is posted in the chat)", () => {
  it("the rules concierge does not answer with the line the chat's last update already says", async () => {
    const { s, chat } = withRules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    const [job] = (await s.tickets.list({ caseId: c.id })).filter((t) => t.guestFacing);
    await s.tickets.changeStatus(job!.id, { to: "acknowledged" }, tom);
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    const status = (await s.workflow.guestCaseView(c.id)).guestStatus!;
    const last = (await s.conversations.messages(conv.id, { includeInternal: false })).at(-1)!;
    expect(last.text).toContain(status);
    const { text } = await drain(chat.turn(conv.id, "Okay"));
    expect(text).not.toContain(status);
  });
});

describe("short case titles", () => {
  it("a long title from the model is cut to the problem; the details go into the team note", async () => {
    const long = "Washer leaked; floor wet; kids' clothes ruined";
    const { s, chat } = withModel([{ tools: [{ name: "open_case", input: { playbookId: "other", summary: long } }] }, { text: "I'm sorry about the floor." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(chat.turn(conv.id, "The washing machine leaked everywhere"));
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect(c.summary).toBe("Washer leaked");
    expect(await notes(s, conv.id)).toEqual([long]);
  });

  it("caps any summary at six words, at a word, with no small word or end mark at the end", () => {
    expect(shortTitle("The fridge in the kitchen is making a loud buzzing noise all night.")).toBe("Fridge is making loud buzzing noise");
    expect(shortTitle("Washing machine (Bosch Serie 6) leaked onto bathroom floor last night; child's clothes ruined")).toBe("Washing machine leaked onto bathroom floor");
    expect(shortTitle("Hi, so last night the washing machine, it's a Bosch I think, Serie 6, started leaking")).toBe("Washing machine");
    expect(shortTitle("Broken dishwasher, guest wants someone today.")).toBe("Broken dishwasher");
    expect(shortTitle("Die Waschmaschine ist ausgelaufen und das Bad ist nass")).toBe("Waschmaschine ist ausgelaufen");
    expect(shortTitle("세탁기에서 물이 새요, 바닥이 다 젖었어요")).toBe("세탁기에서 물이 새요");
    expect(shortTitle("\u697c\u4e0a\u7684\u90bb\u5c45\u4e00\u76f4\u5728\u653e\u5f88\u5927\u58f0\u7684\u97f3\u4e50").length).toBeLessThanOrEqual(12);
    expect(shortTitle("Priya asks when someone comes")).not.toMatch(/^Priya/);
  });
});

describe("the guest's language", () => {
  it("is clear only when it is: Spanish, a Spanish 'no', a German guest quoting the app", () => {
    expect(clearLanguageOf("No hay agua caliente")).toBe("es");
    expect(clearLanguageOf("No, todavía no funciona")).toBe("es");
    expect(clearLanguageOf('Das Wasser ist kalt, die App sagt "Help is on the way"')).toBeNull();
    expect(detectLanguage('Das Wasser ist kalt, die App sagt "Help is on the way"').lang).toBe("de");
    expect(clearLanguageOf("ok")).toBeNull();
  });
});

describe("team notes say only what is new", () => {
  it("writes the summary once, then one line with the new fact, then nothing", async () => {
    const { s, chat } = withModel([
      { tools: [{ name: "open_case", input: { playbookId: "locked_out", summary: "Locked out" } }] },
      { tools: [{ name: "report_progress", input: { selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false, note: "Anna is locked out at Unit u1, keypad dead after two resets, needs someone with a key." } }] },
      { text: "I've asked the team to send someone with a key. I'll tell you here as soon as someone is on the way." },
      { tools: [{ name: "report_progress", input: { selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false, note: "Anna still locked out at Unit u1; keypad dead after two resets; needs a key." } }] },
      { text: "I'm here with you." },
      { tools: [{ name: "report_progress", input: { selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false, note: "Anna still locked out at Unit u1, keypad dead, phone at 8%, asks to hurry." } }] },
      { text: "I've told the team." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(chat.turn(conv.id, "Ich bin ausgesperrt, das Tastenfeld geht nicht"));
    await drain(chat.turn(conv.id, "Ich stehe immer noch vor der Tür"));
    await drain(chat.turn(conv.id, "Mein Akku ist bei 8%, bitte schnell"));
    expect(await notes(s, conv.id)).toEqual([
      "Anna is locked out at Unit u1, keypad dead after two resets, needs someone with a key. Guest writes in German.",
      "Anna still locked out at Unit u1, keypad dead, phone at 8%, asks to hurry.",
    ]);
  });

  it("drops a note only when it says nothing new; one new word is new; danger and health always stay", () => {
    const first = "Anna is locked out at Unit u1, keypad dead after two resets, needs someone with a key.";
    expect(newFactsOnly("Still locked out at Unit u1, keypad dead, needs a key.", [first])).toBeNull();
    expect(newFactsOnly("Now there is a burning smell.", ["Boiler broken, no hot water."])).toBe("Now there is a burning smell.");
    expect(newFactsOnly("Guest is pregnant.", [first])).toBe("Guest is pregnant.");
    expect(newFactsOnly("The boiler display shows F28.", ["Boiler broken, no hot water."])).toBe("The boiler display shows F28.");
    expect(newFactsOnly("Smoke from the boiler.", ["Smoke from the boiler."])).toBe("Smoke from the boiler.");
    expect(newFactsOnly("Router (FRITZ!Box) light now blinking orange after restart, still no internet.", ["Wi-Fi down (FRITZ!Box 7590); guest restarted the router, still no connection."])).toBe(
      "Router (FRITZ!Box) light now blinking orange after restart, still no internet.",
    );
  });
});
