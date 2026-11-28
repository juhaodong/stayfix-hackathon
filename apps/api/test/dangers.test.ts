/**
 * Dangers end to end: a smell of gas and water coming through the ceiling, with the rules concierge and
 * with the model (mock). Every danger message is the playbook's own text in the guest's language,
 * posted by rule and as written (never translated); the case is opened, escalated and told in one unit
 * of work, and the guest gets the safety text even when that fails; the model's own words never reach
 * the guest in a turn where it opens a danger; "still there" comes before "false alarm"; a danger
 * closes on the guest's word only when asked at its confirm stage; a danger opens beside another case
 * and another problem beside a danger.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { getPlaybook, nextMessage, safetyMessage, type DangerLang } from "@stayfix/playbook";
import type { UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { DocumentsService } from "../src/documents/documents.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { problemSince } from "../src/domain/problem-words.js";
import { BuildingSchema, CaseSchema, ConversationSchema, ManagerSchema, OwnerSchema, ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { buildingCountryProblems } from "../src/seed/base.js";
import { offeredChips } from "../src/stream/guest-chips.js";
import { StreamService } from "../src/stream/stream.service.js";
import { GuestDelivery } from "../src/translate/guest-delivery.js";
import { TranslationService } from "../src/translate/translation.service.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf, legacyUnit, legacyReservation, legacyBuilding } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const PHONE = "+49 30 1234 5678";
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const GAS = getPlaybook("gas_smell")!;
const WATER = getPlaybook("water_leak")!;
const GAS_EN = GAS.danger!.texts.en;
const GAS_DE = GAS.danger!.texts.de;
const WATER_EN = WATER.danger!.texts.en;
const WATER_DE = WATER.danger!.texts.de;
/** The safety message as the guest gets it, from the playbook. */
const gasSafety = (lang: DangerLang, fire = "112", gas: string | null = null) => safetyMessage(GAS.danger!.texts[lang], { fire, gas });
const waterSafety = (lang: DangerLang, where: string | null, fire = "112") => safetyMessage(WATER.danger!.texts[lang], { fire, where });

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(() => resetDbKeepingSetup());

/** The test data, again (also between the languages of one test). */
async function resetDbKeepingSetup() {
  await resetDb(orm);
  const em = orm.em.fork();
  (await em.findOneOrFail(ManagerSchema, "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f")).onDutyPhone = PHONE;
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([
    { kind: "boiler", model: "Vaillant ecoTEC plus", selfHelpSteps: ["Open the cupboard left of the sink.", "Press the flame button for 3 seconds."] },
    { kind: "water_main", location: "The stop valve is under the kitchen sink.", locations: { de: "Der Absperrhahn ist unter der Küchenspüle." }, selfHelpSteps: [] },
  ]);
  // u2 belongs to another owner: a building-wide job from its case asks that owner.
  em.create(OwnerSchema, { id: "o2", name: "Kaiser Immobilien", email: "k@example.com", language: "de", approvalLimitEur: 200 });
  (await em.findOneOrFail(UnitSchema, "u2")).owner = em.getReference(OwnerSchema, "o2");
  // Vienna: Austria's gas emergency line comes from the data.
  em.create(BuildingSchema, legacyBuilding({ id: "b_vie", name: "Neubaugasse 44", city: "Vienna", address: "Neubaugasse 44, 1070 Wien", country: "AT", gasEmergencyLine: null, serviceCompanies: null }));
  em.create(UnitSchema, legacyUnit({
    id: "u_vie",
    code: "VIE-1",
    name: "Unit Vienna",
    building: "b_vie",
    owner: "o1",
    manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
    city: "Vienna",
    floor: 1,
    bedrooms: 1,
    maxGuests: 2,
    access: { type: "keypad", instructions: "Type the code." },
    wifi: { ssid: "test" },
    appliances: [],
    houseRules: [],
    notes: null,
  }));
  // Munich: a German building of its own, with its own maintenance team.
  em.create(BuildingSchema, legacyBuilding({ id: "b_muc", name: "Leopoldstraße 9", city: "Munich", address: "Leopoldstraße 9, 80802 München", country: "DE", gasEmergencyLine: null, serviceCompanies: null }));
  em.create(UnitSchema, legacyUnit({
    id: "u_muc",
    code: "MUC-1",
    name: "Unit Munich",
    building: "b_muc",
    owner: "o1",
    manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
    city: "Munich",
    floor: 2,
    bedrooms: 1,
    maxGuests: 2,
    access: { type: "keypad", instructions: "Type the code." },
    wifi: { ssid: "test" },
    appliances: [],
    houseRules: [],
    notes: null,
  }));
  const day = 86_400_000;
  for (const [id, unit, name] of [["r2", "u2", "Ben Test"], ["r_vie", "u_vie", "Clara Gast"], ["r_muc", "u_muc", "Dora Muster"]] as const) {
    em.create(ReservationSchema, legacyReservation({ id, code: id.toUpperCase(), unit, guest: { name, email: `${id}@example.com`, language: "en" }, checkIn: new Date(Date.now() - day), checkOut: new Date(Date.now() + 2 * day), guests: 2, channel: "direct", status: "in_house", purpose: "leisure" }));
  }
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_b", kind: "property_management", name: "Building services", city: "Berlin", people: [{ id: "erik", name: "Erik Lange" }] });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_mv", kind: "property_management", name: "Maintenance Vienna", city: "Vienna", people: [{ id: "vera", name: "Vera Wien" }] });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_mm", kind: "property_management", name: "Maintenance Munich", city: "Munich", people: [{ id: "max_h", name: "Max Huber" }] });
  await em.flush();
}

async function turn(chat: ChatService, conversationId: string, text: string, chip?: string) {
  const chunks: UIMessageChunk[] = [];
  for await (const c of chat.turn(conversationId, text, [], chip) as unknown as AsyncIterable<UIMessageChunk>) chunks.push(c);
  return chunks;
}
async function say(chat: ChatService, conversationId: string, text: string, chip?: string) {
  return textOf(await turn(chat, conversationId, text, chip));
}
const textOf = (chunks: UIMessageChunk[]) => chunks.flatMap((c) => (c.type === "text-delta" ? [c.delta] : [])).join("");
const dropped = (chunks: UIMessageChunk[]) => chunks.some((c) => (c.type as string) === "data-drop-reply");

function rules() {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  expect(agents.hasModel).toBe(false);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  return { s, streams, chat: new ChatService(agents, s.conversations, streams), cb: new CaseViewService(orm.em, noDocuments) };
}

function withModel(steps: Parameters<typeof scriptedModel>[0]) {
  const s = services(orm);
  const mock = scriptedModel(steps);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, mock.model);
  const translations = new TranslationService(orm.em, agents);
  const delivery = new GuestDelivery(orm.em, translations, s.conversations);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations, delivery);
  return { s, agents, translations, delivery, streams, prompts: mock.prompts, chat: new ChatService(agents, s.conversations, streams) };
}

const visible = async (s: ReturnType<typeof services>, conversationId: string) => (await s.conversations.messages(conversationId, { includeInternal: false })).filter((m) => m.role === "agent");
const notes = async (s: ReturnType<typeof services>, conversationId: string) => (await s.conversations.messages(conversationId, { includeInternal: true })).filter((m) => m.internal).map((m) => m.text);
const job = async (s: ReturnType<typeof services>, caseId: string, step: string) => (await s.tickets.list({ caseId })).find((t) => t.playbookStep === step)!;

describe("the safety message, then who answers, then the intake", () => {
  it("a smell of gas (English, Berlin): line by line, posted as written; who answers is a second message; the first question after the guest's next message", async () => {
    const { s, chat, cb, streams } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const reply = await say(chat, conv.id, "There's a strong smell of gas in the kitchen");
    expect(reply).toBe(gasSafety("en"));
    expect(reply.split("\n")[0]).toBe("Please leave the apartment now with everyone in it, and don't go back in.");
    expect(reply.split("\n")).toEqual(expect.arrayContaining(["• Don't use your phone inside the apartment.", "• Warn your neighbours by knocking on their door, not by ringing.", "Fire brigade: 112", "Write to me here again once you are outside."]));
    const ours = await visible(s, conv.id);
    expect(ours.map((m) => m.text)).toEqual([gasSafety("en"), nextMessage(GAS_EN, "Lena")]);
    expect(ours.at(-1)!.text).toBe("I've asked the team to send someone. I'll tell you here as soon as someone is on the way.\nLena from our team will answer you here.");
    expect(ours.every((m) => m.asWritten)).toBe(true);
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect(c).toMatchObject({ playbookId: "gas_smell", status: "escalated", severity: "critical" });
    expect((await s.workflow.guestCaseView(c.id)).guestStatusAsWritten).toBe(true);
    const gasJob = await job(s, c.id, "gas_check");
    expect(gasJob).toMatchObject({ priority: "p1", team: "property_management", guestFacing: true });
    expect(new Date(gasJob.dueAt!).getTime() - new Date(gasJob.createdAt).getTime()).toBeLessThanOrEqual(30 * 60_000 + 5_000);
    expect((await job(s, c.id, "guest_asked_for_person")).title).toBe("Anna reports a smell of gas or a gas or CO alarm (U1)");
    expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ callUs: PHONE });
    // Nothing to tap under "leave the apartment now".
    expect((await streams.guestSnapshot(conv.id)).case!.chips).toEqual([]);
    // The first question comes after the guest's next message, which goes to the team.
    expect(await say(chat, conv.id, "We're out on the street now")).toBe(GAS_EN.intake[0]);
    expect(await say(chat, conv.id, "Yes, all three of us")).toBe(GAS_EN.thanks);
    const n = await notes(s, conv.id);
    expect(n.some((x) => x.includes("We're out on the street now"))).toBe(true);
    expect(n.some((x) => x.includes(GAS.intake[0]!.question) && x.includes("Yes, all three of us"))).toBe(true);
    const jonas = await cb.board({ scope: "all" }, { staffId: "jonas", name: "Jonas Becker" });
    expect(jonas.needsYou[0]).toMatchObject({ caseId: c.id, needsYou: { reason: "unassigned" } });
    // Routed to Berlin's team.
    const detail = await cb.detail(c.id, { staffId: "jonas", name: "Jonas Becker" });
    expect(detail.fix.callouts.find((x) => x.kind === "unassigned")).toMatchObject({ ticketId: gasJob.id, candidates: [{ name: "Tom Weber" }] });
  });

  it("a smell of gas (German, Vienna): fire brigade 122 and gas emergency 128, Vienna's team", async () => {
    const { s, chat, cb } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r_vie", channel: "app_chat" });
    const reply = await say(chat, conv.id, "Ich rieche Gas in der Küche, es ist ganz stark");
    expect(reply).toBe(gasSafety("de", "122", "128"));
    expect(reply.split("\n")).toEqual(expect.arrayContaining(["Rufen Sie an, sobald Sie draußen sind:", "Feuerwehr: 122", "Gas-Notruf: 128"]));
    expect((await visible(s, conv.id)).at(-1)!.text).toBe(nextMessage(GAS_DE, "Lena"));
    const c = (await s.cases.openCaseOf(conv.id))!;
    // The status line in German, with Austria's number.
    expect(c.guestStatus).toBe("Rufen Sie draußen die Feuerwehr unter 122 an. Ich habe das Team gebeten, jemanden zu schicken. Ich sage Ihnen hier Bescheid, sobald jemand unterwegs ist.");
    const gasJob = await job(s, c.id, "gas_check");
    const detail = await cb.detail(c.id, { staffId: "jonas", name: "Jonas Becker" });
    expect(detail.fix.callouts.find((x) => x.kind === "unassigned")).toMatchObject({ ticketId: gasJob.id, candidates: [{ name: "Vera Wien" }] });
  });

  it("a smell of gas in Munich: Germany's 112, Munich's team", async () => {
    const { s, chat, cb } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r_muc", channel: "app_chat" });
    expect(await say(chat, conv.id, "I smelt gas when I came in")).toBe(gasSafety("en"));
    const c = (await s.cases.openCaseOf(conv.id))!;
    const detail = await cb.detail(c.id, { staffId: "jonas", name: "Jonas Becker" });
    expect(detail.fix.callouts.find((x) => x.kind === "unassigned")).toMatchObject({ ticketId: (await job(s, c.id, "gas_check")).id, candidates: [{ name: "Max Huber" }] });
  });

  it("water through the ceiling (German, then English): electricity first, the stop valve from the apartment's data, the intake one by one", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const reply = await say(chat, conv.id, "Hilfe, Wasser kommt durch die Decke im Bad!");
    expect(reply).toBe(waterSafety("de", "Der Absperrhahn ist unter der Küchenspüle."));
    expect(reply).toContain("• Wenn es gefahrlos geht, schließen Sie den Wasser-Absperrhahn der Wohnung. Der Absperrhahn ist unter der Küchenspüle.");
    expect(await say(chat, conv.id, "Ich habe den Hahn zugedreht")).toBe(WATER_DE.intake[0]);
    expect(await say(chat, conv.id, "Aus der Wohnung oben")).toBe(WATER_DE.intake[1]);
    expect(await say(chat, conv.id, "Ja, neben der Lampe")).toBe(WATER_DE.thanks);
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect(await job(s, c.id, "stop_leak")).toMatchObject({ priority: "p1", guestFacing: true, scope: { kind: "building", buildingId: "b1" } });

    const en = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
    // u2 has no stop valve on file: the general hint.
    expect(await say(chat, en.id, "Water is coming from the flat above")).toBe(waterSafety("en", null));
    expect(waterSafety("en", null)).toContain(WATER_EN.whereUnknown!);
  });

  it("no danger: a plain denial, gas without a smell, a tap or a wall boiler; a denial in a longer report is a danger", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "There's no hot water in the shower");
    const water = (await s.cases.openCaseOf(conv.id))!;
    expect(water.playbookId).toBe("no_hot_water");
    for (const text of ["No, I don't smell gas", "Only cold water comes out of the wall tap", "Es riecht nicht nach Gas", "Hot water from the wall boiler isn't working", "Is the heating gas or electric?"]) {
      const r = await say(chat, conv.id, text);
      expect(r, text).not.toMatch(/leave the apartment|Fire brigade|stop valve|Feuerwehr/);
    }
    expect((await s.cases.openCaseOf(conv.id))!.id).toBe(water.id);
    expect((await s.tickets.list({ caseId: water.id })).some((t) => t.priority === "p1")).toBe(false);
    // The denial is cut out of nothing: "it doesn't smell of gas, the water is just cold" is a report.
    expect(await say(chat, conv.id, "I don't smell gas, my wife does")).toBe(gasSafety("en"));
  });
});

describe("in an open danger case", () => {
  it("'still there' comes before a false alarm, and 'not a false alarm' is none", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "I smell gas in the kitchen!");
    const repeat = `${GAS_EN.repeat}\n\n${gasSafety("en")}`;
    expect(await say(chat, conv.id, "It's not a false alarm, I still smell gas")).toBe(repeat);
    expect(await say(chat, conv.id, "I still smell it")).toBe(repeat);
    // "doch nicht" is no false alarm.
    expect(await say(chat, conv.id, "Ich gehe doch nicht ohne meinen Pass raus")).not.toBe(GAS_DE.falseAlarm);
    expect(await say(chat, conv.id, "Sorry, false alarm, it was the neighbour cooking")).toBe(GAS_EN.falseAlarm);
    // Still there, after the false-alarm question: the full message again.
    expect(await say(chat, conv.id, "No, I still smell it")).toBe(repeat);
    const n = await notes(s, conv.id);
    expect(n.some((x) => /says it was a false alarm/.test(x) && /stays open until a colleague/.test(x))).toBe(true);
    // The note quotes the guest and asserts nothing.
    expect(n.some((x) => x.includes("wrote “It's not a false alarm, I still smell gas”; Fixie said the safety message again."))).toBe(true);
    expect(n.some((x) => /says it is still there/.test(x))).toBe(false);
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect((await job(s, c.id, "gas_check")).status).toBe("todo");
  });

  it("the false-alarm question asks what they noticed inside: a no is thanked and noted, a yes repeats; a status update between does not close the question", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "It reeks of gas");
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect(await say(chat, conv.id, "False alarm, sorry")).toBe(GAS_EN.falseAlarm);
    expect(GAS_EN.falseAlarm).toContain("Did you notice any smell of gas, or hear an alarm, when you were last inside?");
    // The technician accepts: an update after the question.
    const gasJob = await job(s, c.id, "gas_check");
    await s.tickets.assign(gasJob.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(gasJob.id, { to: "acknowledged" }, tom);
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    expect((await visible(s, conv.id)).at(-1)!.text).toBe(GAS.guestComms.ticketAcknowledged);
    expect(await say(chat, conv.id, "No")).toBe(GAS_EN.thanks);
    expect((await notes(s, conv.id)).some((x) => /asked whether they noticed anything when last inside: “No”/.test(x))).toBe(true);
    await say(chat, conv.id, "False alarm, it was the cooking");
    expect(await say(chat, conv.id, "Yes")).toBe(`${GAS_EN.repeat}\n\n${gasSafety("en")}`);
  });

  it("a neighbour's flat is no false alarm: it is noted for the team", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "Gas smell in the hallway");
    expect(await say(chat, conv.id, "It was the neighbours' flat, the smell comes from there")).not.toBe(GAS_EN.falseAlarm);
    expect((await notes(s, conv.id)).some((x) => x.includes("It was the neighbours' flat, the smell comes from there"))).toBe(true);
  });

  it("water: the neighbours' pipe with water still pouring is no false alarm", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "Water is pouring from the ceiling");
    expect(await say(chat, conv.id, "It was the neighbours' pipe, water is still pouring through the ceiling")).toBe(`${WATER_EN.repeat}\n\n${waterSafety("en", "The stop valve is under the kitchen sink.")}`);
  });

  it("while the job is in progress, and after it was marked done: 'I still smell it' repeats; after done the job comes back (also by the chip)", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "It stinks of gas in here");
    const c = (await s.cases.openCaseOf(conv.id))!;
    const gasJob = await job(s, c.id, "gas_check");
    await s.tickets.changeStatus(gasJob.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(gasJob.id, { to: "in_progress" }, tom);
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    const repeat = `${GAS_EN.repeat}\n\n${gasSafety("en")}`;
    expect(await say(chat, conv.id, "I still smell it")).toBe(repeat);
    await s.tickets.changeStatus(gasJob.id, { to: "done" }, tom);
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    expect((await visible(s, conv.id)).at(-1)!.text).toBe(GAS.guestComms.resolvedCheck);
    expect(await say(chat, conv.id, "No, I still smell it")).toBe(repeat);
    expect((await s.tickets.get(gasJob.id)).status).toBe("todo");
    // Done again; the guest taps "No, I still smell it".
    await s.tickets.changeStatus(gasJob.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(gasJob.id, { to: "done" }, tom);
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    expect(await say(chat, conv.id, GAS.guestComms.confirmNo!, "confirm_no")).toBe(repeat);
    expect((await s.tickets.get(gasJob.id)).status).toBe("todo");
  });

  it("an intake answer that names the danger again is noted with the new fact, and the text is said again", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "Gas smell in the flat");
    expect(await say(chat, conv.id, "ok")).toBe(GAS_EN.intake[0]);
    expect(await say(chat, conv.id, "Yes we're outside, but the whole stairwell smells of gas")).toBe(`${GAS_EN.repeat}\n\n${gasSafety("en")}`);
    expect((await notes(s, conv.id)).some((x) => x.includes("the whole stairwell smells of gas"))).toBe(true);
  });

  it("while a colleague answers the chat: only the safety message and its repeat; answers are still noted", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "I smell gas");
    await s.conversations.post(conv.id, { role: "staff", text: "Hi Anna, Lena here. Are you outside?", audience: "everyone" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
    const em = orm.em.fork();
    (await em.findOneOrFail(ConversationSchema, conv.id)).mode = "assisted";
    await em.flush();
    const before = (await visible(s, conv.id)).length;
    await say(chat, conv.id, "Yes, we are outside");
    await say(chat, conv.id, "False alarm, it was the neighbours");
    // Fixie asked nothing and thanked nobody: the colleague answers.
    expect((await visible(s, conv.id)).length).toBe(before);
    expect((await notes(s, conv.id)).some((x) => /says it was a false alarm/.test(x))).toBe(true);
    expect(await say(chat, conv.id, "Actually I still smell gas")).toBe(`${GAS_EN.repeat}\n\n${gasSafety("en")}`);
  });
});

describe("one unit of work: the guest gets the safety text even when it fails", () => {
  it("the database is down: the playbook's text is streamed with the country's numbers, nothing half-done, and the danger is raised on the next message", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r_vie", channel: "app_chat" });
    const post = s.conversations.post.bind(s.conversations);
    // The database refuses every write of Fixie's for now.
    let down = true;
    const spy = vi.spyOn(s.conversations, "post").mockImplementation(async (...args) => {
      if (args[1].asWritten && down) throw new Error("the database went away");
      return post(...args);
    });
    const reply = await say(chat, conv.id, "There is a strong gas odour in the hallway");
    // Nothing could be stored: both messages in this reply, with Vienna's numbers.
    expect(reply).toBe(`${gasSafety("en", "122", "128")}\n\n${nextMessage(GAS_EN, null)}`);
    // Opened, escalated and told together: nothing half-done.
    expect(await s.cases.openCaseOf(conv.id)).toBeNull();
    expect(await visible(s, conv.id)).toEqual([]);
    down = false;
    spy.mockRestore();
    // Whatever the next message says, the danger is raised now.
    expect(await say(chat, conv.id, "ok")).toBe(gasSafety("en", "122", "128"));
    expect((await visible(s, conv.id)).map((m) => m.text)).toEqual([gasSafety("en", "122", "128"), nextMessage(GAS_EN, "Lena")]);
    expect((await s.cases.openCaseOf(conv.id))!).toMatchObject({ playbookId: "gas_smell", status: "escalated" });
  });

  it("the escalation fails: the playbook's text (stored, the database answers), and the case left not escalated is escalated on the next message", async () => {
    const { model } = scriptedModel([{ tools: [{ name: "open_case", input: { playbookId: "gas_smell", summary: "Gas smell" } }] }, { text: "Voy a mirar." }, { text: "Vale." }]);
    const s = services(orm);
    const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const spy = vi.spyOn(s.workflow, "escalate").mockRejectedValueOnce(new Error("escalation failed"));
    // Words the rule does not read (no gas word: "a strange, sharp smell in the kitchen"): the model opens the case.
    const chunks = await turn(chat, conv.id, "Hola, hay un olor muy raro y fuerte en la cocina, ¿qué hago?");
    spy.mockRestore();
    // Escalating failed: the playbook's Spanish text is the answer (stored), the model's words dropped.
    expect(dropped(chunks)).toBe(true);
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect(c.status).toBe("triage");
    expect((await visible(s, conv.id)).map((m) => m.text)).toEqual([gasSafety("es"), nextMessage(GAS.danger!.texts.es, null)]);
    // The next message, whatever it says: escalated, and the safety message with who answers.
    expect(await say(chat, conv.id, "Gracias")).toBe(gasSafety("es"));
    expect((await s.cases.get(c.id)).status).toBe("escalated");
    expect((await visible(s, conv.id)).at(-1)!.text).toBe(nextMessage(GAS.danger!.texts.es, "Lena"));
  });
});

describe("with the model", () => {
  it("the message the danger check took has its own round: the model's history has it, a restart does not read it again", async () => {
    const { s, chat, prompts } = withModel([{ text: "The Wi-Fi details are in the app." }, { text: "Please keep to the steps above." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    // A round before it, so the danger message is not "from before rounds were recorded".
    await say(chat, conv.id, "Where do I find the Wi-Fi password?");
    expect(await say(chat, conv.id, "It smells of gas in the kitchen")).toBe(gasSafety("en"));
    const all = await s.conversations.messages(conv.id, { includeInternal: false });
    const taken = all.find((m) => m.role === "guest" && m.text === "It smells of gas in the kitchen")!;
    expect(taken.round).toBe(taken.id);
    expect(all.filter((m) => m.role === "agent" && m.createdAt >= taken.createdAt).every((m) => m.round === taken.id)).toBe(true);
    // A restart now would find nothing left unread in this conversation.
    expect(await s.conversations.conversationsLeftUnread(new Date(Date.now() - 60_000))).not.toContain(conv.id);
    await say(chat, conv.id, "We are outside now. What happens next?");
    expect(prompts).toHaveLength(2);
    expect(JSON.stringify(prompts[1])).toContain("It smells of gas in the kitchen");
  });

  it("a danger said in English or German is handled by rule before the model, which is told it was said", async () => {
    const { s, chat, prompts } = withModel([{ text: "Please stay safe outside." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    expect(await say(chat, conv.id, "There's a gas smell in the flat")).toBe(gasSafety("en"));
    expect(prompts).toHaveLength(0);
    expect((await s.cases.openCaseOf(conv.id))!).toMatchObject({ playbookId: "gas_smell", status: "escalated" });
    await say(chat, conv.id, "What happens now?");
    expect(JSON.stringify(prompts[0])).toContain("The system has already posted the playbook's safety message");
  });

  it("a danger inside an open case is opened beside it", async () => {
    const { s, chat } = withModel([{ tools: [{ name: "open_case", input: { playbookId: "no_hot_water", summary: "No hot water" } }] }, { text: "Let's check the boiler." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "There's no hot water");
    const water = (await s.cases.openCaseOf(conv.id))!;
    // The conversation's language decides: it is English here, and this message is not clear to the detector.
    expect(await say(chat, conv.id, "Es riecht jetzt nach Gas beim Boiler")).toBe(gasSafety("en"));
    const gas = (await s.cases.openCaseOf(conv.id))!;
    expect(gas).toMatchObject({ playbookId: "gas_smell", status: "escalated" });
    expect((await s.cases.get(water.id)).status).not.toBe("resolved");
  });

  it("a danger the model opens itself: its own words are neither sent nor stored; the rule's messages are the reply", async () => {
    const { s, chat } = withModel([
      { text: "Let me check the boiler model for you first.", tools: [{ name: "open_case", input: { playbookId: "water_leak", summary: "Wet patch spreading on the bedroom ceiling" } }] },
      { text: "A colleague will be with you shortly, try turning the lights on to see better." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const chunks = await turn(chat, conv.id, "There's a big wet patch spreading on the bedroom ceiling");
    // The words before the call may be seen for a moment; the reply is then dropped in the app.
    expect(dropped(chunks)).toBe(true);
    expect(textOf(chunks)).not.toMatch(/turning the lights on/);
    expect((await s.cases.openCaseOf(conv.id))!).toMatchObject({ playbookId: "water_leak", status: "escalated" });
    const ours = (await visible(s, conv.id)).map((m) => m.text);
    expect(ours).toEqual([waterSafety("en", "The stop valve is under the kitchen sink."), nextMessage(WATER_EN, "Lena")]);
    expect(ours.join(" ")).not.toMatch(/boiler model|turning the lights on/);
    // The rule's messages are the reply of the round that read the guest's message.
    const all = await s.conversations.messages(conv.id, { includeInternal: false });
    const asked = all.find((m) => m.role === "guest")!;
    expect(asked.round).toBeTruthy();
    expect(all.filter((m) => m.role === "agent").map((m) => m.round)).toEqual([asked.round, asked.round]);
  });

  it("another problem while a danger is open opens beside it, and the tool says so", async () => {
    const { s, chat } = withModel([{ tools: [{ name: "open_case", input: { playbookId: "wifi_down", summary: "Wi-Fi not working" } }] }, { text: "I've noted the Wi-Fi too." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "I smell gas");
    const gas = (await s.cases.openCaseOf(conv.id))!;
    await say(chat, conv.id, "Also the wifi does not work, what is the password?");
    const open = await orm.em.fork().find(CaseSchema, { conversation: conv.id, status: { $nin: ["resolved", "closed"] } });
    const types = open.map((c) => c.playbookId).sort();
    expect(types).toEqual(["gas_smell", "wifi_down"]);
    expect((await s.cases.get(gas.id)).playbookId).toBe("gas_smell");
  });

  it("the hot water's yes confirms the hot water after the gas job's news; 'It's fine now' does not close the gas", async () => {
    const { s, chat } = withModel([
      { tools: [{ name: "open_case", input: { playbookId: "no_hot_water", summary: "No hot water" } }] },
      { text: "Let's look at the boiler." },
      { tools: [{ name: "confirm_fixed", input: {} }] },
      { text: "Great, the hot water is sorted." },
      { tools: [{ name: "confirm_fixed", input: {} }] },
      { text: "A colleague checks first." },
    ]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "There's no hot water");
    const water = (await s.cases.openCaseOf(conv.id))!;
    await s.workflow.escalate({ caseId: water.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, { type: "agent", agentId: "concierge" });
    await say(chat, conv.id, "Now it smells of gas near the boiler");
    const gas = (await s.cases.openCaseOf(conv.id))!;
    expect(gas.playbookId).toBe("gas_smell");
    await say(chat, conv.id, "ok we are outside"); // the first intake question
    await say(chat, conv.id, "Yes, everyone"); // its answer: thanks
    // The boiler is fixed; Fixie asks about the hot water.
    const fix = await job(s, water.id, "fix_boiler");
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.syncGuestStatus(water.id, { type: "system" });
    // Then the gas technician accepts: news about the gas comes after the question.
    const gasJob = await job(s, gas.id, "gas_check");
    await s.tickets.assign(gasJob.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(gasJob.id, { to: "acknowledged" }, tom);
    await s.workflow.syncGuestStatus(gas.id, { type: "system" });
    expect((await visible(s, conv.id)).at(-1)!.text).toBe(GAS.guestComms.ticketAcknowledged);
    await say(chat, conv.id, "Yes, it's hot now");
    expect((await s.cases.get(water.id)).status).toBe("resolved");
    expect((await s.cases.get(gas.id)).status).not.toBe("resolved");
    // Only the gas is open, its job in progress, nobody asked: the model's confirm_fixed changes nothing.
    await s.tickets.changeStatus(gasJob.id, { to: "in_progress" }, tom);
    await s.workflow.syncGuestStatus(gas.id, { type: "system" });
    const before = await s.cases.get(gas.id);
    await say(chat, conv.id, "It's fine now");
    expect((await s.cases.get(gas.id)).status).toBe(before.status);
    expect((await notes(s, conv.id)).some((x) => x.includes("It's fine now") && /Nothing was changed/.test(x))).toBe(true);
  });

  it("the model's confirm_fixed on a danger case asked at its confirm stage closes it", async () => {
    const { s, chat } = withModel([{ tools: [{ name: "confirm_fixed", input: {} }] }, { text: "Glad it's safe again." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "I smell gas");
    const c = (await s.cases.openCaseOf(conv.id))!;
    const gasJob = await job(s, c.id, "gas_check");
    await s.tickets.changeStatus(gasJob.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(gasJob.id, { to: "done" }, tom);
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    await say(chat, conv.id, "Yes, it's gone, thank you");
    expect((await s.cases.get(c.id)).status).toBe("resolved");
  });
});

describe("the guest's language, as written", () => {
  it("German and French guests get the playbook's own text in the chat and the status line, with no translation call", async () => {
    const steps = [
      { tools: [{ name: "open_case", input: { playbookId: "gas_smell", summary: "Gas smell" } }] },
      { text: "Model words that must not reach the guest." },
    ];
    for (const [reservationId, lang, said] of [
      ["r1", "de", "Es riecht stark nach Gas in der Küche, was soll ich tun?"],
      ["r2", "fr", "Bonjour, ça sent le gaz dans la cuisine, je ne sais pas quoi faire"],
    ] as const) {
      const { s, chat, translations, delivery, streams } = withModel(steps);
      const conv = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
      const chunks = await turn(chat, conv.id, said);
      const t = GAS.danger!.texts[lang];
      // By rule in every language: the safety message streamed.
      expect(textOf(chunks), lang).toBe(gasSafety(lang));
      expect(textOf(chunks), lang).not.toContain("Model words");
      const c = (await s.cases.openCaseOf(conv.id))!;
      for (const m of await visible(s, conv.id)) await delivery.deliverMessage(m.id);
      await delivery.deliverStatus(c.id);
      const snap = await streams.guestSnapshot(conv.id);
      expect(snap.messages.filter((m) => m.role === "agent").map((m) => m.text), lang).toEqual([gasSafety(lang), nextMessage(t, "Lena")]);
      expect(snap.case!.guestStatus, lang).toBe(t.comms.escalated.replace("{emergency.fire}", "112"));
      // The technician takes it: the news in the guest's language too.
      const gasJob = await job(s, c.id, "gas_check");
      await s.tickets.assign(gasJob.id, { assignee: "Tom Weber" }, tom);
      await s.tickets.changeStatus(gasJob.id, { to: "acknowledged" }, tom);
      await s.workflow.syncGuestStatus(c.id, { type: "system" });
      await delivery.deliverStatus(c.id);
      expect((await streams.guestSnapshot(conv.id)).case!.guestStatus, lang).toBe(t.comms.ticketAcknowledged);
      expect((await visible(s, conv.id)).at(-1)!.text, lang).toBe(t.comms.ticketAcknowledged);
      expect(translations.calls, lang).toBe(0);
      await resetDbKeepingSetup();
    }
  });
});

describe("data and papers", () => {
  it("a building without a country, or with one a danger has no numbers for, is a data error", () => {
    expect(buildingCountryProblems([{ id: "b1", country: "DE" }, { id: "b_vie", country: "AT" }])).toEqual([]);
    expect(buildingCountryProblems([{ id: "b_x", country: null }])).toEqual(["building b_x has no country"]);
    expect(buildingCountryProblems([{ id: "b_ch", country: "CH" }])).toEqual(["building b_ch: gas_smell has no emergency numbers for CH", "building b_ch: water_leak has no emergency numbers for CH"]);
  });

  it("chips: none for a danger until it asks 'is it gone?'", () => {
    const presence = { mode: "agent" as const, staffName: null, people: [], asked: [] };
    const said = [{ role: "agent" as const, audience: "everyone" }];
    const view = { playbookId: "gas_smell", status: "escalated", stage: "visit" } as never;
    expect(offeredChips({ view, presence, said })).toEqual([]);
    expect(offeredChips({ view: { playbookId: "gas_smell", status: "in_progress", stage: "confirm" } as never, presence, said })).toEqual(["confirm_yes", "confirm_no"]);
    expect(offeredChips({ view: { playbookId: "no_hot_water", status: "escalated", stage: "visit" } as never, presence, said })).toEqual(["how_long", "person"]);
  });

  it("the building notice goes only when other apartments have guests; the owner's policy number is not taken for a guest's", async () => {
    const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
    const leakWith = async (otherGuest: boolean) => {
      await resetDbKeepingSetup();
      const s = services(orm);
      const documents = new DocumentsService(orm.em, s.emitter, s.conversations, s.cases);
      const running: Promise<void>[] = [];
      s.emitter.on(DOMAIN_EVENT, (e) => running.push(documents.handle(e)));
      const em = orm.em.fork();
      if (!otherGuest) (await em.findOneOrFail(ReservationSchema, "r2")).lifecycleState = "cancelled";
      Object.assign(await em.findOneOrFail(OwnerSchema, "o1"), { insurer: "Allianz", policyNumber: "4711 0815 2026" });
      await em.flush();
      const agents = new AgentsService(s.cases, s.tickets, s.workflow);
      const chat = new ChatService(agents, s.conversations);
      const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
      await say(chat, conv.id, "Water is coming through the ceiling!");
      // Every event of the turn was emitted when it returned: wait for what they started, and for what that started.
      while (running.length) await Promise.all(running.splice(0));
      const c = (await s.cases.openCaseOf(conv.id))!;
      return { s, documents, c, docs: await documents.listForCase(c.id) };
    };
    // Nobody else in the building: no notice.
    expect((await leakWith(false)).docs.map((d) => d.kind)).not.toContain("building_notice");
    // Another apartment's guest in house: the notice, in the danger's own words, with the country's number.
    const { documents, docs } = await leakWith(true);
    const notice = docs.find((d) => d.kind === "building_notice")!;
    expect(JSON.stringify((await documents.get(notice.id)).body)).toContain("If anyone is in danger, call 112.");
    // The insurance notice carries the owner's policy number and is not held back as a guest's phone number.
    const insurance = docs.find((d) => d.kind === "insurance_notice")!;
    const sent = await documents.decide(insurance.id, { decision: "send" }, lena);
    expect(sent.body.to).toEqual({ name: "Allianz", line: "Policy 4711 0815 2026" });
  });
});

it("a building-wide job from a case asks the owner of the case's apartment", async () => {
  const { s, chat } = rules();
  const conv = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
  await say(chat, conv.id, "A pipe burst in the kitchen");
  const c = (await s.cases.openCaseOf(conv.id))!;
  const leak = await job(s, c.id, "stop_leak");
  expect(leak.scope.kind).toBe("building");
  await s.owners.estimate(leak.id, { amountEur: 500 }, tom);
  expect((await s.tickets.get(leak.id)).ownerApproval).toMatchObject({ ownerId: "o2", status: "pending" });
});

describe("closing, streaming and the safety text", () => {
  const confirmStage = async (s: ReturnType<typeof services>, caseId: string, step: string) => {
    const j = await job(s, caseId, step);
    await s.tickets.changeStatus(j.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(j.id, { to: "done" }, tom);
    await s.workflow.syncGuestStatus(caseId, { type: "system" });
    return j;
  };

  it("'it is gone' answers 'is everything all right?': the case closes, nothing reopens, nobody is sent out again", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "I smell gas");
    const c = (await s.cases.openCaseOf(conv.id))!;
    const j = await confirmStage(s, c.id, "gas_check");
    expect((await visible(s, conv.id)).at(-1)!.text).toBe(GAS.guestComms.resolvedCheck);
    expect(await say(chat, conv.id, "Yes, the gas smell is gone")).not.toMatch(/leave the apartment/);
    expect((await s.tickets.get(j.id)).status).toBe("done");
    expect((await s.cases.get(c.id)).status).toBe("resolved");
    // German and "anymore": the same, never a report.
    for (const [reservationId, text] of [["r2", "Ja, der Gasgeruch ist weg"], ["r_muc", "I don't smell gas anymore"], ["r_vie", "Ich rieche kein Gas mehr"]] as const) {
      const other = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
      await say(chat, other.id, "Es riecht nach Gas");
      const oc = (await s.cases.openCaseOf(other.id))!;
      const oj = await confirmStage(s, oc.id, "gas_check");
      expect(await say(chat, other.id, text), text).not.toMatch(/leave the apartment|verlassen Sie/);
      expect((await s.tickets.get(oj.id)).status, text).toBe("done");
      expect((await notes(s, other.id)).some((x) => /Fixie said the safety message again/.test(x)), text).toBe(false);
    }
    // Water: "the water has stopped coming through the ceiling" is the answer.
    await resetDbKeepingSetup();
    const w = rules();
    const wc = await w.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(w.chat, wc.id, "Water is coming through the ceiling");
    const leak = (await w.s.cases.openCaseOf(wc.id))!;
    const lj = await confirmStage(w.s, leak.id, "stop_leak");
    expect(await say(w.chat, wc.id, "Yes, the water has stopped coming through the ceiling")).not.toMatch(/keep away from sockets/);
    expect((await w.s.tickets.get(lj.id)).status).toBe("done");
    expect((await w.s.cases.get(leak.id)).status).toBe("resolved");
    // With no case open, "I don't smell gas anymore" opens nothing.
    const fresh = await w.s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
    await say(w.chat, fresh.id, "I don't smell gas anymore");
    expect((await w.s.cases.openCaseOf(fresh.id))?.playbookId).not.toBe("gas_smell");
  });

  it("'Still waiting' is not 'still there': nothing repeats, nothing reopens; 'Es tropft noch' is", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "I smell gas");
    const c = (await s.cases.openCaseOf(conv.id))!;
    const j = await confirmStage(s, c.id, "gas_check");
    expect(await say(chat, conv.id, "Still waiting, it's been an hour")).not.toMatch(/leave the apartment/);
    expect((await s.tickets.get(j.id)).status).toBe("done");
    // Taken by the check with nothing said, it is still a round of its own (never read again after a restart).
    const waited = (await s.conversations.messages(conv.id, { includeInternal: false })).find((m) => m.text === "Still waiting, it's been an hour")!;
    expect(waited.round).toBe(waited.id);
    // The question still stands: the next "gone" answers it and the case closes.
    await say(chat, conv.id, "Yes, the gas smell is gone");
    expect((await orm.em.fork().findOneOrFail(CaseSchema, c.id)).status).toBe("resolved");
    const de = await s.conversations.findOrStart({ reservationId: "r_vie", channel: "app_chat" });
    await say(chat, de.id, "Wasser kommt durch die Decke");
    expect(await say(chat, de.id, "Es tropft noch")).toMatch(/^Bis jemand nachgesehen hat/);
  });

  it("with a danger open and nothing asked, 'It's fine now' closes nothing, the hot water beside it included", async () => {
    const { s, chat } = withModel([{ tools: [{ name: "open_case", input: { playbookId: "no_hot_water", summary: "No hot water" } }] }, { text: "Let's look." }, { tools: [{ name: "confirm_fixed", input: {} }] }, { text: "Noted." }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "There's no hot water");
    const water = (await s.cases.openCaseOf(conv.id))!;
    await say(chat, conv.id, "Now it smells of gas near the boiler");
    await say(chat, conv.id, "ok we are outside");
    await say(chat, conv.id, "Yes, everyone");
    await say(chat, conv.id, "It's fine now");
    expect((await s.cases.get(water.id)).status).not.toBe("resolved");
    expect((await notes(s, conv.id)).some((x) => x.includes("It's fine now") && /Nothing was changed/.test(x))).toBe(true);
  });

  it("the hot water and the gas in rules mode: the hot water's yes closes the hot water only; 'It's fine now' closes nothing", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "Hi, there's no hot water in the shower");
    await say(chat, conv.id, "Still not working");
    const water = (await s.cases.openCaseOf(conv.id))!;
    expect(await say(chat, conv.id, "Now it smells of gas near the boiler")).toBe(gasSafety("en"));
    const gas = (await s.cases.openCaseOf(conv.id))!;
    expect(gas.playbookId).toBe("gas_smell");
    await say(chat, conv.id, "We're outside");
    await say(chat, conv.id, "Yes, all of us");
    await confirmStage(s, water.id, "fix_boiler");
    const gasJob = await job(s, gas.id, "gas_check");
    await s.tickets.assign(gasJob.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(gasJob.id, { to: "acknowledged" }, tom);
    await s.workflow.syncGuestStatus(gas.id, { type: "system" });
    await say(chat, conv.id, "Yes, it's hot now, thanks!");
    expect((await s.cases.get(water.id)).status).toBe("resolved");
    expect((await s.cases.get(gas.id)).status).not.toBe("resolved");
    const reply = await say(chat, conv.id, "It's fine now");
    expect((await s.cases.get(gas.id)).status).not.toBe("resolved");
    expect(reply).not.toMatch(/glad/i);
  });

  it("the model's reply streams: the first sentence arrives long before the turn ends", async () => {
    const { s, chat } = withModel([{ text: "The boiler is the white box in the bathroom. Press reset once. Wait two minutes. Then run the hot tap. Tell me how it goes.", delayMs: 40 }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const at: { type: string; ms: number }[] = [];
    const t0 = Date.now();
    for await (const c of chat.turn(conv.id, "There's no hot water") as unknown as AsyncIterable<UIMessageChunk>) at.push({ type: c.type, ms: Date.now() - t0 });
    const first = at.find((x) => x.type === "text-delta")!.ms;
    const last = at.at(-1)!.ms;
    expect(last - first).toBeGreaterThan(300);
    expect(at.filter((x) => x.type === "text-delta").length).toBeGreaterThan(3);
  });

  it("the check does not wait in the queue: 'gas!' behind a slow turn is answered at once, the slow turn's reply is dropped", async () => {
    const { s, chat, prompts } = withModel([{ text: "Great, glad the hot water works! Anything else, just write here. Have a lovely evening.", delayMs: 150 }]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const slow = turn(chat, conv.id, "Thanks, the hot water works");
    await vi.waitFor(() => expect(prompts.length).toBe(1));
    const t0 = Date.now();
    expect(await say(chat, conv.id, "gas!")).toBe(gasSafety("en"));
    expect(Date.now() - t0).toBeLessThan(1000);
    const slowChunks = await slow;
    expect(dropped(slowChunks)).toBe(true);
    expect((await visible(s, conv.id)).map((m) => m.text).join(" ")).not.toContain("Great, glad");
  });

  it("the database down: the safety text reaches the guest with 112, from the words alone", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r_vie", channel: "app_chat" });
    const spy = vi.spyOn(s.conversations, "post").mockRejectedValue(new Error("connection refused"));
    const reply = await say(chat, conv.id, "There is a strong smell of gas");
    expect(reply).toBe(`${gasSafety("en", null as never)}\n\n${nextMessage(GAS_EN, null)}`);
    expect(reply).toContain("Once you are outside, call:\nEmergency: 112");
    spy.mockRestore();
    // The conversation cannot be read: the same.
    const spy2 = vi.spyOn(s.workflow, "dangerTurn").mockRejectedValue(new Error("connection refused"));
    expect(await say(chat, conv.id, "Ich rieche Gas")).toContain("Rufen Sie an, sobald Sie draußen sind:\nNotruf: 112");
    spy2.mockRestore();
  });

  it("a building whose country has no numbers: 'Emergency: 112' in place, never a placeholder, in the message, the status line and the job", async () => {
    const em = orm.em.fork();
    em.create(BuildingSchema, legacyBuilding({ id: "b_ch", name: "Bahnhofstrasse 1", city: "Zurich", address: "Bahnhofstrasse 1, Zürich", country: "CH", gasEmergencyLine: null, serviceCompanies: null }));
    em.create(UnitSchema, legacyUnit({ id: "u_ch", code: "ZRH-1", name: "Unit Zurich", building: "b_ch", owner: "o1", manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", city: "Zurich", floor: 1, bedrooms: 1, maxGuests: 2, access: { type: "keypad", instructions: "Type the code." }, wifi: { ssid: "t" }, appliances: [], houseRules: [], notes: null }));
    em.create(ReservationSchema, legacyReservation({ id: "r_ch", code: "R-CH", unit: "u_ch", guest: { name: "Eva Test", email: "eva@example.com", language: "en" }, checkIn: new Date(Date.now() - 86_400_000), checkOut: new Date(Date.now() + 86_400_000), guests: 1, channel: "direct", status: "in_house", purpose: "leisure" }));
    await em.flush();
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r_ch", channel: "app_chat" });
    const reply = await say(chat, conv.id, "It smells of gas");
    expect(reply).toContain("Once you are outside, call:\nEmergency: 112");
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect(c.guestStatus).toContain("call the fire brigade on 112");
    expect(c.guestStatus).not.toContain("{");
    const j = await job(s, c.id, "gas_check");
    expect(j.description).toContain("fire brigade on 112");
    expect(j.description).not.toContain("{emergency");
  });

  it("the language: the conversation's first; a short Spanish message by the profile, a short French one by its words", async () => {
    const { s, chat } = rules();
    const em = orm.em.fork();
    (await em.findOneOrFail(ReservationSchema, "r2")).guest = legacyReservation({ id: "r2", unit: "u1", guest: { name: "Ben Test", email: "r2@example.com", language: "es" }, checkIn: new Date(), checkOut: new Date() }).guest;
    await em.flush();
    const es = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
    expect(await say(chat, es.id, "Huele a gas")).toBe(gasSafety("es"));
    const fr = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    expect(await say(chat, fr.id, "Ça sent le gaz")).toBe(gasSafety("fr"));
  });

  it("a job a person adds to a danger case gets the generic lines, delivered like any rule line, not as written", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r_vie", channel: "app_chat" });
    await say(chat, conv.id, "Ich rieche Gas in der Küche, es ist ganz stark");
    const c = (await s.cases.openCaseOf(conv.id))!;
    expect((await s.workflow.guestCaseView(c.id)).guestStatusAsWritten).toBe(true);
    await s.tickets.changeStatus((await job(s, c.id, "gas_check")).id, { to: "cancelled" }, tom);
    await s.tickets.create({ caseId: c.id, title: "Check the gas pipe in the cellar", description: "Added by hand.", team: "property_management", scope: { kind: "unit", unitId: "u_vie" }, priority: "p1", slaMinutes: 30, guestFacing: true }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    const view = await s.workflow.guestCaseView(c.id);
    expect(view.guestStatusAsWritten).toBeUndefined();
    expect(view.guestStatus).not.toContain("{");
  });
});

describe("the words of the problem", () => {
  it("a danger case opened and closed before the hot water does not cut its words ('it smells of gas, and the boiler shows F28')", async () => {
    const { s, chat } = rules();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await say(chat, conv.id, "It smells of gas, and the boiler shows F28");
    const gas = (await s.cases.openCaseOf(conv.id))!;
    await s.workflow.resolve({ caseId: gas.id, guestConfirmed: false }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
    await say(chat, conv.id, "And there is no hot water");
    const hot = (await s.cases.openCaseOf(conv.id))!;
    expect(hot.id).not.toBe(gas.id);
    expect(await problemSince(orm.em.fork(), conv.id, hot.id)).toBeNull();
  });
});
