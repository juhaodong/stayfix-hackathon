/**
 * Finishing the guest's language.
 * 1. "That worked / Still not working" follow a recorded fact (the concierge gave the steps), never the words.
 * 2. A colleague's reply translated on their click, their English kept beside it.
 * 3. A rule line with the guest's data (the move): a template with values, every value back byte for byte.
 * 4. The translator's values are masked, the wait is long enough for a first translation, the cache is warm.
 * Every scripted translator answers by the sentence in its prompt, never by the order of calls.
 */
import { CODE_SLOT, fillCodeSlots, stayCodesOf } from "../src/domain/code-slots.js";
import { setSecret } from "../src/domain/access-codes.js";
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import type { UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService, NUMBERED_LIST } from "../src/chat/chat.service.js";
import { filledValuesIn, fixedConfirmAnswers, fixedGuestLines } from "../src/domain/case-workflow.service.js";
import { chooseTranslateModel, env } from "../src/env.js";
import { MessageSchema, TeamSchema, TranslationSchema, UnitSchema } from "../src/entities/index.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { StreamService } from "../src/stream/stream.service.js";
import { GuestDelivery } from "../src/translate/guest-delivery.js";
import { TranslationReaction } from "../src/translate/translation.reaction.js";
import { TranslationWarmer } from "../src/translate/translation-warmer.js";
import { CACHE_VERSION, maskNumbers, maskValues, plausible, refusedSentences, TranslationService, translationKey, unmaskNumbers } from "../src/translate/translation.service.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf, legacyUnit } from "./db.js";
import { askedToTranslate, scriptedModel } from "./mock-model.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const guest: Actor = { type: "guest" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const marta: Actor = { type: "staff", staffId: "marta", name: "Marta Klein" };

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [] });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_l", kind: "property_management", name: "Local Ops Berlin", city: "Berlin", people: [{ id: "marta", name: "Marta Klein" }] });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Vaillant ecoTEC plus", selfHelpSteps: ["Open the cupboard left of the sink.", "Press the flame button for 3 seconds."] }]);
  await em.flush();
});

const asked = askedToTranslate;
const GERMAN: Record<string, string> = {
  "A colleague has taken this on. I'll tell you here when they are on the way with a key.": "Jemand aus unserem Team hat das übernommen. Ich sage Ihnen hier Bescheid, wenn die Person mit einem Schlüssel unterwegs ist.",
  "They'll be with you around [[A]]. I'll stay here with you.": "Sie sind gegen [[A]] bei Ihnen. Ich bleibe hier bei Ihnen.",
  "Are you inside now?": "Sind Sie jetzt drinnen?",
  "The time we gave you no longer holds. I'll write to you here when there is a new one.": "Die genannte Zeit gilt nicht mehr. Ich melde mich hier, sobald es eine neue gibt.",
};
/** A German translator: the known lines, else a German sentence that keeps every placeholder. */
const toGerman = (prompt: unknown) => {
  const { text } = asked(prompt);
  return GERMAN[text] ?? `Wir kümmern uns darum und melden uns hier bei Ihnen. ${(text.match(/\[\[[A-Z]\]\]/g) ?? []).join(" ")}`.trim();
};

function setup(steps: Parameters<typeof scriptedModel>[0] | null) {
  const s = services(orm);
  const mock = steps ? scriptedModel(steps) : null;
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, mock?.model);
  const translations = new TranslationService(orm.em, agents);
  const delivery = new GuestDelivery(orm.em, translations, s.conversations, s.workflow);
  const reaction = new TranslationReaction(orm.em, translations, s.conversations, delivery);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations, delivery);
  const chat = new ChatService(agents, s.conversations, streams);
  return { s, agents, translations, delivery, reaction, streams, chat, prompts: mock?.prompts ?? [] };
}
const drain = async (stream: ReadableStream<UIMessageChunk>) => {
  let text = "";
  for await (const c of stream as unknown as AsyncIterable<UIMessageChunk>) if (c.type === "text-delta") text += c.delta;
  return text;
};
const cached = async () => orm.em.fork().count(TranslationSchema, {});
const gate = () => {
  let open!: () => void;
  const closed = new Promise<void>((r) => (open = r));
  return { closed, open };
};

describe("1. quick replies under steps follow the fact, not the words", () => {
  const openAndSteps = { tools: [{ name: "open_case", input: { playbookId: "no_hot_water", summary: "No hot water" } }, { name: "give_steps", input: {} }] };

  it("a model that rewords every step, in English: the chips appear under the steps", async () => {
    const { s, chat, streams } = setup([openAndSteps, { text: "Sorry about the cold shower!\n1. Find the cupboard beside the sink and open it.\n2. Hold the button with the flame for a few seconds.\nTell me if that helped." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(chat.turn(conv.id, "There is no hot water in the shower", []));
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect((await s.workflow.guestCaseView(c.id)).tryingSteps).toBe(true);
    expect(await streams.chipsOffered(conv.id)).toEqual(["worked", "not_working", "person"]);
  });

  it("in German: the same, and the guest's answer ends it", async () => {
    const { s, chat, streams } = setup([openAndSteps, { text: "Das tut mir leid!\n1. Öffnen Sie den Schrank links neben der Spüle.\n2. Halten Sie die Flammentaste drei Sekunden gedrückt.\nSagen Sie mir, ob es geklappt hat." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(chat.turn(conv.id, "In der Dusche gibt es kein warmes Wasser", []));
    expect(await streams.chipsOffered(conv.id)).toEqual(["worked", "not_working", "person"]);
    const c = (await s.cases.openCaseOf(conv.id))!;
    await s.conversations.post(conv.id, { role: "guest", text: "Moment, ich schaue nach", audience: "everyone" }, guest);
    expect((await s.workflow.guestCaseView(c.id)).tryingSteps).toBe(false);
  });

  it("a turn that only asks a question records nothing, with or without the tool", async () => {
    const question = setup([openAndSteps, { text: "Does the boiler's display show an error code?" }]);
    const conv = await question.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(question.chat.turn(conv.id, "There is no hot water in the shower", []));
    const c = (await question.s.cases.openCaseOf(conv.id))!;
    expect((await question.s.workflow.guestCaseView(c.id)).tryingSteps).toBe(false);
    expect(await question.streams.chipsOffered(conv.id)).not.toContain("worked");

    await resetDb(orm);
    // A numbered list without the tool (two questions numbered) records nothing either.
    const listed = setup([{ tools: [openAndSteps.tools[0]!] }, { text: "Two questions first:\n1. Is the display on?\n2. Which number does the pressure gauge show?" }]);
    const conv2 = await listed.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(listed.chat.turn(conv2.id, "There is no hot water in the shower", []));
    const c2 = (await listed.s.cases.openCaseOf(conv2.id))!;
    expect((await listed.s.workflow.guestCaseView(c2.id)).tryingSteps).toBe(false);
  });

  it("a colleague writing ends it", async () => {
    const { s, chat } = setup([openAndSteps, { text: "Let's try this:\n1. Open the cupboard.\n2. Press the flame button.\nDid it work?" }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(chat.turn(conv.id, "There is no hot water in the shower", []));
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect((await s.workflow.guestCaseView(c.id)).tryingSteps).toBe(true);
    await s.conversations.post(conv.id, { role: "staff", text: "Hi, I'm Lena, I'm looking at this now.", audience: "everyone" }, lena);
    expect((await s.workflow.guestCaseView(c.id)).tryingSteps).toBe(false);
  });

  it("a German guest's chips: read by their meaning, the steps' chips appear, and they escalate or resolve", async () => {
    const steps = { text: "Das tut mir leid!\n1. Öffnen Sie den Schrank links neben der Spüle.\n2. Halten Sie die Flammentaste drei Sekunden gedrückt.\nSagen Sie mir, ob es geklappt hat." };
    const { s, chat, streams, prompts } = setup([
      openAndSteps,
      steps,
      { tools: [{ name: "report_progress", input: { selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false } }] },
      { text: "Das tut mir leid. Ich habe es an unser Team weitergegeben." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(chat.turn(conv.id, "Es gibt kein warmes Wasser", [], "start_hot_water"));
    expect(JSON.stringify(prompts[0])).toContain("There's no hot water");
    expect(await streams.chipsOffered(conv.id)).toEqual(["worked", "not_working", "person"]);
    await drain(chat.turn(conv.id, "Geht immer noch nicht", [], "not_working"));
    expect(JSON.stringify(prompts[2])).toContain("Still not working");
    expect((await s.cases.openCaseOf(conv.id))?.status).toBe("escalated");

    await resetDb(orm);
    const again = setup([openAndSteps, steps, { tools: [{ name: "confirm_fixed", input: {} }] }, { text: "Wunderbar, das freut mich!" }]);
    const conv2 = await again.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(again.chat.turn(conv2.id, "Es gibt kein warmes Wasser", [], "start_hot_water"));
    await drain(again.chat.turn(conv2.id, "Das hat geklappt", [], "worked"));
    expect(JSON.stringify(again.prompts[2])).toContain("That worked, it works now");
    expect((await again.s.cases.latestCaseOf(conv2.id))?.status).toBe("resolved");
  });
});

describe("4. the translator: numbers masked, a wait long enough for a first translation", () => {
  it("a short Italian or Spanish sentence is not refused for a guessed language; clear English is", () => {
    expect(plausible("A colleague is on it. I'll write to you here when they are on the way.", "Un collega se ne sta occupando. Le scriverò qui quando sarà in arrivo.", "it")).toBe(true);
    expect(plausible("They'll be with you around [[A]].", "Sarà da lei verso le [[A]].", "it")).toBe(true);
    expect(plausible("Yes, it works", "Sí, funciona", "es")).toBe(true);
    expect(plausible("Garage Mittersteig 26-28, aperto 24 ore su 24.", "Garage Mittersteig 26-28, open 24 hours a day.", "en")).toBe(true);
    expect(plausible("Garage Mittersteig 26-28, aperto 24 ore su 24.", "Garage Mittersteig 26-29, open 24 hours a day.", "en")).toBe(false);
    expect(plausible("Are you inside now? Tell me here.", "Are you inside now? Please tell me here.", "it")).toBe(false);
  });

  it("masks every number; the numbers come back, each placeholder exactly once", () => {
    expect(maskNumbers("They'll be with you around 14:25, apartment 203.")).toMatchObject({ masked: "They'll be with you around [[A]], apartment [[B]].", values: ["14:25", "203"] });
    expect(unmaskNumbers("Sie sind gegen [[A]] bei Ihnen, Wohnung [[B]].", ["14:25", "203"])).toBe("Sie sind gegen 14:25 bei Ihnen, Wohnung 203.");
    expect(unmaskNumbers("Sie sind bald bei Ihnen.", ["14:25"])).toBeNull();
    expect(unmaskNumbers("Gegen [[A]] oder [[A]].", ["14:25"])).toBeNull();
  });

  it("two times are one translation: the second guest waits for nothing", async () => {
    const { translations } = setup([{ text: toGerman }]);
    expect(await translations.fixed("They'll be with you around 14:25. I'll stay here with you.", "de")).toBe("Sie sind gegen 14:25 bei Ihnen. Ich bleibe hier bei Ihnen.");
    expect(await translations.fixed("They'll be with you around 16:10. I'll stay here with you.", "de")).toBe("Sie sind gegen 16:10 bei Ihnen. Ich bleibe hier bei Ihnen.");
    expect(translations.calls).toBe(1);
    expect(await cached()).toBe(1);
  });

  it("a translation that drops or adds a number's placeholder is refused", async () => {
    const { translations } = setup([{ text: "Sie sind bald bei Ihnen. Ich bleibe hier bei Ihnen." }]);
    expect(await translations.fixed("They'll be with you around 14:25. I'll stay here with you.", "de")).toBeNull();
    // Kept as refused (never asked again), with nothing a guest is shown.
    const rows = await orm.em.fork().find(TranslationSchema, {});
    expect(rows.map((r) => r.refused)).toEqual([true]);
    expect(await translations.fixed("They'll be with you around 16:10. I'll stay here with you.", "de")).toBeNull();
    // Asked once more for the final version only, then kept as refused.
    expect(translations.calls).toBe(2);
  });

  it("a refused answer is asked once more for the final version only; a good second answer is kept, no refusal", async () => {
    const corrected = "Ein Techniker ist gegen [[A]] da.\n\nWait, the rule says: Jemand aus unserem Technikteam ist gegen [[A]] bei Ihnen.";
    const { translations, prompts } = setup([{ text: corrected }, { text: "Jemand aus unserem Technikteam ist gegen [[A]] bei Ihnen." }]);
    expect(await translations.fixed("The technician will be with you around 14:25.", "de")).toBe("Jemand aus unserem Technikteam ist gegen 14:25 bei Ihnen.");
    expect(translations.calls).toBe(2);
    expect(JSON.stringify(prompts[1])).toContain("Write only the final translation, once.");
    expect(JSON.stringify(prompts[0])).not.toContain("Write only the final translation, once.");
    expect(await refusedSentences(orm.em.fork())).toEqual([]);
  });

  /** A German guest locked out, the job taken with a time, given back, taken again, done: the withdrawn time's system line and the confirm question. */
  async function lockoutDone(x: ReturnType<typeof setup>) {
    const { s } = x;
    const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "Ich komme nicht in die Wohnung, das Tastenfeld reagiert nicht", audience: "everyone" }, guest);
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "locked_out", summary: "Keypad dead" }, concierge);
    const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
    await settle();
    const visit = tickets.find((t) => t.guestFacing)!;
    // Taking a job: taking and accepting in one change.
    await s.tickets.take(visit.id, { assignee: "Marta Klein" }, marta);
    await settle();
    await s.tickets.setEta(visit.id, { eta: new Date(Date.now() + 25 * 60_000).toISOString() }, marta);
    await settle();
    await s.tickets.assign(visit.id, { assignee: null }, marta);
    await settle();
    await s.tickets.take(visit.id, { assignee: "Marta Klein" }, marta);
    await settle();
    await s.tickets.changeStatus(visit.id, { to: "done" }, marta);
    await settle();
    return { conv, c };
  }

  it("a translator slower than the old 3 s but answering within the wait: the German guest's system line, question and status line are German", async () => {
    const g = gate();
    const x = setup([{ text: toGerman, gate: g.closed }]);
    const { s, delivery, streams, prompts } = x;
    const { conv, c } = await lockoutDone(x);
    const updates = (await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.kind === "update" || m.text === "Are you inside now?");
    expect(updates.map((m) => [m.role, m.text])).toEqual([
      ["system", "The time we gave you no longer holds. I'll write to you here when there is a new one."],
      ["agent", "Are you inside now?"],
    ]);
    // The stream delivers each when it is said; each waits (up to 6 s) while the translator has not answered.
    const delivering = Promise.all(updates.map((m) => delivery.deliverMessage(m.id)));
    await vi.waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(2));
    g.open();
    await delivering;
    await delivery.deliverStatus(c.id);
    const snap = await streams.guestSnapshot(conv.id);
    const shown = updates.map((u) => snap.messages.find((m) => m.id === u.id)!.text);
    expect(shown).toEqual(["Die genannte Zeit gilt nicht mehr. Ich melde mich hier, sobald es eine neue gibt.", "Sind Sie jetzt drinnen?"]);
    expect(snap.case?.guestStatus).toBe("Sind Sie jetzt drinnen?");
  });

  it("a translator that hangs: English goes out after the wait; a cached sentence still goes out in German, pause or not", async () => {
    const g = gate();
    const { s, delivery, translations } = setup([{ text: toGerman, gate: g.closed }]);
    delivery.waitMs = 20;
    const known = maskNumbers("Are you inside now?").masked;
    await orm.em.fork().getConnection().execute(`insert into "translation" ("id", "lang", "source", "text", "created_at") values (?, 'de', ?, ?, now())`, [translations["key"](known, "de"), known, "Sind Sie jetzt drinnen?"]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "Ich komme nicht in die Wohnung, das Tastenfeld reagiert nicht", audience: "everyone" }, guest);
    const first = await s.conversations.post(conv.id, { role: "agent", text: "A colleague has taken this on. I'll tell you here when they are on the way with a key.", audience: "everyone", kind: "update" }, concierge);
    await delivery.deliverMessage(first.id);
    const later = await s.conversations.post(conv.id, { role: "agent", text: "Are you inside now?", audience: "everyone", ruleLine: true }, concierge);
    await delivery.deliverMessage(later.id);
    const msgs = await s.conversations.messages(conv.id, { includeInternal: true });
    expect(msgs.find((m) => m.id === first.id)!.guestText).toBeUndefined();
    expect(msgs.find((m) => m.id === later.id)!.guestText).toBe("Sind Sie jetzt drinnen?");
    // Let the hanging translation finish before the next test: its late write must not land there.
    g.open();
    await vi.waitFor(() => expect(translations["inflight"].size).toBe(0));
  });

  it("the confirm answers are translated with the question as it was asked (\"Yes, I'm in\": inside, not taking part)", async () => {
    const x = setup([{ text: toGerman }]);
    const { c } = await lockoutDone(x);
    await x.delivery.deliverStatus(c.id);
    // Found by the sentence asked (the translator's own instruction quotes "Yes, I'm in" as an example).
    const ask = (sentence: string) => JSON.stringify(x.prompts.find((p) => asked(p).text === sentence));
    expect(ask("Yes, I'm in")).toContain("answer to this question (translate only the answer): Are you inside now?");
    expect(ask("Are you inside now?")).not.toContain("answer to this question");
  });

  it("the start-up warm-up: only lines that go through fixed(), numbers masked, the answers with their questions", () => {
    const lines = fixedGuestLines();
    expect(lines).toContain("They'll be with you around 12:00. I'll stay here with you.");
    expect(lines).toContain("Are you inside now?");
    // Only inside Fixie's own replies: not warmed.
    expect(lines).not.toContain("I'm sorry you're stuck outside. Let's get you in.");
    expect(lines.some((l) => /\{[\w.]+\}/.test(l))).toBe(false);
    expect(new Set(lines.map((l) => maskNumbers(l).masked)).size).toBe(lines.length);
    expect(fixedConfirmAnswers()).toContainEqual({ text: "Yes, I'm in", context: "Are you inside now?" });
  });

  it("the warm-up stops at the first provider failure, remembers nothing as failed; a refusal is kept across restarts", async () => {
    const failing = setup([{ fail: "429 rate limited" }]);
    const r = await new TranslationWarmer(failing.translations).warm();
    expect(r.stopped).toMatch(/rate limited/);
    expect(r.calls).toBeLessThanOrEqual(4);
    // A guest's real line right after: asked, not silenced by the warm-up's failure.
    const calls = failing.translations.calls;
    await failing.translations.fixed("Are you inside now?", "de");
    expect(failing.translations.calls).toBe(calls + 1);

    const refusing = setup([{ text: "Are you inside now? Please tell me here." }]);
    expect(await refusing.translations.fixed("Are you inside now? Tell me here.", "de")).toBeNull();
    const restarted = setup([{ text: "Sind Sie jetzt drinnen? Sagen Sie es mir hier." }]);
    expect(await restarted.translations.fixed("Are you inside now? Tell me here.", "de")).toBeNull();
    expect(restarted.translations.calls).toBe(0);
  });

  it("the translator is available only when its own provider has its key", () => {
    expect(env.providerHasKey("nosuchprovider/model-1")).toBe(false);
    expect(setup([{ text: "x" }]).translations.available).toBe(true);
  });
});

describe("3. a rule line with values: the move", () => {
  const PHRASES: Record<string, [string, string][]> = {
    German: [
      ["we've moved you to a free apartment for the rest of your stay:", "wir haben Sie für den Rest Ihres Aufenthalts in eine freie Wohnung verlegt:"],
      [", floor ", ", Etage "],
      ["Getting in: Key box ", "So kommen Sie hinein: Schlüsselbox "],
      [" by the door. Type the code.", " neben der Tür. Geben Sie den Code ein."],
      ["Wi-Fi: ", "WLAN: "],
    ],
    Spanish: [
      ["we've moved you to a free apartment for the rest of your stay:", "le hemos trasladado a un apartamento libre para el resto de su estancia:"],
      [", floor ", ", planta "],
      ["Getting in: Key box ", "Para entrar: caja de llaves "],
      [" by the door. Type the code.", " junto a la puerta. Introduzca el código."],
      ["Wi-Fi: ", "Wifi: "],
    ],
  };
  /** Translates by phrase, keeping every placeholder where it is. */
  const byPhrase = (prompt: unknown) => {
    const { text, to } = asked(prompt);
    return (PHRASES[to] ?? []).reduce((t, [en, other]) => t.split(en).join(other), text);
  };

  for (const [lang, said] of [
    ["de", "Es gibt kein warmes Wasser in der Dusche"],
    ["es", "No hay agua caliente en la ducha"],
  ] as const) {
    it(`in ${lang}: every value byte for byte (a password with letters, a network, a key box), cached without them; the note after, as written`, async () => {
      const em = orm.em.fork();
      const u2 = await em.findOneOrFail(UnitSchema, "u2");
      Object.assign(u2, { profile: { ...u2.profile, wifiDetails: { ssid: "Stay-U2", password: null, routerLocation: null, instructions: null } }, accessInfo: legacyUnit({ id: "u2", access: { instructions: "Key box A3 by the door. Type the code." } }).accessInfo });
      await setSecret(em, { unitId: "u2", which: "wifi", secret: "SunnyFlat!", by: "test" });
      await setSecret(em, { unitId: "u2", which: "door", secret: "4711", by: "test" });
      await em.flush();
      const { s, delivery, translations } = setup([{ text: byPhrase }]);
      const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
      await s.conversations.post(conv.id, { role: "guest", text: said, audience: "everyone" }, guest);
      const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
      await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
      await s.relocation.relocate(c.id, { unitId: "u2", note: "I'll bring you a taxi voucher." }, lena);
      const staffMsgs = (await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role === "staff");
      // The address first, then the colleague's own note (never the same millisecond).
      expect(staffMsgs.map((m) => (m.text.includes("we've moved you") ? "move" : m.text))).toEqual(["move", "I'll bring you a taxi voucher."]);
      const move = staffMsgs[0]!;
      await delivery.deliverMessage(move.id);
      await delivery.deliverMessage(staffMsgs[1]!.id);
      const after = await s.conversations.messages(conv.id, { includeInternal: true });
      const shown = after.find((m) => m.id === move.id)!.guestText!;
      expect(shown).toBeTruthy();
      // The codes travel as their slots; the guest's copy is filled when it is read.
      for (const v of [CODE_SLOT.wifi, "Stay-U2", "A3", CODE_SLOT.door, "Anna"]) expect(shown, v).toContain(v);
      const filled = fillCodeSlots(shown, await stayCodesOf(orm.em.fork(), conv.id));
      for (const v of ["SunnyFlat!", "4711"]) expect(filled, v).toContain(v);
      expect(shown).not.toContain("we've moved you");
      expect(after.find((m) => m.id === staffMsgs[1]!.id)!.guestText).toBeUndefined();
      // The cached sentence is the template: no name, no code, no password.
      const rows = await orm.em.fork().find(TranslationSchema, {});
      expect(rows).toHaveLength(1);
      for (const v of ["SunnyFlat!", "Stay-U2", "4711", "Anna"]) expect(rows[0]!.source).not.toContain(v);
      expect(translations.calls).toBe(1);
    });
  }

  it("a building notice is a paper a person approved: it goes out as written", async () => {
    const { s, delivery, translations } = setup([{ text: "Hinweis für das Gebäude: Der Aufzug ist bis 18:00 außer Betrieb." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "Es gibt kein warmes Wasser in der Dusche", audience: "everyone" }, guest);
    const notice = await s.conversations.post(conv.id, { role: "system", text: "Notice for the building: the lift is out of order until 18:00.", audience: "everyone" }, concierge);
    await delivery.deliverMessage(notice.id);
    expect((await orm.em.fork().findOneOrFail(MessageSchema, notice.id)).guestText).toBeNull();
    expect(translations.calls).toBe(0);
  });
});

describe("9. a guest line's filled values are masked", () => {
  it("collects the apartment's code and name, never the role's words or a default", () => {
    const vars = { unit: { code: "BER-MIT-101", name: "Sunny loft" }, guest: { name: "the team" }, role: "The technician", appliance: { model: "unknown model" } };
    expect(filledValuesIn("The technician comes to BER-MIT-101 (Sunny loft) around 14:25.", vars)).toEqual(["BER-MIT-101", "Sunny loft"]);
    const m = maskValues("The technician comes to BER-MIT-101 (Sunny loft) around 14:25.", ["BER-MIT-101", "Sunny loft"]);
    expect(m.masked).toBe("The technician comes to [[A]] ([[B]]) around [[C]].");
    expect(unmaskNumbers("Die Fachkraft kommt gegen [[C]] zu [[A]] ([[B]]).", m.values)).toBe("Die Fachkraft kommt gegen 14:25 zu BER-MIT-101 (Sunny loft).");
  });
});

describe("10. a numbered list in any form", () => {
  it("knows the forms a model writes, never a clock time or a question", () => {
    for (const t of ["Try this:\n1. Open", "① Öffnen", "1️⃣ Open", "1: Open", "Schritt 1: Öffnen", "Step 1 – open"]) expect(NUMBERED_LIST.test(t), t).toBe(true);
    for (const t of ["Is the display on?", "1:30 is fine?", "10 minutes"]) expect(NUMBERED_LIST.test(t), t).toBe(false);
  });
});

describe("2. a colleague's reply, translated on their click", () => {
  it("translates into the guest's language, keeps their English beside it, no second call, nothing cached", async () => {
    const { s, translations, reaction } = setup([{ text: "Ich bin in 10 Minuten bei Ihnen und bringe einen Ersatzschlüssel mit." }]);
    const ctrl = new ConversationsController(s.conversations, s.workflow, translations);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "Ich komme nicht in die Wohnung, bitte helfen Sie mir", audience: "everyone" }, guest);
    const out = await ctrl.translate(conv.id, { text: "I'll be with you in 10 minutes and bring a spare key." }, lena);
    expect(out).toEqual({ text: "Ich bin in 10 Minuten bei Ihnen und bringe einen Ersatzschlüssel mit.", lang: "de" });
    const sent = await ctrl.post(conv.id, { text: out.text, audience: "everyone", english: { text: "I'll be with you in 10 minutes and bring a spare key.", lang: "de" } }, lena);
    const events: DomainEvent[] = [{ id: "e", at: new Date().toISOString(), actor: lena, type: "message.received", conversationId: conv.id, messageId: sent.id, role: "staff", audience: "everyone" } as DomainEvent];
    for (const e of events) await reaction.handle(e);
    const stored = (await s.conversations.messages(conv.id, { includeInternal: true })).find((m) => m.id === sent.id)!;
    expect(stored).toMatchObject({ text: "Ich bin in 10 Minuten bei Ihnen und bringe einen Ersatzschlüssel mit.", lang: "de", textEn: "I'll be with you in 10 minutes and bring a spare key." });
    expect(translations.calls).toBe(1);
    expect(await cached()).toBe(0);
  });

  it("staff only, a guest who reads English gets none, a failure says so and changes nothing", async () => {
    const { s, translations } = setup([{ text: "Ich bin bald da." }]);
    const ctrl = new ConversationsController(s.conversations, s.workflow, translations);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "The door code does not work, I'm standing outside", audience: "everyone" }, guest);
    await expect(ctrl.translate(conv.id, { text: "I'll be there soon." }, lena)).rejects.toThrow(/reads English/);
    await s.conversations.post(conv.id, { role: "guest", text: "Ich komme nicht in die Wohnung, bitte helfen Sie mir", audience: "everyone" }, guest);
    await expect(ctrl.translate(conv.id, { text: "I'll be there soon." }, guest)).rejects.toThrow(/Only a colleague/);
    // The model drops the 10: refused, the colleague's words stay.
    await expect(ctrl.translate(conv.id, { text: "I'll be there in 10 minutes." }, lena)).rejects.toThrow(/Could not translate/);
  });
});

describe("6. no translator, no translate action", () => {
  it("the room says whether a reply can be translated: with a translator yes, without (the offline demo) no", async () => {
    const withModel = setup([{ text: "x" }]);
    const conv = await withModel.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await withModel.s.conversations.post(conv.id, { role: "guest", text: "Ich komme nicht in die Wohnung, bitte helfen Sie mir", audience: "everyone" }, guest);
    expect((await new ConversationsController(withModel.s.conversations, withModel.s.workflow, withModel.translations).get(conv.id)).replyTranslation).toBe(true);
    const offline = setup(null);
    expect((await new ConversationsController(offline.s.conversations, offline.s.workflow, offline.translations).get(conv.id)).replyTranslation).toBeUndefined();
  });
});

describe("values, faithful translation, refusals and the model", () => {
  describe("1. a value that appears twice, a short value inside a longer number", () => {
    it("each occurrence has its own placeholder and comes back; the same value twice is not refused", () => {
      const m = maskValues("Door code 4711, then 4711 again.", ["4711"]);
      expect(m).toMatchObject({ masked: "Door code [[A]], then [[B]] again.", values: ["4711", "4711"], complete: true });
      expect(unmaskNumbers("Türcode [[A]], dann noch einmal [[B]].", m.values)).toBe("Türcode 4711, dann noch einmal 4711.");
      expect(unmaskNumbers("Türcode [[A]], dann [[A]].", m.values)).toBeNull();
    });

    it("a known value is replaced only where it stands whole: \"3\" is not taken out of \"13\" or \"A3\"", () => {
      const m = maskValues("Floor 13, floor 3, key box A3.", ["3"]);
      // Known values take the first placeholders, then the other numbers.
      expect(m.values).toEqual(["3", "13", "3"]);
      expect(m.masked).toBe("Floor [[B]], floor [[A]], key box A[[C]].");
      expect(unmaskNumbers(m.masked, m.values)).toBe("Floor 13, floor 3, key box A3.");
    });

    it("the floor and an instruction with the same digit", () => {
      const m = maskValues("Key box on floor 3. The apartment is on floor 3.", ["3"]);
      expect(m.values).toEqual(["3", "3"]);
      expect(m.masked).toBe("Key box on floor [[A]]. The apartment is on floor [[B]].");
    });

    it("a name, then a number of the same text; longest first", () => {
      const m = maskValues("Stay-BER-KRZ-204 is BER-KRZ-204, room 204.", ["BER-KRZ-204", "Stay-BER-KRZ-204"]);
      expect(m.values).toEqual(["Stay-BER-KRZ-204", "BER-KRZ-204", "204"]);
    });

    it("the move into an apartment whose instructions repeat a number: written in German, every value intact, never refused", async () => {
      const em = orm.em.fork();
      const u2 = await em.findOneOrFail(UnitSchema, "u2");
      u2.floor = 3;
      Object.assign(u2, { profile: { ...u2.profile, wifiDetails: { ssid: "Stay-U2", password: null, routerLocation: null, instructions: null } }, accessInfo: legacyUnit({ id: "u2", access: { instructions: "Key box on floor 3, A3 by the door. Code 4711, again 4711." } }).accessInfo });
      await setSecret(em, { unitId: "u2", which: "wifi", secret: "Sunny13Flat", by: "test" });
      await setSecret(em, { unitId: "u2", which: "door", secret: "4711", by: "test" });
      await em.flush();
      const PH: [string, string][] = [
        ["we've moved you to a free apartment for the rest of your stay:", "wir haben Sie für den Rest Ihres Aufenthalts in eine freie Wohnung verlegt:"],
        [", floor ", ", Etage "],
        ["Getting in: Key box on floor ", "So kommen Sie hinein: Schlüsselbox auf Etage "],
        [" by the door. Code ", " neben der Tür. Code "],
        [", again ", ", noch einmal "],
        ["Code:", "Code:"],
        ["Wi-Fi: ", "WLAN: "],
      ];
      const byPhrase = (prompt: unknown) => PH.reduce((t, [en, de]) => t.split(en).join(de), asked(prompt).text);
      const { s, delivery, translations } = setup([{ text: byPhrase }]);
      const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
      await s.conversations.post(conv.id, { role: "guest", text: "Es gibt kein warmes Wasser in der Dusche", audience: "everyone" }, guest);
      const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
      await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
      await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
      const move = (await s.conversations.messages(conv.id, { includeInternal: false })).find((m) => m.text.includes("we've moved you"))!;
      await delivery.deliverMessage(move.id);
      const shown = (await s.conversations.messages(conv.id, { includeInternal: true })).find((m) => m.id === move.id)!.guestText!;
      expect(shown).toBeTruthy();
      expect(shown).toContain("wir haben Sie");
      for (const v of ["Anna", "Unit u2", "Stay-U2", CODE_SLOT.wifi, "A3", "Etage 3"]) expect(shown, v).toContain(v);
      const filled = fillCodeSlots(shown, await stayCodesOf(orm.em.fork(), conv.id));
      expect(filled).toContain("Sunny13Flat");
      expect(filled.split("4711").length - 1).toBe(3);
      const rows = await orm.em.fork().find(TranslationSchema, {});
      expect(rows.map((r) => r.refused)).toEqual([false]);
      expect(translations.calls).toBe(1);
      // A second guest moved there reads German too, without a call.
      const stored = await orm.em.fork().findOneOrFail(MessageSchema, move.id);
      expect(await translations.peek(stored.text, "de", { values: stored.filledValues ?? [] })).toBe(shown);
    });
  });

  describe("2. a person's own words are translated faithfully; only a fixed sentence is neutral", () => {
    it("fixed() asks the fixed-sentence translator, once() the faithful one", async () => {
      const { translations, prompts } = setup([{ text: "Jemand aus unserem Team ist bald bei Ihnen. Ich bleibe hier." }, { text: "Er kommt in zehn Minuten." }]);
      await translations.fixed("They will be with you soon. I'll stay here.", "de");
      await translations.once("He is coming in ten minutes.", "de");
      const system = (p: unknown) => JSON.stringify(p).replace(/\\n\s*/g, " ");
      expect(system(prompts[0])).toContain("jemand aus unserem Team");
      expect(system(prompts[0])).toContain("never chooses anyone's gender");
      expect(system(prompts[1])).not.toContain("jemand aus unserem Team");
      expect(system(prompts[1])).toContain("stay");
      expect(system(prompts[1])).not.toContain("never chooses anyone's gender");
    });
  });

  describe("3. the translator's instruction says what to write", () => {
    it("the forms of the target language only, no list of forbidden words, placeholders are values, one final answer", async () => {
      const { translations, prompts } = setup([{ text: "Jemand aus unserem Team ist bald bei Ihnen. Ich bleibe hier." }, { text: "Quelqu'un de notre équipe sera bientôt chez vous. Je reste ici." }]);
      await translations.fixed("They will be with you soon. I'll stay here.", "de");
      await translations.fixed("They will be with you soon. I'll stay here.", "fr");
      const [de, fr] = prompts.map((p) => JSON.stringify(p).replace(/\\n\s*/g, " "));
      for (const form of ["jemand aus unserem Team", "jemand aus unserem Technikteam", "sobald sich jemand auf den Weg macht"]) expect(de, form).toContain(form);
      expect(de).not.toContain("Quelqu'un de notre équipe");
      for (const form of ["quelqu'un de notre équipe", "nous vous avons trouvé un autre appartement", "je n'arrive toujours pas à entrer"]) expect(fr, form).toContain(form);
      expect(fr).not.toContain("jemand aus unserem Team");
      expect(de).not.toMatch(/Never "Kollegin"/);
      expect(de).not.toContain("stand for numbers");
      expect(de).toContain("must come back unchanged");
      expect(de).toContain("Write the final translation once");
    });

    it("a person's words get no forms: translated as they wrote them", async () => {
      const { translations, prompts } = setup([{ text: "Er ist in zehn Minuten da." }]);
      await translations.once("He'll be there in ten minutes.", "de");
      expect(JSON.stringify(prompts[0])).not.toContain("jemand aus unserem Team");
    });

    it("a short sentence may grow to three times its length (the neutral forms are longer); an explanation may not", () => {
      expect(plausible("A colleague is on it.", "Alguien de nuestro equipo se está encargando de esto.", "es")).toBe(true);
      expect(plausible("A colleague is on it.", "Alguien de nuestro equipo se encarga.\n\nWait, I should use usted: Alguien de nuestro equipo se encarga de esto.", "es")).toBe(false);
    });
  });

  describe("4. a refusal is a real refusal; nothing else is kept as one", () => {
    it("an empty answer is not kept and is asked again; a refusal of a real answer is kept and listed", async () => {
      const empty = setup([{ text: "   " }, { text: "Sind Sie jetzt drinnen? Sagen Sie es mir hier." }]);
      expect(await empty.translations.fixed("Are you inside now? Tell me here.", "de")).toBeNull();
      expect(await cached()).toBe(0);
      expect(await empty.translations.fixed("Are you inside now? Tell me here.", "de")).toBe("Sind Sie jetzt drinnen? Sagen Sie es mir hier.");
      expect(empty.translations.calls).toBe(2);

      const refusing = setup([{ text: "Is the water running now? Please tell me here." }]);
      expect(await refusing.translations.fixed("Is the water running now? Tell me here.", "de")).toBeNull();
      expect(await refusedSentences(orm.em.fork())).toEqual([{ lang: "de", source: "Is the water running now? Tell me here.", context: null }]);
    });

    it("a timeout is not a refusal", async () => {
      const g = gate();
      const { translations } = setup([{ text: toGerman, gate: g.closed }]);
      const out = translations.fixed("Are you inside now?", "de", { waitMs: 20 });
      expect(await out).toBeNull();
      g.open();
      await vi.waitFor(() => expect(translations["inflight"].size).toBe(0));
      expect(await refusedSentences(orm.em.fork())).toEqual([]);
    });

    it("the start-up lists the refused sentences per language in one block", async () => {
      const { translations } = setup([{ text: "Are you inside now? Please tell me here." }]);
      await translations.fixed("Are you inside now? Tell me here.", "de");
      await translations.fixed("Are you inside now? Tell me here.", "fr");
      const block = await new TranslationWarmer(translations).logRefused();
      expect(block).toMatch(/2 fixed sentences are refused/);
      expect(block).toMatch(/de:\n\s+"Are you inside now\? Tell me here\."/);
      expect(block).toMatch(/fr:\n/);
    });

    it("a hand translation is used, never overwritten by the warm-up, and carried over when the cache version changes", async () => {
      const masked = "Are you inside now? Tell me here.";
      const em = orm.em.fork();
      // Set for an older cache version, as `pnpm translations set` did before the bump.
      const old = `${CACHE_VERSION}-older`;
      expect(translationKey(masked, "de")).not.toBe(old);
      await em.getConnection().execute(`insert into "translation" ("id", "lang", "source", "text", "refused", "manual", "created_at") values (?, 'de', ?, ?, false, true, now())`, [old, masked, "Sind Sie jetzt drinnen? Sagen Sie es mir hier."]);
      const { translations } = setup([{ text: "Are you inside now? Please tell me here." }]);
      expect(await translations.fixed(masked, "de")).toBe("Sind Sie jetzt drinnen? Sagen Sie es mir hier.");
      expect(translations.calls).toBe(0);
      const rows = await orm.em.fork().find(TranslationSchema, { lang: "de" });
      expect(rows.map((r) => [r.manual, r.refused]).sort()).toEqual([[true, false], [true, false]]);
      expect(await refusedSentences(orm.em.fork())).toEqual([]);
    });

    it("a hand translation replaces a refusal of the same sentence", async () => {
      const masked = "Are you inside now? Tell me here.";
      const refusing = setup([{ text: "Are you inside now? Please tell me here." }]);
      expect(await refusing.translations.fixed(masked, "de")).toBeNull();
      const key = translationKey(masked, "de");
      const conn = orm.em.fork().getConnection();
      // What the command does: one row, the person's.
      await conn.execute(`delete from "translation" where "id" = ?`, [key]);
      await conn.execute(`insert into "translation" ("id", "lang", "source", "text", "refused", "manual", "created_at") values (?, 'de', ?, ?, false, true, now())`, [key, masked, "Sind Sie jetzt drinnen? Sagen Sie es mir hier."]);
      const again = setup([{ text: "Are you inside now? Please tell me here." }]);
      expect(await again.translations.fixed(masked, "de")).toBe("Sind Sie jetzt drinnen? Sagen Sie es mir hier.");
      expect(again.translations.calls).toBe(0);
    });
  });

  describe("6. the apartment's name in the move's status line is a value", () => {
    it("is masked in the cache, comes back unchanged, is never translated", async () => {
      const em = orm.em.fork();
      const u2 = await em.findOneOrFail(UnitSchema, "u2");
      u2.name = "Sunny Loft";
      await em.flush();
      const { s, delivery, translations, streams } = setup([{ text: (p: unknown) => (asked(p).text.startsWith("Your new apartment") ? "Ihre neue Wohnung ist [[A]]. Die Adresse und der Zugang stehen im Chat." : "Wir haben Sie verlegt. [[A]]") }]);
      const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
      await s.conversations.post(conv.id, { role: "guest", text: "Es gibt kein warmes Wasser in der Dusche", audience: "everyone" }, guest);
      const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
      await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
      await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
      await delivery.deliverStatus(c.id);
      const snap = await streams.guestSnapshot(conv.id);
      const status = (await s.workflow.guestCaseView(c.id)).guestStatus;
      expect(status).toBe("Your new apartment is Sunny Loft. The address and how to get in are in the chat.");
      expect((await orm.em.fork().find(TranslationSchema, {})).some((r) => r.source.includes("Sunny"))).toBe(false);
      expect(await translations.peek(status!, "de", { values: ["Sunny Loft"] })).toBe("Ihre neue Wohnung ist Sunny Loft. Die Adresse und der Zugang stehen im Chat.");
      expect(snap.case?.guestStatus ?? snap.case).toBeTruthy();
    });
  });

  describe("7. the translator's model", () => {
    it("the chosen or fast model when its provider has a key, else the main model when its has one", () => {
      const google = (id: string) => id.startsWith("google/");
      expect(chooseTranslateModel(undefined, "google/gemini-3-pro", (id) => id.startsWith("anthropic/"))).toBe("anthropic/claude-haiku-5-5");
      // No Anthropic key, Google for the main model: the main model translates (slower, but it does).
      expect(chooseTranslateModel(undefined, "google/gemini-3-pro", google)).toBe("google/gemini-3-pro");
      expect(chooseTranslateModel("openai/gpt-6-mini", "google/gemini-3-pro", () => true)).toBe("openai/gpt-6-mini");
      expect(chooseTranslateModel("openai/gpt-6-mini", "google/gemini-3-pro", google)).toBe("google/gemini-3-pro");
      // No key at all: the first is named, and the translator is off (`hasTranslator` asks its provider for a key).
      expect(chooseTranslateModel(undefined, "google/gemini-3-pro", () => false)).toBe("anthropic/claude-haiku-5-5");
    });

    it("the Google provider reads GOOGLE_GENERATIVE_AI_API_KEY", () => {
      const keep = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
      try {
        delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
        process.env.GOOGLE_API_KEY = "x";
        expect(env.providerHasKey("google/gemini-3-pro")).toBe(false);
        process.env.GOOGLE_GENERATIVE_AI_API_KEY = "x";
        expect(env.providerHasKey("google/gemini-3-pro")).toBe(true);
      } finally {
        delete process.env.GOOGLE_API_KEY;
        if (keep === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
        else process.env.GOOGLE_GENERATIVE_AI_API_KEY = keep;
      }
    });
  });
});
