import type { MikroORM } from "@mikro-orm/postgresql";
import { createOpsTools } from "@stayfix/agents";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { localTimeText, withLocalTimes } from "../src/agents/local-times.js";
import { ChatService } from "../src/chat/chat.service.js";
import { CopilotService } from "../src/copilot/copilot.service.js";
import { colleagueReply, moveQuestion, repairOf } from "../src/copilot/rules.js";
import { colleagueReason, plainWords } from "../src/dispatcher/reason.js";
import { UnitSchema } from "../src/entities/index.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { createTestOrm, resetDb, services } from "./db.js";
import { scriptedModel } from "./mock-model.js";
import { dayWord } from "./day-word.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const lena = { type: "staff", staffId: "lena", name: "Lena Meyer" } as const;
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const BERLIN = "Europe/Berlin";
const clock = (d: Date) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: BERLIN }).format(d);

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
});

function setup(model?: ReturnType<typeof scriptedModel>["model"]) {
  const s = services(orm);
  const board = new JobViewService(orm.em, s.conversations);
  const rooms = new RoomFactsService(orm.em, s.conversations, board);
  const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments));
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model, board, apartments);
  return { s, agents, rooms, copilot: new CopilotService(rooms, s.workflow, agents, s.relocation) };
}

async function wifiCase(s: ReturnType<typeof services>) {
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The Wi-Fi is down and I have a call at 9.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, agent);
  return { conv, c, chat: tickets.find((t) => t.guestFacing)! };
}

async function hotWater(s: ReturnType<typeof services>) {
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water!", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  return { conv, c, fix: tickets.find((t) => t.guestFacing)! };
}

describe("1. the reply draft is never stale", () => {
  it("says the rules draft is refining while a model has not written for this state, and not without a model", async () => {
    const { model } = scriptedModel([{ text: JSON.stringify({ suggestedReply: "Hi Anna, I'm Lena. I'm checking the line now.", watchOuts: [] }) }]);
    const { s, copilot } = setup(model);
    const { conv } = await wifiCase(s);
    const reader = { name: "Lena Meyer" };
    const quick = await copilot.suggest(conv.id, { rulesOnly: true, reader });
    expect(quick).toMatchObject({ source: "rules", refining: true });
    const refined = await copilot.suggest(conv.id, { reader });
    expect(refined).toMatchObject({ source: "model", suggestedReply: "Hi Anna, I'm Lena. I'm checking the line now." });
    expect(refined.refining).toBeUndefined();
    // Cached for this state: the quick answer is the model's, nothing is refining.
    const again = await copilot.suggest(conv.id, { rulesOnly: true, reader });
    expect(again).toMatchObject({ source: "model", suggestedReply: "Hi Anna, I'm Lena. I'm checking the line now." });
    expect(again.refining).toBeUndefined();
    // A new guest message is a new state: refining again.
    await s.conversations.post(conv.id, { role: "guest", text: "Any news?", audience: "everyone" }, { type: "guest" });
    expect((await copilot.suggest(conv.id, { rulesOnly: true, reader })).refining).toBe(true);

    const plain = setup();
    expect((await plain.copilot.suggest(conv.id, { rulesOnly: true, reader })).refining).toBe(false);
  });
});

describe("2. the rules draft names roles, never another colleague", () => {
  it("says 'the technician' for the repair", async () => {
    const { s, copilot } = setup();
    const { conv, fix } = await hotWater(s);
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, lena);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Heat exchanger is cracked" }, tom);
    const d = await copilot.suggest(conv.id, { reader: { name: "Lena Meyer" } });
    expect(d.suggestedReply).toBe("Hi Anna, I'm Lena. The technician has the boiler. It is on hold and will take longer than planned. I'll write to you here when I know more.");
    expect(d.suggestedReply).not.toMatch(/Tom/);
  });
  it("says 'a colleague' for chat work someone else has", async () => {
    const other = setup();
    const w = await wifiCase(other.s);
    await other.s.tickets.assign(w.chat.id, { assignee: "Mia Schulz" }, lena);
    const wd = await other.copilot.suggest(w.conv.id, { reader: { name: "Lena Meyer" } });
    expect(wd.suggestedReply).not.toMatch(/Mia/);
    expect(wd.suggestedReply).toContain("A colleague from our team is looking into this");
  });
});

describe("3. a set time is used (Wi-Fi)", () => {
  it("drafts the playbook's line with the time, never the colleague's previous message, and the model's draft replaces it", async () => {
    const modelDraft = "Hi Anna, I'm Lena, a real person on our team. I know your call is at 9. I'm looking into this now and will write again here shortly.";
    const { model, prompts } = scriptedModel([
      { text: JSON.stringify({ suggestedReply: modelDraft, watchOuts: [] }) },
      { text: () => JSON.stringify({ suggestedReply: "No news yet, Anna, but we still expect it back by 19:15.", watchOuts: [] }) },
    ]);
    const { s, copilot } = setup(model);
    const { conv, chat } = await wifiCase(s);
    const reader = { name: "Lena Meyer" };
    // Lena sends the model's first draft and so has the job (N9); she sets a time.
    expect((await copilot.suggest(conv.id, { reader })).suggestedReply).toBe(modelDraft);
    await s.conversations.post(conv.id, { role: "staff", text: modelDraft, audience: "everyone", author: { id: "lena", name: "Lena Meyer" } }, lena);
    await s.tickets.assign(chat.id, { assignee: "Lena Meyer" }, lena);
    const eta = new Date(Date.now() + 45 * 60_000);
    await s.tickets.setEta(chat.id, { eta: eta.toISOString() }, lena);
    await s.conversations.post(conv.id, { role: "guest", text: "Any news?", audience: "everyone" }, { type: "guest" });

    // The rules draft: the time, in the playbook's words, not "I'm looking into this now" again.
    const quick = await copilot.suggest(conv.id, { rulesOnly: true, reader });
    expect(quick.suggestedReply).toBe(`We expect it back by ${clock(eta)}.`);
    expect(modelDraft).not.toContain(quick.suggestedReply);
    expect(quick.refining).toBe(true);
    // The model is asked for this state (a new prompt, not the cached first one) and its draft is served.
    const refined = await copilot.suggest(conv.id, { reader });
    expect(prompts).toHaveLength(2);
    expect(JSON.stringify(prompts[1])).toContain("“Any news?”");
    expect(JSON.stringify(prompts[1])).toContain(`expected ${dayWord(eta, BERLIN)} at ${clock(eta)}`);
    expect(refined).toMatchObject({ source: "model", suggestedReply: "No news yet, Anna, but we still expect it back by 19:15." });

    // Once she said the time, the rules draft does not say it again.
    await s.conversations.post(conv.id, { role: "staff", text: `We expect it back by ${clock(eta)}.`, audience: "everyone", author: { id: "lena", name: "Lena Meyer" } }, lena);
    await s.conversations.post(conv.id, { role: "guest", text: "Thanks. Any news?", audience: "everyone" }, { type: "guest" });
    expect((await setup().copilot.suggest(conv.id, { reader })).suggestedReply).toBe("");
  });
});

describe("4. ask the guest first", () => {
  it("writes the move question from facts: why, the apartment by name and address, its size; never a time from words", async () => {
    const { s, copilot } = setup();
    const em = orm.em.fork();
    const u2 = await em.findOneOrFail(UnitSchema, "u2");
    u2.name = "Spacious 3-bedroom in Oranienstraße";
    u2.bedrooms = 3;
    u2.maxOccupancy = 6;
    await em.flush();
    const { conv, fix } = await hotWater(s);
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, lena);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 30 * 60_000).toISOString() }, tom);
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part arrives tomorrow at 7 am, costs €15.00" }, tom);

    const { text } = await copilot.moveQuestion(conv.id, "U2");
    expect(text).toBe(
      "Hi Anna, the repair of the boiler is on hold and will take longer than planned. We can move you tonight to Spacious 3-bedroom in Oranienstraße, Test 1, Berlin (in the same building): 3 bedrooms, sleeps up to 6, free for the rest of your stay. Everything else about your booking stays the same. Shall we?",
    );
    // Never a unit code, a ticket key, or a time read from the technician's words.
    // The technician's time is written "7 am", a form the brief never uses (it writes 24-hour HH:MM), so
    // no acceptance or ETA time can collide with it at any hour.
    expect(text).not.toMatch(/\bU[12]\b|SF-\d+|R-\d+|7 am|15/);

    // The copilot gets the technician's words as an internal note, quoted, with who wrote them; the job has no time.
    const { model, prompts } = scriptedModel([{ text: JSON.stringify({ suggestedReply: "x", watchOuts: [] }) }]);
    await setup(model).copilot.suggest(conv.id);
    const brief = JSON.stringify(prompts[0]);
    const facts = brief.slice(brief.indexOf("Facts of the case"), brief.indexOf("Playbook-based draft"));
    const [forReply, internal] = facts.split("Internal, never mention to the guest:");
    expect(forReply).toContain("a technician: someone has it, blocked, no time set");
    expect(forReply).not.toContain("7 am");
    expect(forReply).not.toContain("Part arrives");
    expect(forReply).not.toMatch(/€\s?15/);
    expect(internal).toContain("Tom Weber wrote when blocking the guest's work (a technician): “Part arrives tomorrow at 7 am, costs €15.00”");
    expect(brief).toContain("as something expected, not promised, and nothing about costs, owners or suppliers");
  });

  it("picks the repair over the chat job, and says 'takes longer' only when it is blocked or late", () => {
    const now = new Date("2026-11-26T17:30:00Z"); // 18:30 in Berlin
    const ticket = (over: Record<string, unknown>) => ({ id: "t", team: "property_management", guestFacing: true, status: "acknowledged", eta: null, dueAt: null, ...over }) as never;
    const chat = ticket({ id: "chat", team: "guest_communication", status: "blocked" });
    const option = { name: "Kreuzberg 204", address: "Oranienstraße 18", bedrooms: 2, maxGuests: 4, sameBuilding: false };
    const ask = (tickets: never[]) => moveQuestion({ guest: "Mei", option, tickets, appliance: "boiler", now, tz: BERLIN });
    expect(repairOf([chat, ticket({ id: "fix" })])).toMatchObject({ id: "fix" });
    expect(repairOf([chat])).toMatchObject({ id: "chat" });
    // On time, no arrival time: not fixed yet (the blocked chat job is not the repair).
    expect(ask([chat, ticket({})])).toMatch(/^Hi Mei, the repair of the boiler is not fixed yet\. We can move you tonight to Kreuzberg 204, Oranienstraße 18: 2 bedrooms, sleeps up to 4/);
    // Past its due time: takes longer.
    expect(ask([ticket({ dueAt: "2026-11-26T17:00:00Z" })])).toContain("the repair of the boiler takes longer than planned. We can");
    // Its own arrival time, in the future: said.
    expect(ask([ticket({ eta: "2026-11-27T09:00:00Z" })])).toContain("the repair of the boiler is not fixed yet: a technician is expected tomorrow at 10:00.");
    // An arrival time that has passed, or one on a blocked ticket: no time.
    expect(ask([ticket({ eta: "2026-11-26T17:00:00Z" })])).toContain("the repair of the boiler is not fixed yet. We can");
    expect(ask([ticket({ status: "blocked", eta: "2026-11-27T09:00:00Z" })])).toContain("the repair of the boiler is on hold and will take longer than planned. We can");
    // Without a time, never a claim that there is none: the technician may have said one in words.
    for (const t of [ticket({}), ticket({ dueAt: "2026-11-26T17:00:00Z" }), ticket({ status: "blocked" })]) expect(ask([t])).not.toMatch(/don't have a time|no time/);
  });
});

describe("5. times given to a model are local", () => {
  it("writes local text a model can repeat", () => {
    const now = new Date("2026-11-26T17:40:00Z");
    expect(localTimeText(new Date("2026-11-26T18:08:00Z"), BERLIN, now)).toBe("19:08 today");
    expect(localTimeText(new Date("2026-11-27T11:00:00Z"), BERLIN, now)).toBe("12:00 tomorrow (Fri 27 Nov)");
    expect(localTimeText(new Date("2026-11-29T11:00:00Z"), BERLIN, now)).toBe("Sun 29 Nov, 12:00");
    const v = withLocalTimes({ eta: "2026-11-26T18:08:00.000Z", place: { city: "Vienna" }, nested: [{ at: "2026-11-27T11:00:00.000Z" }], reservationCode: "R-1" }, { now, drop: ["reservationCode"] });
    expect(v).toEqual({ eta: "2026-11-26T18:08:00.000Z", etaLocal: "19:08 today", place: { city: "Vienna" }, nested: [{ at: "2026-11-27T11:00:00.000Z", atLocal: "12:00 tomorrow (Fri 27 Nov)" }] });
  });

  it("gives Ask Fixie's tools each time as local text beside the ISO field, and no reservation codes", async () => {
    const { s, agents } = setup();
    const { fix } = await hotWater(s);
    const eta = new Date(Date.now() + 40 * 60_000);
    await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, tom);
    const tools = createOpsTools(agents.deps.ops);
    const found = (await tools.find_tickets.execute!({ unitCode: "U1" }, {} as never)) as { key: string; eta: string; etaLocal: string }[];
    const mine = found.find((t) => t.key === fix.key)!;
    expect(mine.eta).toBe(eta.toISOString());
    expect(mine.etaLocal).toBe(localTimeText(eta, BERLIN));
    expect(mine.etaLocal).toContain(clock(eta));
    const one = JSON.stringify(await tools.get_ticket.execute!({ key: fix.key }, {} as never));
    expect(one).toContain(`"etaLocal":"${localTimeText(eta, BERLIN)}"`);
    expect(one).toMatch(/"atLocal":"\d\d:\d\d today"/); // the timeline
    expect(one).not.toContain("R-1");
    const flat = JSON.stringify(await tools.get_apartment.execute!({ code: "U1" }, {} as never));
    expect(flat).toContain("checkOutLocal");
    expect(flat).not.toContain("R-1");
  });

  it("gives the concierge the checkout as local text in its note and its tools", async () => {
    const { model, prompts } = scriptedModel([{ text: "OK." }]);
    const { s, agents } = setup(model);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const stay = await agents.modelDeps.concierge.stayContext({ conversationId: conv.id, reservationId: "r1" });
    const checkOut = new Date(stay.reservation.checkOut);
    expect((stay.reservation as unknown as { checkOutLocal: string }).checkOutLocal).toBe(localTimeText(checkOut, BERLIN));
    // The rules concierge keeps the plain contract.
    expect("checkOutLocal" in (await agents.deps.concierge.stayContext({ conversationId: conv.id, reservationId: "r1" })).reservation).toBe(false);

    const chat = new ChatService(agents, s.conversations);
    const stream = chat.turn(conv.id, "Hello");
    const reader = stream.getReader();
    while (!(await reader.read()).done);
    const note = JSON.stringify(prompts[0]);
    expect(note).toContain(`checkOutLocal\\":\\"${localTimeText(checkOut, BERLIN)}`);
    expect(note).toContain("Say and write the Local one");
  });
});

describe("6. internal words in what people read", () => {
  it("turns team kinds into plain words", () => {
    expect(plainWords("Right now only guest_communication tickets are open, so nobody is going on site.")).toBe("Right now only guest communication tickets are open, so nobody is going on site.");
    expect(plainWords("Open a property_management ticket to bring a hotspot.")).toBe("Open a Property Management ticket to bring a hotspot.");
    expect(plainWords("Give it to property_management.")).toBe("Give it to Property Management.");
    expect(plainWords("Ask the property_management team.")).toBe("Ask the Property Management team.");
    expect(plainWords("guest_communication should call the guest.")).toBe("guest communication should call the guest.");
    expect(plainWords("The guest comms team knows.")).toBe("The guest communication team knows.");
    expect(plainWords("It is in_progress and waits for owner_approval.")).toBe("It is in progress and waits for owner approval.");
    expect(plainWords("Maintenance has the boiler.")).toBe("Maintenance has the boiler.");
  });
  it("is part of a suggestion's reason", () => {
    expect(colleagueReason("only guest_communication tickets are open, so nobody brings a backup.", { tickets: [] })).toBe("Only guest communication tickets are open, so nobody brings a backup.");
  });
});

describe("past times and the cache", () => {
  it("does not say a time that has passed on work done in the chat", () => {
    const d = { messages: [] } as never;
    const t = (eta: string) => ({ team: "guest_communication", status: "acknowledged", eta, assignee: "Lena Meyer" }) as never;
    const now = new Date("2026-11-26T17:30:00Z");
    const fmt = (iso: string) => clock(new Date(iso));
    expect(colleagueReply(d, "Anna", { name: "Lena Meyer" }, t("2026-11-26T18:00:00Z"), null, fmt, "We expect it back by {eta}.", now)).toBe("Hi Anna, I'm Lena. We expect it back by 19:00.");
    expect(colleagueReply(d, "Anna", { name: "Lena Meyer" }, t("2026-11-26T17:00:00Z"), null, fmt, "We expect it back by {eta}.", now)).toBe("Hi Anna, I'm Lena. I'm looking into this now and will write again here shortly.");
  });

  it("asks the model again when only the facts change and the rules draft does not (an internal job accepted)", async () => {
    const { model, prompts } = scriptedModel([
      { text: JSON.stringify({ suggestedReply: "First.", watchOuts: [] }) },
      { text: JSON.stringify({ suggestedReply: "Second.", watchOuts: [] }) },
    ]);
    const { s, copilot } = setup(model);
    const { conv, c } = await hotWater(s);
    const check = await s.tickets.create(
      { caseId: c.id, title: "Check the boiler pressure log", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false },
      lena,
    );
    const reader = { name: "Lena Meyer" };
    const draft = (await copilot.suggest(conv.id, { rulesOnly: true, reader })).suggestedReply;
    expect((await copilot.suggest(conv.id, { reader })).suggestedReply).toBe("First.");
    expect((await copilot.suggest(conv.id, { rulesOnly: true, reader })).source).toBe("model"); // cached

    await s.tickets.assign(check.id, { assignee: "Tom Weber" }, lena);
    await s.tickets.changeStatus(check.id, { to: "acknowledged" }, tom);
    const after = await copilot.suggest(conv.id, { rulesOnly: true, reader });
    expect(after.suggestedReply).toBe(draft); // the rules draft did not change
    expect(after).toMatchObject({ source: "rules", refining: true }); // but the facts did: not the old refinement
    expect((await copilot.suggest(conv.id, { reader })).suggestedReply).toBe("Second.");
    expect(prompts).toHaveLength(2);
    expect(JSON.stringify(prompts[1])).toContain("“Check the boiler pressure log” (");
    expect(JSON.stringify(prompts[1])).toContain("Tom has it, accepted");
  });
});
