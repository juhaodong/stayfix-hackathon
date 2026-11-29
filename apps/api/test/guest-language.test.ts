/**
 * The guest's language end to end. The conversation has the language the guest writes; a
 * colleague reads every guest message in English (kept on the message only); what the rules say
 * reaches the guest in their language, fixed when it is said, with every number intact; a line
 * marked "as written" is never translated; a quick reply is read by its id. The translator runs on
 * the scripted model (`mock-model.ts`).
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { GuestMessage, GuestStreamEvent, type Actor, type DomainEvent } from "@stayfix/contracts";
import type { UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { CopilotService } from "../src/copilot/copilot.service.js";
import { MessageSchema, ReservationSchema, TeamSchema, TranslationSchema, UnitSchema } from "../src/entities/index.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { guestQuote, isShortAnswer } from "../src/read/facts/guest.js";
import * as S from "../src/read/case-view/sentences.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { StreamService } from "../src/stream/stream.service.js";
import { GuestDelivery } from "../src/translate/guest-delivery.js";
import { TranslationReaction } from "../src/translate/translation.reaction.js";
import { plausible, TranslationService } from "../src/translate/translation.service.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf } from "./db.js";
import { askedToTranslate, scriptedModel, translatesBy } from "./mock-model.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const update: Actor = { type: "agent", agentId: "concierge" };
const guest: Actor = { type: "guest" };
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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Vaillant ecoTEC plus", selfHelpSteps: ["Open the cupboard left of the sink.", "Press the flame button for 3 seconds."] }]);
  await em.flush();
});

function setup(steps: Parameters<typeof scriptedModel>[0] | null) {
  const s = services(orm);
  const mock = steps ? scriptedModel(steps) : null;
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, mock?.model);
  const translations = new TranslationService(orm.em, agents);
  const delivery = new GuestDelivery(orm.em, translations, s.conversations, s.workflow);
  const reaction = new TranslationReaction(orm.em, translations, s.conversations, delivery);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations, delivery);
  return { s, agents, translations, delivery, reaction, streams, prompts: mock?.prompts ?? [] };
}

const say = async (s: ReturnType<typeof services>, conversationId: string, text: string) => s.conversations.post(conversationId, { role: "guest", text, audience: "everyone" }, guest);
const ev = (e: Record<string, unknown>) => ({ id: "e", at: new Date().toISOString(), actor: agent, ...e }) as DomainEvent;
const cached = async () => orm.em.fork().count(TranslationSchema, {});
/** A gate the scripted model waits on: it answers only once the test opens it. */
function gate() {
  let open!: () => void;
  const closed = new Promise<void>((r) => (open = r));
  return { closed, open };
}
/** Messages a minute apart: the order never rests on two inserts in the same millisecond. */
const minutesAgo = async (messageId: string, minutes: number) => orm.em.fork().nativeUpdate(MessageSchema, { id: messageId }, { createdAt: new Date(Date.now() - minutes * 60_000) });

describe("the conversation's language", () => {
  it("is the one the guest writes, from their own words; the profile only before they wrote", async () => {
    const { s, streams } = setup(null);
    const em = orm.em.fork();
    const r = await em.findOneOrFail(ReservationSchema, "r1");
    r.guest = { ...r.guest, preferredLanguage: "fr" };
    await em.flush();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    expect(await s.conversations.languageOf(conv.id)).toBe("fr");
    // The conversation's own language is the one the guest writes: none before they wrote, on every path.
    expect(conv.language).toBeUndefined();
    expect((await s.conversations.get(conv.id)).language).toBeUndefined();
    expect((await streams.guestSnapshot(conv.id)).language).toBe("fr");
    await say(s, conv.id, "I don't want to talk to a bot, get me a real person please");
    expect(await s.conversations.languageOf(conv.id)).toBe("en");
    await say(s, conv.id, "ok");
    expect(await s.conversations.languageOf(conv.id)).toBe("en");
    await say(s, conv.id, "Ich komme nicht in die Wohnung, das Tastenfeld geht nicht");
    expect(await s.conversations.languageOf(conv.id)).toBe("de");
    expect((await s.conversations.get(conv.id)).language).toBe("de");
  });
});

describe("a colleague reads every guest message", () => {
  it("makes the English once, keeps it on the message only (no cache, no memory), never for the guest", async () => {
    const { s, reaction, translations, streams } = setup([{ text: "I can't get in, the door code 123102 does nothing. Call me on 0171 555 0199." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const m = await say(s, conv.id, "Ich komme nicht rein, der Türcode 123102 geht nicht. Rufen Sie mich an: 0171 555 0199.");
    await reaction.onMessage(m.id);
    await reaction.onMessage(m.id);
    expect(translations.calls).toBe(1);
    const staff = (await s.conversations.messages(conv.id, { includeInternal: true })).find((x) => x.id === m.id)!;
    expect(staff).toMatchObject({ lang: "de", textEn: "I can't get in, the door code 123102 does nothing. Call me on 0171 555 0199." });
    // Personal data stays with the message: nothing in the translation table.
    expect(await cached()).toBe(0);
    const snap = await streams.guestSnapshot(conv.id);
    expect(JSON.stringify(snap)).not.toContain("does nothing");
    for (const x of snap.messages) expect(Object.keys(x)).not.toEqual(expect.arrayContaining(["textEn"]));
  });

  it("decides per message: no call for English (also in a German conversation), team notes, or without a model", async () => {
    const withModel = setup([{ text: "should not be asked" }]);
    const conv = await withModel.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(withModel.s, conv.id, "Ich komme nicht in die Wohnung");
    const thanks = await say(withModel.s, conv.id, "Thanks, that is very kind of you");
    await withModel.reaction.onMessage(thanks.id);
    const note = await withModel.s.conversations.post(conv.id, { role: "staff", text: "Der Gast ist sehr verärgert, bitte schnell", audience: "team" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
    await withModel.reaction.handle(ev({ type: "message.received", conversationId: conv.id, messageId: note.id, role: "staff", audience: "team" }));
    expect(withModel.translations.calls).toBe(0);

    const none = setup(null);
    expect(none.translations.available).toBe(false);
    const de = await say(none.s, conv.id, "Ich komme nicht in die Wohnung");
    await none.reaction.onMessage(de.id);
    expect((await none.s.conversations.messages(conv.id, { includeInternal: false })).find((x) => x.id === de.id)!.textEn).toBeUndefined();
  });
});

describe("a colleague reads what went to the guest in their language", () => {
  it("Fixie's reply and a colleague's line in Italian get their English once; the guest never sees it", async () => {
    const { s, reaction, translations, streams } = setup([
      { text: "Good evening Laura, the travel cot is not in the apartment's equipment; a colleague is checking." },
      { text: "Hello Laura, this evening we are bringing the travel cot to the apartment, and parking is in the garage nearby." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const fixie = await s.conversations.post(conv.id, { role: "agent", text: "Buonasera Laura, il lettino da campeggio non risulta nella dotazione dell'appartamento; un collega sta verificando.", audience: "everyone" }, agent);
    const lena = await s.conversations.post(conv.id, { role: "staff", text: "Ciao Laura, questa sera portiamo il lettino da campeggio nell'appartamento e il parcheggio è nel garage qui vicino.", audience: "everyone" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
    await reaction.handle(ev({ type: "message.received", conversationId: conv.id, messageId: fixie.id, role: "agent", audience: "everyone" }));
    await reaction.handle(ev({ type: "message.received", conversationId: conv.id, messageId: lena.id, role: "staff", audience: "everyone" }));
    await reaction.onMessage(lena.id);
    expect(translations.calls).toBe(2);
    const staff = await s.conversations.messages(conv.id, { includeInternal: true });
    expect(staff.find((x) => x.id === fixie.id)).toMatchObject({ lang: "it", textEn: expect.stringContaining("travel cot") });
    expect(staff.find((x) => x.id === lena.id)).toMatchObject({ lang: "it", textEn: "Hello Laura, this evening we are bringing the travel cot to the apartment, and parking is in the garage nearby." });
    const snap = await streams.guestSnapshot(conv.id);
    expect(JSON.stringify(snap)).not.toContain("travel cot");
  });
});

describe("the board quotes the guest", () => {
  it("quotes the last message in English, marked, with the message it answers before a bare yes; the original on hover", async () => {
    const { s, reaction } = setup([{ text: translatesBy({ "C'est toujours bruyant, est-ce que je peux changer de chambre ?": "It's still loud. Could I move to another room?", "Oui merci": "Yes, please." }) }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "noise_at_night", summary: "Noise" }, agent);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true }, agent);
    const one = await say(s, conv.id, "C'est toujours bruyant, est-ce que je peux changer de chambre ?");
    await reaction.onMessage(one.id);
    await minutesAgo(one.id, 2);
    const two = await say(s, conv.id, "Oui merci");
    await reaction.onMessage(two.id);
    const board = await new CaseViewService(orm.em).board({ scope: "all" }, viewer);
    const card = [...board.needsYou, ...(board.waitingForOthers ?? []), ...board.onTrack].find((x) => x.caseId === c.id)!;
    expect(card.needsYou?.body).toContain("(translated from French): “It's still loud. Could I move to another room? — Yes, please.”");
    expect(card.needsYou?.quote).toEqual({ original: "C'est toujours bruyant, est-ce que je peux changer de chambre ? — Oui merci", lang: "fr" });
  });

  it("never drops a short message that matters; its time is its own", () => {
    for (const t of ["ok", "nein", "ja", "112", "Gas", "SOS"]) expect(isShortAnswer(t)).toBe(true);
    expect(isShortAnswer("The boiler shows F28 again")).toBe(false);
    expect(isShortAnswer("\u6d74\u5ba4\u6ca1\u6709\u70ed\u6c34")).toBe(false);
    const at = (m: number) => new Date(Date.UTC(2026, 10, 27, 10, m));
    const q = guestQuote([
      { text: "Upstairs is flooding", textEn: undefined, lang: undefined, createdAt: at(1) },
      { text: "Au secours", textEn: "Help!", lang: "fr", createdAt: at(5) },
    ]);
    expect(q).toEqual({ text: "Upstairs is flooding — Help!", at: at(5), joined: true, original: "Upstairs is flooding — Au secours", from: "fr" });
    // Something was said to the guest in between: the short answer stands alone.
    const answered = guestQuote([
      { role: "guest", text: "Upstairs is flooding", textEn: undefined, lang: undefined, createdAt: at(1) },
      { role: "agent", text: "Is the water coming from the ceiling?", textEn: undefined, lang: undefined, createdAt: at(2) },
      { role: "guest", text: "yes", textEn: undefined, lang: undefined, createdAt: at(5) },
    ]);
    expect(answered).toEqual({ text: "yes", at: at(5) });
  });

  it("a single message is quoted up to 90 characters, two joined up to 120", () => {
    const long = "The shower has been cold since this morning and the boiler in the cupboard shows a red light and the code F28 again";
    const now = new Date();
    const single = S.chatWaitingText("Anna Weber", "U1", { text: long, at: now }, now, now, "Europe/Berlin").body;
    expect(single.length - single.indexOf("“")).toBeLessThanOrEqual(92);
    const joined = S.chatWaitingText("Anna Weber", "U1", { text: `${long.slice(0, 70)} — no`, at: now, joined: true }, now, now, "Europe/Berlin").body;
    expect(joined).toContain("— no”");
  });

  it("marks a translated answer and a translated chat line, with the original for a hover", async () => {
    const { s, reaction } = setup([{ text: "Hello, can I check out at 14:00 instead of 11:00?" }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const asked = await say(s, conv.id, "Hallo, kann ich um 14:00 statt um 11:00 auschecken?");
    await reaction.onMessage(asked.id);
    await minutesAgo(asked.id, 1);
    await s.conversations.post(conv.id, { role: "agent", text: "Ich frage das Team und melde mich gleich.", audience: "everyone" }, agent);
    const chat = (await new CaseViewService(orm.em).board({ scope: "all" }, viewer)).chatting.find((c) => c.conversationId === conv.id)!;
    expect(chat.line).toContain("(translated from German)");
    expect(chat.quote).toEqual({ original: "Hallo, kann ich um 14:00 statt um 11:00 auschecken?", lang: "de" });

    const t = { id: "t", key: "SF-1", assignee: "Tom Weber", team: "property_management", teamName: "Maintenance", status: "todo", notFixed: { at: new Date(), doneAt: new Date(), doneBy: "Tom Weber" }, guestAnswer: { text: "No, still cold", original: "Nein, immer noch kalt", from: "de" } };
    const text = S.notFixedText({ guest: { name: "Anna Weber" }, tickets: [t], timeZone: "Europe/Berlin" } as never, t as never)!;
    expect(text.body).toContain("Anna answered (translated from German): “No, still cold”.");
    expect(text.quote).toEqual({ original: "Nein, immer noch kalt", lang: "de" });
  });
});

describe("what the rules say reaches the guest in their language, fixed when it is said", () => {
  it("translates an update when it is posted, stores what the guest is shown, and the snapshot calls no model", async () => {
    const { s, streams, translations, delivery } = setup([{ text: translatesBy({ "The technician expects to arrive around [[A]].": "Der Techniker kommt voraussichtlich gegen [[A]] Uhr." }) }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(s, conv.id, "Es gibt kein warmes Wasser in der Dusche");
    const upd = await s.conversations.post(conv.id, { role: "agent", text: "The technician expects to arrive around 10:55.", audience: "everyone", kind: "update" }, update);
    await delivery.deliverMessage(upd.id);
    const staff = (await s.conversations.messages(conv.id, { includeInternal: true })).find((m) => m.id === upd.id)!;
    expect(staff).toMatchObject({ text: "The technician expects to arrive around 10:55.", guestText: "Der Techniker kommt voraussichtlich gegen 10:55 Uhr.", ruleLine: true });
    const snap = await streams.guestSnapshot(conv.id);
    expect(snap.messages.find((m) => m.id === upd.id)!.text).toBe("Der Techniker kommt voraussichtlich gegen 10:55 Uhr.");
    // The guest switches to English: history is not rewritten, and nothing calls the model.
    await say(s, conv.id, "Sorry, can we write in English please? I don't speak German well");
    const again = await streams.guestSnapshot(conv.id);
    expect(again.language).toBe("en");
    expect(again.messages.find((m) => m.id === upd.id)!.text).toBe("Der Techniker kommt voraussichtlich gegen 10:55 Uhr.");
    expect(translations.calls).toBe(1);
  });

  it("the stream sends the stored translation; nothing of the colleagues' bookkeeping reaches the guest", async () => {
    const { s, streams } = setup([{ text: translatesBy({ "The technician expects to arrive around [[A]].": "Der Techniker kommt voraussichtlich gegen [[A]] Uhr." }) }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(s, conv.id, "Es gibt kein warmes Wasser in der Dusche");
    const upd = await s.conversations.post(conv.id, { role: "agent", text: "The technician expects to arrive around 10:55.", audience: "everyone", kind: "update" }, update);
    const out = await streams.toGuest(ev({ type: "message.received", conversationId: conv.id, messageId: upd.id, role: "agent", audience: "everyone" }));
    const msg = out.find((x) => x.type === "message")!;
    expect(msg.type === "message" && msg.message.text).toBe("Der Techniker kommt voraussichtlich gegen 10:55 Uhr.");
    for (const x of out) {
      expect(GuestStreamEvent.safeParse(x).success).toBe(true);
      if (x.type === "message") expect(Object.keys(x.message).filter((k) => !(k in GuestMessage.shape))).toEqual([]);
    }
  });

  it("the status line: translated when it is set or first read, read from the cache; English until then", async () => {
    const { s, streams, translations, delivery } = setup([{ text: translatesBy({ "Thanks for trying. I've asked for a technician to fix the boiler.": "Danke fürs Ausprobieren. Ich habe einen Techniker gebeten, den Boiler zu reparieren." }) }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(s, conv.id, "Es gibt kein warmes Wasser in der Dusche");
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.cases.setGuestStatus(c.id, "Thanks for trying. I've asked for a technician to fix the boiler.", agent);
    const before = await streams.guestSnapshot(conv.id);
    expect(before.case?.guestStatus).toBe("Thanks for trying. I've asked for a technician to fix the boiler.");
    await delivery.deliverStatus(c.id);
    const after = await streams.guestSnapshot(conv.id);
    expect(after.case?.guestStatus).toBe("Danke fürs Ausprobieren. Ich habe einen Techniker gebeten, den Boiler zu reparieren.");
    expect(translations.calls).toBe(1);
  });

  it("a status line a person wrote is theirs: never translated, never kept", async () => {
    const { s, streams, translations, delivery, reaction } = setup([{ text: "should never be asked" }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(s, conv.id, "Es gibt kein warmes Wasser in der Dusche");
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    const line = "Maria calls you on +49 151 2345 6789, the new code is 4711.";
    const events: DomainEvent[] = [];
    s.emitter.on("domain", (e: DomainEvent) => events.push(e));
    await s.cases.setGuestStatus(c.id, line, { type: "staff", staffId: "lena", name: "Lena Meyer" }, undefined, { asWritten: true });
    const set = events.find((e) => e.type === "case.guest_status_set")!;
    expect(set).toMatchObject({ asWritten: true });
    await reaction.handle(set);
    await delivery.deliverStatus(c.id);
    await streams.toGuest(set);
    expect((await streams.guestSnapshot(conv.id)).case?.guestStatus).toBe(line);
    expect(translations.calls).toBe(0);
    expect(await cached()).toBe(0);
  });

  it("the confirm answers only in a language the guest reads: untranslated, the app's own yes and no", async () => {
    const { delivery } = setup(null);
    const view = { stage: "confirm", status: "escalated", guestStatus: "Is it working now?", confirmReplies: ["Yes, it works", "No, still not"] } as never;
    const de = await delivery.caseView(view, "de");
    expect("confirmReplies" in de).toBe(false);
    expect(await delivery.caseView(view, "en")).toMatchObject({ confirmReplies: ["Yes, it works", "No, still not"] });
    // Without a delivery at all (a stream built without one): the same, and no throw.
    const none = GuestDelivery.none(orm.em, services(orm).conversations);
    expect("confirmReplies" in (await none.caseView(view, "de"))).toBe(false);
  });

  it("a line marked as written reaches a German and a French guest unchanged, with zero calls", async () => {
    for (const [lang, words] of [["de", "Es gibt kein warmes Wasser in der Dusche"], ["fr", "Il n'y a pas d'eau chaude dans la douche"]] as const) {
      await resetDb(orm);
      const { s, streams, translations, delivery } = setup([{ text: "should never be asked" }]);
      const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
      await say(s, conv.id, words);
      expect(await s.conversations.languageOf(conv.id)).toBe(lang);
      const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
      const safety = "Leave the apartment now and call 112. Do not use lights or switches.";
      await s.cases.setGuestStatus(c.id, safety, agent, undefined, { asWritten: true });
      const m = await s.conversations.post(conv.id, { role: "agent", text: safety, audience: "everyone", ruleLine: true, asWritten: true }, update);
      await delivery.deliverMessage(m.id);
      await delivery.deliverStatus(c.id);
      const snap = await streams.guestSnapshot(conv.id);
      expect(snap.case?.guestStatus).toBe(safety);
      expect(snap.messages.find((x) => x.id === m.id)!.text).toBe(safety);
      expect(translations.calls).toBe(0);
    }
  });
});

describe("a translation the guest may be shown", () => {
  it("keeps every number, is in the target language, of a sane length", () => {
    expect(plausible("Call 112 now.", "Rufen Sie jetzt 112 an.", "de")).toBe(true);
    expect(plausible("Call 112 now.", "Rufen Sie jetzt den Notruf an.", "de")).toBe(false);
    expect(plausible("A refund of €60 on 27/11.", "Eine Erstattung von 60 € am 27.11.", "de")).toBe(true);
    expect(plausible("A refund of €60 on 27/11.", "Eine Erstattung von 50 € am 27.11.", "de")).toBe(false);
    expect(plausible("The technician is on the way to you now.", "The technician is on the way to you now.", "de")).toBe(false);
    // Han text written by a guest, in English: several times longer, still plausible.
    const han = "\u6d74\u5ba4\u6ca1\u6709\u70ed\u6c34\uff0c\u6211\u8bd5\u4e86\u597d\u51e0\u6b21\u8fd8\u662f\u4e0d\u884c";
    expect(plausible(han, "There is no hot water in the bathroom; I tried several times and it still does not work.", "en")).toBe(true);
    expect(plausible("Fixed.", "Behoben. Wenn Sie noch Fragen haben, schreiben Sie uns jederzeit, wir helfen Ihnen gern weiter und kümmern uns um alles.", "de")).toBe(false);
    // Nothing added: no time nobody gave.
    expect(plausible("The technician comes today.", "Der Techniker kommt heute um 14 Uhr.", "de")).toBe(false);
    expect(plausible("Call 112 now.", "Rufen Sie jetzt 112 oder 110 an.", "de")).toBe(false);
  });

  it("refuses a lost number, remembers a failure, survives a throw, a timeout and nothing", async () => {
    const lost = setup([{ text: "Rufen Sie den Notruf an." }]);
    expect(await lost.translations.fixed("Call 112 now.", "de")).toBeNull();
    expect(await lost.translations.fixed("Call 112 now.", "de")).toBeNull();
    expect(lost.translations.calls).toBe(2); // asked once more, then the refusal is kept: not asked again
    const thrown = setup([{ fail: "overloaded" }]);
    expect(await thrown.translations.fixed("Fixed — thanks for confirming.", "de")).toBeNull();
    const empty = setup([{ text: "" }]);
    expect(await empty.translations.fixed("Fixed — thanks for confirming.", "de")).toBeNull();
    // A guest waits at most `waitMs`: English then; the translation arrives later and is kept for next time.
    const g = gate();
    // A sentence of its own: "Fixed — thanks for confirming." got no answer above (asked again the next time).
    const sentence = "We've marked this as fixed.";
    // By the sentence in the prompt, never the order of calls; only the first sentence hangs.
    const slow = setup([
      {
        text: translatesBy({ [sentence]: "Behoben, danke für die Bestätigung.", "Thanks for trying it.": "Danke, dass Sie es ausprobiert haben." }),
        gate: (p) => (askedToTranslate(p).text === sentence ? g.closed : undefined),
      },
    ]);
    expect(await slow.translations.fixed(sentence, "de", { waitMs: 10 })).toBeNull();
    // The same sentence is not waited for again, and for a while nobody waits for any: English at once.
    expect(await slow.translations.fixed(sentence, "de", { waitMs: 10_000 })).toBeNull();
    expect(await slow.translations.fixed("Thanks for trying it.", "de", { waitMs: 10_000 })).toBeNull();
    g.open();
    await slow.translations.pending(sentence, "de");
    expect(await slow.translations.peek(sentence, "de")).toBe("Behoben, danke für die Bestätigung.");
    await slow.translations.pending("Thanks for trying it.", "de");
    expect(await slow.translations.peek("Thanks for trying it.", "de")).toBe("Danke, dass Sie es ausprobiert haben.");
    expect(slow.translations.calls).toBe(2);
  });

  it("a model that hangs: the guest's line goes out in English after the wait and stays English", async () => {
    const g = gate();
    const { s, streams, delivery } = setup([{ ...{ text: translatesBy({ "The technician expects to arrive around [[A]].": "Der Techniker kommt voraussichtlich gegen [[A]] Uhr." }) }, gate: g.closed }]);
    // A guest waits about 3 s; here a few ms: the model answers only when the gate opens, so the wait runs out.
    delivery.waitMs = 20;
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(s, conv.id, "Es gibt kein warmes Wasser in der Dusche");
    const upd = await s.conversations.post(conv.id, { role: "agent", text: "The technician expects to arrive around 10:55.", audience: "everyone", kind: "update" }, update);
    const out = await streams.toGuest(ev({ type: "message.received", conversationId: conv.id, messageId: upd.id, role: "agent", audience: "everyone" }));
    const msg = out.find((x) => x.type === "message")!;
    expect(msg.type === "message" && msg.message.text).toBe("The technician expects to arrive around 10:55.");
    g.open();
    await delivery["translator"].pending("The technician expects to arrive around 10:55.", "de");
    const stored = (await s.conversations.messages(conv.id, { includeInternal: true })).find((m) => m.id === upd.id)!;
    expect(stored.guestText).toBeUndefined();
    expect((await streams.guestSnapshot(conv.id)).messages.find((m) => m.id === upd.id)!.text).toBe("The technician expects to arrive around 10:55.");
  });

  it("the status line moves to the guest's language when its late translation arrives", async () => {
    const g = gate();
    // By the sentence in the prompt: only the status line hangs, whatever reaches the model first.
    const line = "Thanks for trying. I've asked for a technician.";
    const { s, streams, delivery } = setup([
      {
        text: translatesBy({ [line]: "Danke fürs Ausprobieren. Ich habe einen Techniker gebeten.", "Yes, it works": "Ja, es funktioniert", "No, still not working": "Nein, immer noch nicht" }),
        gate: (p) => (askedToTranslate(p).text === line ? g.closed : undefined),
      },
    ]);
    delivery.waitMs = 20;
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(s, conv.id, "Es gibt kein warmes Wasser in der Dusche");
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.cases.setGuestStatus(c.id, "Thanks for trying. I've asked for a technician.", agent);
    const seen: GuestStreamEvent[] = [];
    const sub = streams.guest$(conv.id).subscribe((e) => seen.push(e));
    await delivery.deliverStatus(c.id);
    expect((await streams.guestSnapshot(conv.id)).case?.guestStatus).toBe("Thanks for trying. I've asked for a technician.");
    g.open();
    await delivery["translator"].pending("Thanks for trying. I've asked for a technician.", "de");
    await new Promise((r) => setImmediate(r));
    await vi.waitFor(() => expect(seen.some((e) => e.type === "case" && e.case.guestStatus === "Danke fürs Ausprobieren. Ich habe einen Techniker gebeten.")).toBe(true));
    sub.unsubscribe();
  });

  it("two asks at once share one call", async () => {
    const { translations } = setup([{ text: "Behoben, danke für die Bestätigung.", delayMs: 50 }]);
    const [a, b] = await Promise.all([translations.fixed("Fixed — thanks for confirming.", "de"), translations.fixed("Fixed — thanks for confirming.", "de")]);
    expect(a).toBe("Behoben, danke für die Bestätigung.");
    expect(b).toBe(a);
    expect(translations.calls).toBe(1);
  });

  it("translates rule lines only into the guest app's languages", async () => {
    const { s, translations, delivery } = setup([{ text: "should not be asked" }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(s, conv.id, "온수가 나오지 않아요. 샤워가 차가워요.");
    expect(await s.conversations.languageOf(conv.id)).toBe("ko");
    const upd = await s.conversations.post(conv.id, { role: "agent", text: "The technician expects to arrive around 10:55.", audience: "everyone", kind: "update" }, update);
    await delivery.deliverMessage(upd.id);
    expect(translations.calls).toBe(0);
  });
});

describe("a quick reply is read by its id", () => {
  async function chat(steps: Parameters<typeof scriptedModel>[0] | null) {
    const x = setup(steps);
    return { ...x, chat: new ChatService(x.agents, x.s.conversations, x.streams) };
  }
  const drain = async (stream: ReadableStream<UIMessageChunk>) => {
    let text = "";
    for await (const c of stream as unknown as AsyncIterable<UIMessageChunk>) if (c.type === "text-delta") text += c.delta;
    return text;
  };

  const openAndSteps = { tools: [{ name: "open_case", input: { playbookId: "no_hot_water", summary: "No hot water" } }, { name: "give_steps", input: {} }] };
  const germanSteps = { text: "Das tut mir leid!\n1. Öffnen Sie den Schrank links neben der Spüle.\n2. Halten Sie die Flammentaste drei Sekunden gedrückt.\nSagen Sie mir, ob es geklappt hat." };

  it("a German chip it offered is read by its meaning; one it did not offer is only the guest's words", async () => {
    const { s, chat: c, streams, prompts } = await chat([
      openAndSteps,
      germanSteps,
      { tools: [{ name: "give_steps", input: {} }] },
      germanSteps,
      { tools: [{ name: "report_progress", input: { selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false } }] },
      { text: "Das tut mir leid. Ich habe einen Techniker gebeten, den Boiler zu reparieren." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(c.turn(conv.id, "Es gibt kein warmes Wasser", [], "start_hot_water"));
    expect((await s.cases.openCaseOf(conv.id))?.playbookId).toBe("no_hot_water");
    expect(await streams.chipsOffered(conv.id)).toEqual(["worked", "not_working", "person"]);
    const status = (await s.cases.openCaseOf(conv.id))?.status;
    // A chip the api did not offer now is no answer: the model reads its words, and nothing is closed.
    await drain(c.turn(conv.id, "Ja, es funktioniert", [], "confirm_yes"));
    expect(JSON.stringify(prompts[2])).toContain("Ja, es funktioniert");
    expect(JSON.stringify(prompts[2])).not.toContain("Yes, it works");
    expect((await s.cases.openCaseOf(conv.id))?.status).toBe(status);
    expect(await streams.chipsOffered(conv.id)).toEqual(["worked", "not_working", "person"]);
    await drain(c.turn(conv.id, "Geht immer noch nicht", [], "not_working"));
    expect(JSON.stringify(prompts[4])).toContain('meaning \\"Still not working\\"');
    expect((await s.cases.openCaseOf(conv.id))?.status).toBe("escalated");
    const said = (await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role === "guest");
    expect(said.map((m) => [m.text, m.chip ?? null])).toEqual([
      ["Es gibt kein warmes Wasser", "start_hot_water"],
      ["Ja, es funktioniert", null],
      ["Geht immer noch nicht", "not_working"],
    ]);
  });

  it("the quick replies follow who is in the room: a colleague pulled in, no \"a person\" chip", async () => {
    const { s, chat: c, streams } = await chat([openAndSteps, germanSteps]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(c.turn(conv.id, "Es gibt kein warmes Wasser", [], "start_hot_water"));
    expect(await streams.chipsOffered(conv.id)).toContain("person");
    await s.conversations.setMember(conv.id, { id: "lena", name: "Lena Meyer" }, true, agent);
    const out = await streams.toGuest(ev({ type: "conversation.members_changed", conversationId: conv.id, memberId: "lena", joined: true }));
    expect(out.map((x) => x.type)).toEqual(["presence", "case"]);
    const view = out.find((x) => x.type === "case");
    expect(view?.type === "case" && view.case.chips).toEqual(["worked", "not_working"]);
  });

  it("the model reads the chip's meaning beside the guest's words", async () => {
    const { s, chat: c, prompts } = await chat([{ text: "Das tut mir leid." }, { text: "Ich frage das Team." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await drain(c.turn(conv.id, "Es gibt kein warmes Wasser", [], "start_hot_water"));
    expect(JSON.stringify(prompts[0])).toContain('meaning \\"There\'s no hot water\\"');
  });
});

describe("the copilot's draft", () => {
  it("is in the language the guest writes (not the profile's), with the English beside it", async () => {
    const s = services(orm);
    const { model, prompts } = scriptedModel([{ text: JSON.stringify({ suggestedReply: "Hallo Anna, ich bin Lena und kümmere mich jetzt darum.", english: "Hello Anna, I'm Lena and I'm taking care of it now.", watchOuts: [] }) }]);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, model);
    const copilot = new CopilotService(new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)), s.workflow, agents, s.relocation);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(s, conv.id, "Ich komme nicht in die Wohnung, bitte helfen Sie mir");
    const out = await copilot.suggest(conv.id, { refresh: true });
    expect(out).toMatchObject({ suggestedReply: "Hallo Anna, ich bin Lena und kümmere mich jetzt darum.", suggestedReplyEnglish: "Hello Anna, I'm Lena and I'm taking care of it now.", replyLanguage: "de" });
    expect(JSON.stringify(prompts[0])).toContain("in German, the language the guest writes");
  });

  it("is in English for a guest who writes English, whatever the profile says", async () => {
    const s = services(orm);
    const em = orm.em.fork();
    const r = await em.findOneOrFail(ReservationSchema, "r1");
    r.guest = { ...r.guest, preferredLanguage: "fr" };
    await em.flush();
    const { model, prompts } = scriptedModel([{ text: JSON.stringify({ suggestedReply: "Hi Anna, I'm Lena and I'm on it.", watchOuts: [] }) }]);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, model);
    const copilot = new CopilotService(new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)), s.workflow, agents, s.relocation);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(s, conv.id, "I don't want to talk to a bot. Get me a real person, the washing machine leaked");
    const out = await copilot.suggest(conv.id, { refresh: true });
    expect(out.replyLanguage).toBe("en");
    expect(out.suggestedReplyEnglish).toBeUndefined();
    expect(JSON.stringify(prompts[0])).toContain("in English, the language the guest writes");
  });
});
