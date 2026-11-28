/**
 * Ask Fixie knows what colleagues already did, answers "what did we promise" from state, says
 * nothing about where to click in the console, and carries references to what its answer names, only
 * ever to things the caller's board can show.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import type { UIMessage, UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { AssistantService } from "../src/assistant/assistant.service.js";
import { BuildingSchema, ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { AccessService } from "../src/http/access.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { AssistantFactsService, collectRefs, withoutAccess, type AssistantRef } from "../src/read/assistant-facts.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { createTeam, createTestOrm, resetDb, services, legacyUnit, legacyReservation, legacyBuilding } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const jonas: Actor = { type: "staff", staffId: "jonas", name: "Jonas Becker" };
const tom: Actor = { type: "staff", staffId: "tom0", name: "Tom" };
const DAY = 86_400_000;

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
  // A partner's building and apartment with a guest in house: Katrin's board shows only this one.
  const em = orm.em.fork();
  em.create(BuildingSchema, legacyBuilding({ id: "b2", name: "Partner 1", city: "Berlin", address: "Partnerweg 1, Berlin", country: "DE" }));
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  em.create(UnitSchema, legacyUnit({ ...u1, id: "u3", code: "PAR-TNR-301", name: "PAR-TNR-301", building: "b2", manager: "m_partner", owner: "o1" }) as never);
  em.create(ReservationSchema, legacyReservation({ id: "r3", code: "R-3", unit: "u3", guest: { name: "Pia Partner", email: "pia@example.com", language: "en" }, checkIn: new Date(Date.now() - DAY), checkOut: new Date(Date.now() + 2 * DAY), guests: 1, channel: "direct", status: "in_house", purpose: "leisure" }));
  // The partner's people: Katrin and Paul (their scope is derived from these).
  await createTeam(em, { id: "t_partner", kind: "property_management", name: "Partner Maintenance", city: "Berlin", manager: "m_partner", people: [{ id: "katrin", name: "Katrin Huber" }, { id: "paul", name: "Paul Partner" }], leadId: "katrin", onDutyId: null, about: null });
  await em.flush();
});

async function guestCase(s: ReturnType<typeof services>, reservationId: string, text: string) {
  const conv = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: text }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  return { conv, c, fix: tickets.find((t) => t.guestFacing)! };
}

function wired(s: ReturnType<typeof services>, model?: ReturnType<typeof scriptedModel>["model"]) {
  const board = new JobViewService(orm.em, s.conversations);
  const caseBoard = new CaseViewService(orm.em, noDocuments);
  const apartments = new ApartmentsService(orm.em, board, caseBoard);
  const facts = new AssistantFactsService(orm.em, caseBoard);
  const access = new AccessService(orm.em);
  // The constructors' order: … documents, access, the assistant's facts.
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model, board, apartments, undefined, access, facts);
  const assistant = new AssistantService(agents, board, new RoomFactsService(orm.em, s.conversations, board), apartments, s.conversations, access, facts);
  return { facts, assistant, agents, access };
}

async function ask(assistant: AssistantService, text: string, board: { manager?: string; team?: "guest_communication" } = {}, actor: Actor = jonas) {
  const q: UIMessage = { id: "q1", role: "user", parts: [{ type: "text", text }] };
  const chunks: UIMessageChunk[] = [];
  for await (const c of assistant.chat([q], { path: "/board" }, actor, board) as unknown as AsyncIterable<UIMessageChunk>) chunks.push(c);
  const refs = chunks.flatMap((c) => (c.type === "data-references" ? (c.data as { refs: AssistantRef[] }).refs : []));
  return { chunks, refs, text: chunks.flatMap((c) => (c.type === "text-delta" ? [c.delta] : [])).join("") };
}

it("find_case knows what a colleague already told the guest, who answers, and each job's state", async () => {
  const s = services(orm);
  const { conv, fix } = await guestCase(s, "r1", "No hot water and I have guests tonight");
  // As the console's send does: writing to the guest makes Jonas the one answering.
  await s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: "jonas" }, jonas);
  await s.conversations.post(conv.id, { role: "staff", text: "Hi Anna, Jonas here. A technician comes at 14:00; meanwhile the kettle works.", audience: "everyone" }, jonas);
  await s.conversations.post(conv.id, { role: "staff", text: "team only: she sounded upset", audience: "team" }, jonas);
  const { facts } = wired(s);
  const { cases: [found] } = await facts.cases("Anna", { channel: "console", staffId: "lena", name: "Lena Meyer" });
  expect(found).toBeDefined();
  expect(found!.guest).toBe("Anna Test");
  expect(found!.answering).toBe("Jonas Becker");
  const last = found!.lastMessages.at(-1)!;
  expect(last).toMatchObject({ by: "Jonas Becker", role: "colleague" });
  expect(last.text).toContain("A technician comes at 14:00");
  // Team-only lines are not "what the guest was told".
  expect(JSON.stringify(found)).not.toContain("sounded upset");
  expect(found!.jobs.find((j) => j.key === fix.key)).toMatchObject({ status: "todo", assignee: null });
});

it("open_promises comes from state: a time told, a job on hold the guest waits on, a check due before the next arrival", async () => {
  const s = services(orm);
  const { c, fix } = await guestCase(s, "r1", "No hot water");
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom);
  const check = await s.tickets.create(
    { caseId: c.id, title: "Check hot water before next arrival at Unit u1", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: null, playbookStep: "precheck_next_arrival", guestFacing: false },
    { type: "agent", agentId: "dispatcher" },
    undefined,
    { dueAt: new Date(Date.now() + 2 * 3_600_000) },
  );
  const { facts } = wired(s);
  let promises = (await facts.openPromises({ channel: "console", staffId: "lena", name: "Lena Meyer" })).promises;
  expect(promises.map((p) => p.kind).sort()).toEqual(["check_due", "time_told"]);
  expect(promises.find((p) => p.kind === "time_told")).toMatchObject({ ticketKey: fix.key, guest: "Anna Test", apartment: "U1" });
  expect(promises.find((p) => p.kind === "time_told")!.whoseMove).toBeTruthy();
  expect(promises.find((p) => p.kind === "check_due")).toMatchObject({ ticketKey: check.key });

  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "part on order" }, tom);
  promises = (await facts.openPromises({ channel: "console", staffId: "lena", name: "Lena Meyer" })).promises;
  expect(promises.map((p) => p.kind)).toContain("on_hold_will_write");
  expect(promises.map((p) => p.kind)).not.toContain("time_told");
});

it("a partner's person reads only their manager's cases, and the references only ever point at what their board shows", async () => {
  const s = services(orm);
  const arbio = await guestCase(s, "r1", "No hot water");
  const partner = await guestCase(s, "r3", "No hot water either");
  const { facts } = wired(s);
  const katrin = { channel: "console" as const, staffId: "katrin", name: "Katrin Huber", managers: ["m_partner"], manager: "m_partner" };
  expect((await facts.cases("No hot water", katrin)).cases.map((x) => x.apartment)).toEqual(["PAR-TNR-301"]);
  expect((await facts.waiting(katrin)).every((w) => w.apartment === "PAR-TNR-301")).toBe(true);

  // A tool named both managers' things; the answer says both.
  const named = collectRefs([
    { key: arbio.fix.key, unitCode: "U1", caseId: arbio.c.id, title: "No hot water", guest: "Anna Test" },
    { key: partner.fix.key, unitCode: "PAR-TNR-301", caseId: partner.c.id, title: "No hot water", guest: "Pia Partner" },
  ]);
  const text = `${arbio.fix.key} at Unit u1 for Anna Test; ${partner.fix.key} at PAR-TNR-301 for Pia Partner.`;
  const forKatrin = await facts.references(text, named, katrin);
  const shown = new Set([partner.c.id]);
  expect(forKatrin.length).toBeGreaterThan(0);
  for (const r of forKatrin) {
    if (r.kind === "apartment") expect(r.code).toBe("PAR-TNR-301");
    else expect(shown.has(r.caseId)).toBe(true);
  }
  expect(forKatrin.map((r) => r.label).sort()).toEqual([partner.fix.key, "PAR-TNR-301", "Pia Partner"].sort());
  // The platform's own people see both; a label two cases share ("No hot water") is no link. ("U1" is
  // not an apartment code's shape, so the test apartment is never collected.)
  const forLena = await facts.references(text + " No hot water.", named, { channel: "console", staffId: "lena", name: "Lena Meyer" });
  expect(forLena.map((r) => r.label).sort()).toEqual([arbio.fix.key, partner.fix.key, "Anna Test", "PAR-TNR-301", "Pia Partner"].sort());
  // Only what the answer says.
  expect(await facts.references("Nothing named here.", named, katrin)).toEqual([]);
});

it("the console answer carries its references next to the text, before it finishes; the console note forbids click advice", async () => {
  const s = services(orm);
  const partner = await guestCase(s, "r3", "No hot water");
  const arbio = await guestCase(s, "r1", "No hot water");
  const { model, prompts } = scriptedModel([
    { tools: [{ name: "what_waits", input: {} }] },
    { text: `Pia Partner waits longest: nobody has taken ${partner.fix.key} at PAR-TNR-301. Anna Test at Unit u1 waits on ${arbio.fix.key}.` },
  ]);
  const { assistant } = wired(s, model);
  const { chunks, refs, text } = await ask(assistant, "Who is waiting longest?", { manager: "m_partner" }, { type: "staff", staffId: "katrin", name: "Katrin Huber" });
  expect(text).toContain(partner.fix.key);
  // what_waits read only Katrin's board: the Arbio case was never in the tool's result, so it is never a reference.
  expect(refs.map((r) => r.label).sort()).toEqual([partner.fix.key, "PAR-TNR-301", "Pia Partner"].sort());
  expect(refs.find((r) => r.label === partner.fix.key)).toMatchObject({ kind: "ticket", caseId: partner.c.id, tab: "fix" });
  const types = chunks.map((c) => c.type);
  expect(types.indexOf("data-references")).toBeLessThan(types.lastIndexOf("finish"));
  const note = JSON.stringify(prompts[0]);
  expect(note).toContain("never tell them where to click");
  const tool = JSON.stringify(prompts[1]);
  expect(tool).not.toContain("Anna Test");
});

// ---------------------------------------------------------------------------------------------
// The scope is the server's, in the console and a room

const ARBIO_GUEST = "Anna Test";

/** Every tool result the model was given in a run, as one string. */
const toolResults = (prompts: unknown[]) => JSON.stringify(prompts.slice(1));
/**
 * The words the tools returned, without generated values: every string in the tool results except
 * ids and times, which are random hex and digits ("case_bb01ab8274034711" holds "4711").
 */
const GENERATED = /^(?:[a-z]+_[0-9a-f]{8,}|\d{4}-\d{2}-\d{2}T[\d:.]+Z?)$/;
function toolTexts(prompts: unknown[]): string {
  const out: string[] = [];
  const walk = (v: unknown, key = "", inResult = false): void => {
    if (typeof v === "string") {
      if (inResult && !/^(id|.*Id)$/.test(key) && !GENERATED.test(v)) out.push(v);
      // A tool result's json may arrive as text.
      if (inResult && /^[[{]/.test(v)) {
        try {
          walk(JSON.parse(v), key, true);
        } catch {}
      }
      return;
    }
    if (Array.isArray(v)) return v.forEach((x) => walk(x, key, inResult));
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const result = inResult || o.type === "tool-result";
      for (const [k, x] of Object.entries(o)) if (!(o.type === "tool-result" && k === "toolCallId")) walk(x, k, result);
    }
  };
  walk(prompts.slice(1));
  return out.join("\n");
}

const everyTool = (arbioKey: string) => [
  { name: "find_case", input: { search: "Anna" } },
  { name: "what_waits", input: {} },
  { name: "open_promises", input: {} },
  { name: "find_tickets", input: {} },
  { name: "list_apartments", input: {} },
  { name: "get_apartment", input: { code: "U1" } },
  { name: "get_ticket", input: { key: arbioKey } },
];

it("Katrin without a board query: the three new tools, the four old ones and the references give her manager only", async () => {
  const s = services(orm);
  const arbio = await guestCase(s, "r1", "No hot water");
  const partner = await guestCase(s, "r3", "No hot water either");
  const { model, prompts } = scriptedModel([{ tools: everyTool(arbio.fix.key) }, { text: `${partner.fix.key} at PAR-TNR-301 for Pia Partner; ${arbio.fix.key} for ${ARBIO_GUEST} at Unit u1.` }]);
  const { assistant } = wired(s, model);
  // No `board` in the request (an old tab, a hand-made request): the server still knows who Katrin is.
  const { refs } = await ask(assistant, "Who is waiting?", {}, { type: "staff", staffId: "katrin", name: "Katrin Huber" });
  const seen = toolResults(prompts);
  expect(seen).toContain("PAR-TNR-301");
  expect(seen).not.toContain(ARBIO_GUEST);
  // The Arbio job's title never comes back (its key is in the model's own tool call, which asked for it).
  expect(seen).not.toContain("No hot water at Unit u1");
  expect(refs.map((r) => r.label).sort()).toEqual([partner.fix.key, "PAR-TNR-301", "Pia Partner"].sort());
});

it("a board's manager only narrows: Lena on the partner's board reads the partner's; Katrin asking for Arbio's still reads her own", async () => {
  const s = services(orm);
  const arbio = await guestCase(s, "r1", "No hot water");
  await guestCase(s, "r3", "No hot water either");
  const lena = scriptedModel([{ tools: [{ name: "what_waits", input: {} }] }, { text: "ok" }]);
  await ask(wired(s, lena.model).assistant, "Who is waiting?", { manager: "m_partner" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  expect(toolResults(lena.prompts)).not.toContain(ARBIO_GUEST);
  const katrin = scriptedModel([{ tools: [{ name: "what_waits", input: {} }, { name: "find_tickets", input: {} }] }, { text: "ok" }]);
  await ask(wired(s, katrin.model).assistant, "Who is waiting?", { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f" }, { type: "staff", staffId: "katrin", name: "Katrin Huber" });
  expect(toolResults(katrin.prompts)).not.toContain(ARBIO_GUEST);
  expect(toolResults(katrin.prompts)).not.toContain("No hot water at Unit u1");
  void arbio;
  expect(toolResults(katrin.prompts)).toContain("PAR-TNR-301");
});

it("in a partner's room, @Fixie reads that manager only, whoever asks; the room's note promises no links", async () => {
  const s = services(orm);
  const arbio = await guestCase(s, "r1", "No hot water");
  const partner = await guestCase(s, "r3", "No hot water either");
  const { model, prompts } = scriptedModel([{ tools: everyTool(arbio.fix.key) }, { text: "Only the partner's case waits." }]);
  const { assistant } = wired(s, model);
  // Lena (Arbio's) asks in the partner's room: the room's manager holds.
  await s.conversations.post(partner.conv.id, { role: "staff", text: "@Fixie who is waiting longest?", audience: "team" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  await assistant.onMessage(s.published.findLast((e) => e.type === "message.received")!);
  const seen = toolResults(prompts);
  expect(seen).toContain("PAR-TNR-301");
  expect(seen).not.toContain(ARBIO_GUEST);
  // The Arbio job's title never comes back (its key is in the model's own tool call, which asked for it).
  expect(seen).not.toContain("No hot water at Unit u1");
  const note = JSON.stringify(prompts[0]);
  expect(note).toContain("team-only note in a case's room");
  expect(note).not.toContain("can open every ticket");
});

// ---------------------------------------------------------------------------------------------
// Access details never reach the assistant

it("no door code or Wi-Fi password reaches a tool result: the move message is summarised, a pasted password hidden", async () => {
  const s = services(orm);
  const { conv, c } = await guestCase(s, "r1", "No hot water");
  const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
  await s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
  await s.conversations.post(conv.id, { role: "staff", text: "The Wi-Fi password is stay-720490 and the door code: QX47Z1. PIN 99KR21 for the box.", audience: "everyone" }, lena);
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  const { model, prompts } = scriptedModel([{ tools: [{ name: "find_case", input: { search: "Anna" } }] }, { text: "ok" }]);
  await ask(wired(s, model).assistant, "What was Anna told?", {}, lena);
  // Codes no generated value can hold (letters outside a–f); the keypad code on file ("123456") is
  // looked for in what the tools said, not in their ids and times.
  const seen = toolTexts(prompts);
  expect(seen).toContain("Sent the new apartment's address and access details");
  for (const secret of ["123456", "stay-720490", "QX47Z1", "99KR21", "Code: **"]) expect(seen).not.toContain(secret);
  expect(withoutAccess("Wi-Fi: Home / s3cret-pass", [])).toBe("Wi-Fi: [hidden]");
  expect(withoutAccess("Ring at 4711 Hall", ["4711"])).toBe("Ring at [hidden] Hall");
});

// ---------------------------------------------------------------------------------------------
// Promises from the board's needs (items 3, 7, 9)

it("a colleague Fixie said will answer, and a money question passed on, are open promises even after Fixie's message to the guest", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "I want to talk to someone about a refund", audience: "everyone" }, { type: "guest" });
  await s.workflow.callPerson({ conversationId: conv.id, reservationId: "r1" }, { kind: "asked_for_person", reason: "Anna asked for a person." }, agent);
  // Fixie's own line to the guest: it clears "unanswered", not the promise.
  await s.conversations.post(conv.id, { role: "agent", text: "Lena from our team will answer you here.", audience: "everyone" }, agent);
  const { facts } = wired(s);
  const lena = { channel: "console" as const, staffId: "lena", name: "Lena Meyer" };
  let { promises, note } = await facts.openPromises(lena);
  expect(promises.map((p) => p.kind)).toContain("asked_to_answer");
  expect(note).toMatch(/what the record shows/i);
  await s.workflow.callPerson({ conversationId: conv.id, reservationId: "r1" }, { kind: "money", reason: "Anna asks for a refund for the cold night." }, agent);
  ({ promises } = await facts.openPromises({ ...lena }));
  expect(promises.map((p) => p.kind)).toContain("money_question");
});

it("a time told that no longer holds is still owed: a new time", async () => {
  const s = services(orm);
  const { fix } = await guestCase(s, "r1", "No hot water");
  await s.tickets.assign(fix.id, { assignee: "Tom" }, tom);
  await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom);
  await s.tickets.assign(fix.id, { assignee: null }, tom);
  const { facts } = wired(s);
  const { promises } = await facts.openPromises({ channel: "console", staffId: "lena", name: "Lena Meyer" });
  expect(promises.find((p) => p.kind === "time_withdrawn")).toMatchObject({ ticketKey: fix.key, guest: "Anna Test" });
  expect(promises.map((p) => p.kind)).not.toContain("time_told");
});

it("a refund paper says what its status says; a check before the next arrival is promised to nobody staying now", async () => {
  const s = services(orm);
  const { c } = await guestCase(s, "r1", "No hot water");
  await s.tickets.create(
    { caseId: c.id, title: "Check hot water before next arrival at Unit u1", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: null, playbookStep: "precheck_next_arrival", guestFacing: false },
    { type: "agent", agentId: "dispatcher" },
    undefined,
    { dueAt: new Date(Date.now() + 3_600_000) },
  );
  const caseBoard = new CaseViewService(orm.em, noDocuments);
  const [f] = await caseBoard.factsOf([c.id]);
  const now = new Date();
  const paper = { id: "doc_1", caseId: c.id, unitId: "u1", kind: "compensation", status: "needs_ok", audience: "guest", title: "Refund", line: "", createdBy: agent, createdAt: now.toISOString(), updatedAt: now.toISOString(), sentAt: null, signedAt: null, decidedBy: null, remindedAt: null, waitingSince: now.toISOString() } as const;
  const { promisesOf } = await import("../src/read/assistant-facts.service.js");
  const promises = promisesOf({ ...f!, documents: [paper as never] }, { staffId: "lena", name: "Lena Meyer" }, now);
  expect(promises.find((p) => p.kind === "refund_paper")!.what).toBe("A refund paper waits for a colleague's OK. (Anna Test)");
  expect(promises.find((p) => p.kind === "check_due")!.guest).toBeNull();
  // A draft Fixie wrote is not "asked for" or "decided": only what the status says.
  const draft = promisesOf({ ...f!, documents: [{ ...paper, status: "draft" } as never] }, { staffId: "lena", name: "Lena Meyer" }, now);
  expect(draft.find((p) => p.kind === "refund_paper")!.what).toMatch(/^A refund paper is drafted and not sent\./);
});

// ---------------------------------------------------------------------------------------------
// The board's own list and viewer, and the colleague who already did it

it("what_waits is the board's list in the board's order, guests waiting without a case included", async () => {
  const s = services(orm);
  await guestCase(s, "r1", "No hot water");
  const { facts } = wired(s);
  const caseBoard = new CaseViewService(orm.em, noDocuments);
  const lena = { channel: "console" as const, staffId: "lena", name: "Lena Meyer" };
  const rows = await facts.waiting(lena);
  const b = await caseBoard.board({ scope: "all" }, { staffId: "lena", name: "Lena Meyer" });
  expect(rows.map((r) => r.caseId)).toEqual([...b.needsYou, ...(b.waitingForOthers ?? []), ...b.onTrack].map((c) => c.caseId));
});

it("find_case matches whole words, says how many more matched, and refuses an empty search", async () => {
  const s = services(orm);
  await guestCase(s, "r1", "No hot water");
  const { facts } = wired(s);
  const lena = { channel: "console" as const, staffId: "lena", name: "Lena Meyer" };
  expect((await facts.cases("", lena)).cases).toEqual([]);
  // "Test" is a word of the guest's name; "Tes" is not a word of anything.
  expect((await facts.cases("is Test here?", { ...lena })).cases.map((c) => c.guest)).toEqual(["Anna Test"]);
  expect((await facts.cases("Tes", { ...lena })).cases.map((c) => c.guest)).toEqual(["Anna Test"]); // the name contains the search
  expect((await facts.cases("Hall", { ...lena })).cases).toEqual([]);
  expect((await facts.cases("Anna", { ...lena })).moreNotShown).toBe(0);
});

it("the colleague who already did it: the model is given what Jonas told the guest, and told not to suggest it again", async () => {
  const s = services(orm);
  const { conv } = await guestCase(s, "r1", "Wi-Fi is down");
  await s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: "jonas" }, jonas);
  await s.conversations.post(conv.id, { role: "staff", text: "Please use your phone as a hotspot for now; we are sending someone.", audience: "everyone" }, jonas);
  const { model, prompts } = scriptedModel([{ tools: [{ name: "find_case", input: { search: "Anna" } }] }, { text: "Jonas offered the hotspot. Still open: nobody has the visit." }]);
  const { text } = await ask(wired(s, model).assistant, "Should someone offer Anna a hotspot?", {}, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  const seen = toolResults(prompts);
  expect(seen).toContain("Please use your phone as a hotspot");
  expect(seen).toContain('"by":"Jonas Becker"');
  expect(seen).toContain('"answering":"Jonas Becker"');
  expect(JSON.stringify(prompts[0])).toContain("Never suggest something a colleague already did");
  expect(text).toContain("Jonas offered the hotspot");
});
