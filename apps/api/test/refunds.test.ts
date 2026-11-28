/**
 * Refunds and who decides them, over http, on the demo seed. Each test opens its own case on its own stay, so none
 * depends on another: a refund at or under the limit for the booking goes out and its job to pay is
 * made in the same unit of work; above it (counting what the stay already got) a colleague who is not
 * a lead asks a lead with one sentence why; the lead approves or declines with a note; the api refuses
 * what the caller may not decide; the guest's money request is recorded on the open case, survives a
 * colleague's answer, keeps urgency first, and is settled only by a refund sent, "No refund" or "Not a
 * refund request"; a case with an undecided refund cannot be closed.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { asksForMoney } from "@stayfix/playbook";
import { EscalateCase } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DecisionsModule } from "../src/decisions/decisions.module.js";
import { DocumentsModule } from "../src/documents/documents.module.js";
import { addWorkingDays, DocumentsService } from "../src/documents/documents.service.js";
import { nightsAffected } from "../src/documents/kinds.js";
import { CaseWorkflowService } from "../src/domain/case-workflow.service.js";
import { CasesService } from "../src/domain/cases.service.js";
import { TicketsService } from "../src/domain/tickets.service.js";
import { ConversationsService } from "../src/domain/conversations.service.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { DocumentSchema } from "../src/documents/document.entity.js";
import { BuildingSchema, CaseSchema, CitySchema, ManagerSchema, OwnerSchema, PropertySchema, ReservationSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { setSecret } from "../src/domain/access-codes.js";
import { AccessModule } from "../src/http/access.js";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { CasesController } from "../src/http/cases.controller.js";
import { CaseViewController } from "../src/http/case-view.controller.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { JobsController } from "../src/http/jobs.controller.js";
import config from "../src/mikro-orm.config.js";
import { fromMoneySentence } from "../src/read/case-view/sentences.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, services, settle, testReservation, testUnit } from "./db.js";

const LENA_ID = "80204b2637f39f058f9823c3";
const LENA = { "x-staff-id": LENA_ID, "x-staff-name": "Lena Hartmann" };
/** Leads Guest Experience: decides money above the limit. */
const PRIYA = { "x-staff-id": "326e4d325e96b1ed479694dd", "x-staff-name": "Priya Menon" };
const KATRIN = { "x-staff-id": "katrin", "x-staff-name": "Katrin Huber" };
/** Leads Property Management Berlin: a team lead on the Teams page, never a decider of money. */
const JONAS = { "x-staff-id": "8f743b3dd2a2a18bd68c8663", "x-staff-name": "Jonas Albrecht" };
const MONEY_LEADS = [
  { id: "b70a98b6b1274b9dba32e5ec", name: "Nadia Rossi" },
  { id: "326e4d325e96b1ed479694dd", name: "Priya Menon" },
];
const ISAR = "m_isar";
const KATRIN_ID = "katrin";

/**
 * Isar Homes, a partner manager on the platform: a Munich building with four apartments, Katrin leading
 * its maintenance and deciding its money, its own cleaners.
 */
async function seedIsarHomes(orm: MikroORM) {
  const em = orm.em.fork();
  em.create(ManagerSchema, { id: ISAR, name: "Isar Homes", kind: "third_party" });
  em.create(OwnerSchema, { id: "o_isar", name: "Isar Eigentum GmbH", email: "eigentum@example.com", language: "de", approvalLimitEur: 300 });
  const address = { country: "DE", city: "Munich", street: "Schellingstraße", houseNumber: "12", zipCode: "80799", fullAddress: "Schellingstraße 12, 80799 Munich" };
  em.create(CitySchema, { id: "cty-muc000000001", pmsId: "9001", idReference: "MUC", parent: null, nearby: [], operationalInfo: null, name: "Munich", country: "DE", tz: "Europe/Berlin", lat: 48.15, lng: 11.57, zoom: 12 });
  em.create(PropertySchema, { id: "prp-muc000000001", pmsId: "9001.9101", idReference: "PRP-MUC", parent: "9001", nearby: [], operationalInfo: null, city: "cty-muc000000001", sku: "MUC_SCH", profile: { name: "Schelling", headline: null, description: null, address, smartLockCompatible: false, fees: [] }, accessInfo: { checkInSteps: [] }, houseRules: null, pointOfContacts: [], customFieldValues: {} });
  em.create(BuildingSchema, { id: "bld-muc000000001", pmsId: "9001.9101.9201", idReference: "BLD-MUC", parent: "9001.9101", nearby: [], operationalInfo: null, property: "prp-muc000000001", name: "Schelling", city: "Munich", address: address.fullAddress, country: "DE", gasEmergencyLine: null, lat: 48.15, lng: 11.57, cityRef: "cty-muc000000001", entrance: null, district: null, management: null, profile: { wifiDetails: null, address: null, smartLockCompatible: false, photos: [] }, accessInfo: { checkInSteps: [] }, otherDetails: null });
  for (const i of [1, 2, 3, 4]) {
    const id = `unt-muc00000000${i}`;
    const code = `MUC-SCH-10${i}`;
    em.create(UnitSchema, testUnit(id, 90 + i, { pmsId: `9001.9101.9201.${i}`, idReference: code, parent: "9001.9101.9201", sku: `MUC_SCH_10${i}`, name: `Schelling 10${i}`, building: "bld-muc000000001", owner: "o_isar", manager: ISAR, city: "Munich" }));
    const from = new Date(Date.now() - 400 * 86_400_000);
    await setSecret(em, { unitId: id, which: "door", secret: "482913", by: "seed", from });
    await setSecret(em, { unitId: id, which: "wifi", secret: "isar-wifi", by: "seed", from });
  }
  await em.flush();
  await createTeam(em, { manager: ISAR, id: "t_isar_pm", kind: "property_management", name: "Isar Maintenance", city: "Munich", leadId: KATRIN_ID, people: [{ id: KATRIN_ID, name: "Katrin Huber" }, { id: "isar_tech", name: "Max Brenner" }] });
  await createTeam(em, { manager: ISAR, id: "t_isar_gx", kind: "guest_experience", name: "Isar Guest Experience", city: "Munich", leadId: KATRIN_ID, people: [{ id: KATRIN_ID, name: "Katrin Huber" }] });
  await createTeam(em, { manager: ISAR, id: "t_isar_clean", kind: "cleaning", name: "Isar Cleaning", city: "Munich", people: [{ id: "isar_cleaner", name: "Rosa Lehner", type: "Cleaner" }] });
  await em.flush();
}


let orm: MikroORM;
let app: INestApplication;
let base: string;
type Case = { id: string; conversationId: string; reservationId: string; guest: string; first: string; unit: string };

const call = async (method: string, path: string, who: Record<string, string>, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...who }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: r.status, body: json as Record<string, any> };
};
const get = (path: string, who: Record<string, string>) => call("GET", path, who);

/** A lead's answer to a refund above the limit: the paper's decision, `POST /decisions/:id/decide`; answers with the paper. */
const lead = async (docId: string, who: Record<string, string>, body: { decision: "approve" | "decline"; note?: string }) => {
  const id = (await orm.em.fork().findOneOrFail(DocumentSchema, docId)).decision?.id ?? "dec_none";
  const r = await call("POST", `/decisions/${id}/decide`, who, { outcome: body.decision, ...(body.note ? { note: body.note } : {}) });
  return { status: r.status, body: (r.body.document ?? r.body) as Record<string, any> };
};
const refund = async (c: Case, who = LENA) => (await call("POST", `/cases/${c.id}/documents`, who, { kind: "compensation" })).body;
const send = (id: string, cents: number, who = LENA, reason?: string) => call("POST", `/documents/${id}/send`, who, { amountCents: cents, ...(reason ? { reason } : {}) });
const guestLines = async (c: Case) => ((await get(`/conversations/${c.conversationId}/messages`, LENA)).body as unknown as { internal: boolean }[]).filter((m) => !m.internal).length;
const jobs = async (c: Case) => (await get(`/cases/${c.id}/jobs`, LENA)).body.items as unknown as { id: string; title: string; team: string; guestFacing: boolean; dueAt: string; playbookStep: string | null; status: string; assignee: string | null; handoverKind?: string | null }[];
/** One case as the panel reads it: the view, its Work as `fix`, its papers. */
const panel = async (c: Case, who = LENA) => {
  const [view, work, docs] = await Promise.all([get(`/cases/${c.id}?scope=all`, who), get(`/cases/${c.id}/work?scope=all`, who), get(`/cases/${c.id}/documents`, who)]);
  return { ...view.body, fix: work.body, documents: docs.body.documents };
};
/** The list's rows by section, as the board had them. */
const boardOf = async (who: Record<string, string>) => {
  const items = (await get("/cases?scope=all", who)).body.items as ({ caseId: string; group: string } & Record<string, unknown>)[];
  const of = (g: string) => items.filter((x) => x.group === g);
  return { needsYou: of("needs_you"), waitingForOthers: of("waiting"), onTrack: of("on_track"), closedToday: of("closed") };
};
/** Read until it holds (the documents follow events a moment later), at most 5 s. */
async function eventually<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  let v = await read();
  for (let i = 0; i < 50 && !ok(v); i++) {
    await settle(100);
    v = await read();
  }
  return v;
}
const row = async (c: Case, who: Record<string, string>) => (await boardOf(who)).needsYou.find((x: { caseId: string }) => x.caseId === c.id)?.needsYou;

const FIRST = ["Mia", "Noah", "Lea", "Ben", "Emma", "Paul", "Lina", "Finn", "Ida", "Ella", "Leon", "Nora", "Elias", "Mila", "Theo", "Lia", "Clara", "Moritz", "Greta", "Jakob", "Hanna", "Luis", "Marie", "Oskar"];
let stays = 0;
/** A stay of its own in house at `unitCode`, so no test shares a booking with another. */
async function freshStay(unitCode: string): Promise<string> {
  const em = orm.em.fork();
  const unit = await em.findOneOrFail(UnitSchema, { idReference: unitCode });
  const n = stays++;
  const id = `rsv-ref${String(n).padStart(9, "0")}`;
  em.create(ReservationSchema, testReservation({ id, unit: unit.id, guest: `${FIRST[n % FIRST.length]} Gast${n}`, checkInAt: new Date(Date.now() - 2 * 86_400_000), checkOutAt: new Date(Date.now() + 3 * 86_400_000) }));
  await em.flush();
  return id;
}

/** A case of its own on a stay of its own at `unitCode` (or on `stay`, a second problem of that booking). */
async function freshCase(unitCode: string, stay?: string): Promise<Case> {
  const r = await orm.em.fork().findOneOrFail(ReservationSchema, stay ?? (await freshStay(unitCode)), { populate: ["unit"] });
  const conv = await app.get(ConversationsService).findOrStart({ reservationId: r.id, channel: "app_chat" });
  // A case of its own: an open one on this conversation (an earlier one of this stay) is closed first.
  const cases = app.get(CasesService);
  for (let open = await cases.openCaseOf(conv.id); open; open = await cases.openCaseOf(conv.id)) await cases.setStatus(open.id, "resolved", { type: "system" });
  const c = await app.get(CasesService).open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, { type: "agent", agentId: "concierge" });
  return { id: c.id, conversationId: conv.id, reservationId: r.id, guest: r.guest.fullName, first: r.guest.firstName, unit: r.unit.name };
}

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  await seedIsarHomes(orm);
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, DocumentsModule, DecisionsModule],
    controllers: [JobsController, CasesController, CaseViewController, ConversationsController],
    // As in production: the one error body and the idempotency interceptor.
    providers: [...HTTP_GLOBALS],
  })(TestApp);
  const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});
afterAll(async () => {
  await app?.close();
  await orm?.close();
});

describe("refunds", () => {
  it("says what the caller may decide: the limit for the stay, what it already has, the leads", async () => {
    const c = await freshCase("LST-7304");
    const d = await refund(c);
    expect((await get(`/documents/${d.id}`, LENA)).body.decide).toEqual({ you: true, limitCents: 10_000, alreadyCents: 0, lead: false, leads: MONEY_LEADS.map((l) => l.name) });
    expect((await get(`/documents/${d.id}`, PRIYA)).body.decide).toMatchObject({ lead: true });
  });

  it("at or under the limit it goes out with its job to pay (one unit of work); done, the row says paid", async () => {
    const c = await freshCase("LST-7301");
    const d = await refund(c);
    const before = await guestLines(c);
    const sent = await send(d.id, 10_000);
    expect(sent.body).toMatchObject({ status: "sent", line: expect.stringMatching(new RegExp(`^Sent, not paid yet: €100 to ${c.first} at \\d\\d:\\d\\d\\.$`)) });
    expect(await guestLines(c)).toBe(before + 1);
    const pay = (await jobs(c)).find((t) => t.playbookStep === `pay_refund:CR-${sent.body.body.number.split("CR-")[1]}`)!;
    expect(pay).toMatchObject({ title: `Pay refund €100 to ${c.first} (${c.unit})`, team: "guest_communication", guestFacing: false });
    expect(Math.abs(Date.parse(pay.dueAt) - addWorkingDays(new Date(sent.body.sentAt), 5).getTime())).toBeLessThan(120_000);
    expect((await call("POST", `/jobs/${pay.id}/move`, LENA, { to: "done", reason: "Paid to the card" })).status).toBe(200);
    const paid = await eventually(async () => (await get(`/documents/${d.id}`, LENA)).body.line as string, (l) => l.startsWith("Paid"));
    expect(paid).toMatch(new RegExp(`^Paid on \\d+ \\w+: €100 to ${c.first}\\.$`));
    expect(await guestLines(c)).toBe(before + 1);
  });

  it("the limit is for the booking: a second paper that takes the stay over it goes to the lead, with the total", async () => {
    const c = await freshCase("LST-7302");
    expect((await send((await refund(c)).id, 10_000)).body.status).toBe("sent");
    const second = await refund(c);
    expect((await get(`/documents/${second.id}`, LENA)).body.decide).toMatchObject({ alreadyCents: 10_000 });
    // Asking a lead needs one sentence why.
    expect((await send(second.id, 10_000)).status).toBe(400);
    const asked = await send(second.id, 10_000, LENA, "The heating was off for a second night.");
    expect(asked.body).toMatchObject({ status: "waiting_lead", line: expect.stringMatching(/^€100 already sent for this stay\. Lena asks for €100 more\. Fixie suggested €\d+\.$/) });
  });

  it("above the limit a colleague asks the lead with a reason; only the lead decides; a decline says why", async () => {
    const c = await freshCase("LST-7303");
    const d = await refund(c);
    const before = await guestLines(c);
    const asked = await send(d.id, 18_000, LENA, "Two nights without hot water, she has a baby.");
    expect(asked.body).toMatchObject({
      status: "waiting_lead",
      waitingFor: MONEY_LEADS,
      line: expect.stringMatching(/^Lena asks to refund €180\. Fixie suggested €\d+\.$/),
      askReason: "Two nights without hot water, she has a baby.",
      askFacts: expect.stringMatching(/^About €\d+ a night by the list price for \d bedrooms?\. Stay of \d+ nights?; \d+ nights? affected from \d+ \w+ so far\. Fixie suggested €\d+: 25 percent of one night\.$/),
    });
    expect(await guestLines(c)).toBe(before);
    expect((await row(c, PRIYA))?.body).toBe(asked.body.line);
    // Lena's Fix tab names who it waits for; Priya's says it is hers.
    expect((await panel(c, LENA)).fix.lines.map((l: { label?: string }) => l.label)).toContain(`${asked.body.title} waits for Nadia or Priya`);
    expect((await panel(c, PRIYA)).fix.lines.map((l: { label?: string }) => l.label)).toContain(`${asked.body.title} waits for your OK`);
    // The money hand-over is not done while a lead is asked (none here: asked by a person, not Fixie).
    expect(await lead(d.id, LENA, { decision: "approve" })).toMatchObject({ status: 403, body: { error: { code: "forbidden", message: "Only a lead of Arbio decides a refund above the limit" } } });
    expect((await send(d.id, 18_000, LENA, "again")).status).toBe(409);
    expect((await lead(d.id, KATRIN, { decision: "approve" })).status).toBe(404);
    // Jonas leads Property Management Berlin: he is not asked and cannot approve.
    expect(JSON.stringify(asked.body.waitingFor)).not.toContain("Jonas");
    expect(await lead(d.id, JONAS, { decision: "approve" })).toMatchObject({ status: 403, body: { error: { code: "forbidden", message: "Only a lead of Arbio decides a refund above the limit" } } });
    expect((await lead(d.id, {}, { decision: "approve" })).status).toBe(401);
    expect((await lead(d.id, PRIYA, { decision: "decline" })).status).toBe(400);
    const no = await lead(d.id, PRIYA, { decision: "decline", note: "Offer €60 instead." });
    expect(no.body).toMatchObject({ status: "draft", leadNote: "Offer €60 instead.", line: expect.stringMatching(/^Priya declined €180: “Offer €60 instead\.” Fixie suggests €\d+/) });
    const room = (await get(`/conversations/${c.conversationId}/messages?internal=1`, LENA)).body as unknown as { text: string; internal: boolean }[];
    expect(room.at(-1)).toMatchObject({ internal: true, text: expect.stringContaining("Priya declined the refund of €180") });
    expect(await guestLines(c)).toBe(before);
    await send(d.id, 12_000, LENA, "Two nights, as agreed with her.");
    const yes = await lead(d.id, PRIYA, { decision: "approve" });
    expect(yes.body).toMatchObject({ status: "sent", decidedBy: { staffId: LENA_ID } });
    expect(await guestLines(c)).toBe(before + 1);
  });

  it("dismissing a refund that waits clears who it waits for and tells the room", async () => {
    const c = await freshCase("LST-7305");
    const d = await refund(c);
    await send(d.id, 20_000, LENA, "One night and a half.");
    const gone = await call("POST", `/documents/${d.id}/dismiss`, LENA, {});
    expect(gone.body).toMatchObject({ status: "dismissed", waitingFor: null, askedBy: null });
    const room = (await get(`/conversations/${c.conversationId}/messages?internal=1`, LENA)).body as unknown as { text: string }[];
    expect(room.at(-1)?.text).toMatch(/^Lena said the refund of €200 for \w+ is not needed\. It no longer waits for Nadia or Priya\.$/);
  });

  it("a lead sends above the limit straight away", async () => {
    const c = await freshCase("LST-7307");
    expect((await send((await refund(c, PRIYA)).id, 25_000, PRIYA)).body.status).toBe("sent");
  });

  it("Isar Homes' refund is Katrin's to decide, not Priya's", async () => {
    const c = await freshCase("MUC-SCH-103");
    const d = await refund(c);
    const asked = await send(d.id, 15_000, LENA, "Locked out for an hour at night.");
    expect(asked.body.waitingFor).toEqual([{ id: "katrin", name: "Katrin Huber" }]);
    expect(await lead(d.id, PRIYA, { decision: "approve" })).toMatchObject({ status: 403, body: { error: { code: "forbidden", message: "Only a lead of Isar Homes decides a refund above the limit" } } });
    expect((await lead(d.id, KATRIN, { decision: "approve" })).body.status).toBe("sent");
  });

  it("a cancelled job to pay is the lead's to look at", async () => {
    const c = await freshCase("MUC-SCH-104");
    const sent = await send((await refund(c)).id, 3_000);
    const pay = (await jobs(c)).find((t) => t.playbookStep?.startsWith("pay_refund:"))!;
    expect((await call("POST", `/jobs/${pay.id}/move`, LENA, { to: "cancelled", reason: "Wrong card" })).status).toBe(403);
    await call("POST", `/jobs/${pay.id}/move`, KATRIN, { to: "cancelled", reason: "Wrong card" });
    await settle(500);
    const doc = (await get(`/documents/${sent.body.id}`, LENA)).body;
    expect(doc.line).toBe(`The job to pay ${c.first}'s €30 was cancelled by Katrin.`);
    expect((await row(c, KATRIN))?.body).toBe(doc.line);
  });
});

describe("the guest's money request", () => {
  it("survives the colleague's answer; urgency stays the headline, the refund the second sentence", async () => {
    const c = await freshCase("LST-7306");
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "urgent", reason: `${c.first}'s phone is at 9%.` } }, caseId: c.id }), { type: "system" });
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "money", reason: `${c.first} asks for a refund.` } }, caseId: c.id }), { type: "system" });
    await call("POST", `/conversations/${c.conversationId}/members`, LENA, {});
    await call("POST", `/conversations/${c.conversationId}/messages`, LENA, { text: "I've noted your refund request and will look into it.", audience: "everyone" });
    await settle(300);
    expect(await row(c, LENA)).toMatchObject({ handoverKind: "urgent", body: expect.stringMatching(/ Also asks for a refund\.$/) });
    const fix = (await panel(c)).fix;
    expect(fix.callouts.find((x: { kind: string }) => x.kind === "refund_request")).toMatchObject({ title: `${c.first} asks for a refund`, line: expect.stringMatching(new RegExp(`^${c.first} asked for a refund at \\d\\d:\\d\\d\\. Not decided\\.$`)) });
    // A case whose refund is undecided cannot be closed.
    expect(await call("POST", `/cases/${c.id}/close`, LENA, { to: "resolved" })).toMatchObject({ status: 409, body: { error: { code: "conflict", message: `${c.first}'s refund is not decided yet.` } } });
  });

  it("a money hand-over is asked once: the refund callout, not also “Who takes …?”; deciding gives the job and marks it done", async () => {
    const c = await freshCase("LST-7301");
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "money", reason: `${c.first} asks for a refund.` } }, caseId: c.id }), { type: "system" });
    const fix = (await panel(c)).fix;
    expect(fix.callouts[0]).toMatchObject({ kind: "refund_request" });
    expect(fix.callouts.filter((x: { kind: string; title?: string }) => x.kind === "unassigned" && x.title?.includes("asks for a refund"))).toEqual([]);
    expect((await call("POST", `/cases/${c.id}/refund-request`, LENA, { decision: "no_refund", text: "We can't refund the night, sorry." })).status).toBe(201);
    const handover = (await jobs(c)).find((t) => t.handoverKind === "money")!;
    expect(handover).toMatchObject({ assignee: "Lena Hartmann", status: "done" });
  });

  it("“No refund” is refused while a lead decides, and withdraws an open draft; “Not a refund request” clears it", async () => {
    const c = await freshCase("LST-7302");
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "money", reason: "Money." } }, caseId: c.id }), { type: "system" });
    const d = await refund(c);
    await send(d.id, 18_000, LENA, "Dirty on arrival, a whole evening lost.");
    expect(await call("POST", `/cases/${c.id}/refund-request`, LENA, { decision: "no_refund", text: "No." })).toMatchObject({ status: 409, body: { error: { code: "conflict", message: "Nadia or Priya is deciding €180." } } });
    await lead(d.id, PRIYA, { decision: "decline", note: "Not for cleaning." });
    expect((await call("POST", `/cases/${c.id}/refund-request`, {}, { decision: "no_refund", text: "x" })).status).toBe(401);
    expect((await call("POST", `/cases/${c.id}/refund-request`, LENA, { decision: "no_refund", text: "" })).status).toBe(400);
    expect((await call("POST", `/cases/${c.id}/refund-request`, LENA, { decision: "no_refund", text: "We re-cleaned it at once; no refund this time." })).status).toBe(201);
    expect((await get(`/documents/${d.id}`, LENA)).body).toMatchObject({ status: "dismissed", line: "No refund, said Lena: “We re-cleaned it at once; no refund this time.”" });
    expect((await lead(d.id, PRIYA, { decision: "approve" })).status).toBe(409);
    expect((await panel(c)).fix.callouts.map((x: { kind: string }) => x.kind)).not.toContain("refund_request");
    // Asked again after the decision: a new request; "Not a refund request" clears it.
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "money", reason: "Money again." } }, caseId: c.id }), { type: "system" });
    expect((await panel(c)).fix.callouts.map((x: { kind: string }) => x.kind)).toContain("refund_request");
    expect((await call("POST", `/cases/${c.id}/refund-request`, LENA, { decision: "not_a_request" })).status).toBe(201);
    expect((await panel(c)).fix.callouts.map((x: { kind: string }) => x.kind)).not.toContain("refund_request");
  });

  it("is settled by a refund sent after it, and keeps a closed case on the board while a lead decides", async () => {
    const c = await freshCase("MUC-SCH-101");
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "money", reason: "Money back." } }, caseId: c.id }), { type: "system" });
    await send((await refund(c)).id, 5_000);
    expect((await panel(c)).fix.callouts.map((x: { kind: string }) => x.kind)).not.toContain("refund_request");
    const d = await refund(c);
    await send(d.id, 9_000, LENA, "A second night was affected.");
    expect(await app.get(DocumentsService).waitingCaseIds()).toContain(c.id);
  });

  it("is a request unless the negation governs the money word or it names the terms; quoted from the sentence", () => {
    const table: [string, boolean][] = [
      ["I want a refund.", true],
      ["The heating doesn't work and I want a refund", true],
      ["There's no hot water so I want compensation", true],
      ["Not happy at all — I want a refund", true],
      ["Your refund policy is a joke, I want my money back", true],
      ["Können Sie das Geld zurückerstatten?", true],
      ["what is your refund policy", false],
      ["I don't want a refund, I want it fixed", false],
      ["I don\u2019t want a refund", false],
      ["No refund needed, just fix it", false],
      ["Ich brauche keine Rückerstattung", false],
      ["Keine Rückerstattung nötig", false],
    ];
    expect(table.map(([t]) => [t, asksForMoney(t)])).toEqual(table);
    expect(fromMoneySentence("358626. Did all that, still dark. I've been out here 40 minutes with my bags. I want a refund.")).toBe("I want a refund.");
  });
});

describe("refunds: concurrency, failed sends and the lead's card", () => {
  it("two sends at once on two cases of one booking cannot both pass the limit", async () => {
    const c1 = await freshCase("LST-7304");
    // A second problem of the same stay: the first case closed, a new one opened on the same booking.
    await app.get(CasesService).setStatus(c1.id, "resolved", { type: "system" });
    const c2Row = await app.get(CasesService).open({ conversationId: c1.conversationId, playbookId: "wifi_down", summary: "Wi-Fi down" }, { type: "agent", agentId: "concierge" });
    const c2 = { ...c1, id: c2Row.id };
    const [d1, d2] = [await refund(c1), await refund(c2)];
    const [r1, r2] = await Promise.all([send(d1.id, 10_000, LENA, "One night."), send(d2.id, 10_000, LENA, "One night.")]);
    expect([r1.body.status, r2.body.status].sort(), JSON.stringify([r1.status, r2.status, r1.body.error?.message, r2.body.error?.message])).toEqual(["sent", "waiting_lead"]);
  });

  it("a send whose job to pay cannot be made sends nothing: the paper is still a draft", async () => {
    const c = await freshCase("LST-7304");
    const d = await refund(c);
    const before = await guestLines(c);
    const spy = vi.spyOn(app.get(TicketsService), "create").mockRejectedValueOnce(new Error("the database is gone"));
    const r = await send(d.id, 5_000);
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect((await get(`/documents/${d.id}`, LENA)).body.status).toBe("draft");
    expect((await jobs(c)).filter((t) => t.playbookStep?.startsWith("pay_refund:"))).toEqual([]);
    expect(await guestLines(c)).toBe(before);
  });

  it("a letter that did not reach the guest is kept and is the sender's; sent again, nothing else repeats", async () => {
    const c = await freshCase("LST-7308");
    const d = await refund(c);
    const conversations = app.get(ConversationsService);
    const post = conversations.post.bind(conversations);
    const spy = vi.spyOn(conversations, "post").mockImplementation(async (id, input, actor) => {
      if (input.role === "agent" && input.audience === "everyone") throw new Error("chat is down");
      return post(id, input, actor);
    });
    const r = await send(d.id, 5_000);
    spy.mockRestore();
    expect(r.status, JSON.stringify(r.body).slice(0, 400)).toBe(200);
    await settle(300);
    const kept = (await get(`/documents/${d.id}`, LENA)).body;
    expect(kept).toMatchObject({ status: "sent", undelivered: true, line: `${c.first} did not get the refund letter.`, waitingFor: [{ id: LENA_ID, name: "Lena Hartmann" }] });
    expect((await row(c, LENA))?.body).toBe(kept.line);
    const before = await guestLines(c);
    const again = await call("POST", `/documents/${d.id}/resend`, LENA, {});
    expect(again.body).toMatchObject({ status: "sent", undelivered: false, line: expect.stringMatching(/^Sent, not paid yet: €50 to /) });
    expect(await guestLines(c)).toBe(before + 1);
    expect((await jobs(c)).filter((t) => t.playbookStep?.startsWith("pay_refund:"))).toHaveLength(1);
  });

  it("the lead's card names what was sent and what already waits", async () => {
    const c = await freshCase("MUC-SCH-102");
    await send((await refund(c)).id, 5_000);
    await send((await refund(c)).id, 15_000, LENA, "Two nights.");
    // A second problem of the same stay asks for €50 more.
    const c2 = await freshCase("MUC-SCH-102", c.reservationId);
    const third = await send((await refund(c2)).id, 5_000, LENA, "And the breakfast.");
    expect(third.status, JSON.stringify(third.body).slice(0, 300)).toBe(200);
    expect(third.body.line).toMatch(/^€50 already sent and €150 waiting for a lead for this stay\. Lena asks for €50 more\. Fixie suggested €\d+\.$/);
    expect(third.body.askFacts).toMatch(/^About €\d+ a night by the list price for \d bedrooms?\. Stay of \d+ nights?; 1 night affected from \d+ \w+ so far\. Fixie suggested €\d+: 25 percent of one night\.$/);
  });

  it("an urgent hand-over keeps its “Who takes …?” when money was also asked", async () => {
    const c = await freshCase("LST-7301");
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "urgent", reason: "Phone at 5%." } }, caseId: c.id }), { type: "system" });
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "money", reason: "Money." } }, caseId: c.id }), { type: "system" });
    const kinds = (await panel(c)).fix.callouts.map((x: { kind: string }) => x.kind);
    expect(kinds).toContain("refund_request");
    expect(kinds).toContain("unassigned");
  });

  it("the guest's “Yes, it works” and a closed case do not end an undecided refund; the console still cannot close it", async () => {
    const c = await freshCase("LST-7306");
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "money", reason: "Money." } }, caseId: c.id }), { type: "system" });
    await app.get(CaseWorkflowService).resolve({ caseId: c.id, guestConfirmed: true }, { type: "guest" });
    expect((await panel(c)).fix.callouts.map((x: { kind: string }) => x.kind)).toContain("refund_request");
    expect(await app.get(DocumentsService).waitingCaseIds()).toContain(c.id);
    for (const to of ["resolved", "closed"]) expect((await call("POST", `/cases/${c.id}/close`, LENA, { to })).status).toBe(409);
    // The quiet way out waits for the refund too.
    const quiet = await call("POST", `/cases/${c.id}/close-without-answer`, LENA);
    expect(quiet.status).toBe(409);
    expect(quiet.body.error.message).toBe((await call("POST", `/cases/${c.id}/close`, LENA, { to: "closed" })).body.error.message);
  });

  it("“Not a refund request” leaves a team line with the guest's words and withdraws an open draft", async () => {
    const c = await freshCase("LST-7302");
    await app.get(ConversationsService).post(c.conversationId, { role: "guest", text: "I don't want a refund, I want it fixed.", audience: "everyone" }, { type: "guest" });
    await app.get(CaseWorkflowService).escalate(EscalateCase.parse({ ...{ guestRequestedHuman: true, handover: { kind: "money", reason: "Money." } }, caseId: c.id }), { type: "system" });
    const d = await refund(c);
    expect((await call("POST", `/cases/${c.id}/refund-request`, LENA, { decision: "not_a_request" })).status).toBe(201);
    expect((await get(`/documents/${d.id}`, LENA)).body).toMatchObject({ status: "dismissed", line: "Not a refund request, said Lena." });
    const room = (await get(`/conversations/${c.conversationId}/messages?internal=1`, LENA)).body as unknown as { text: string; internal: boolean }[];
    expect(room.some((m) => m.internal && m.text === "Lena: not a refund request — “I don't want a refund, I want it fixed.”")).toBe(true);
  });

  it("only a lead cancels the job to pay; the refund-only case says where its refund stands", async () => {
    const c = await freshCase("LST-7302");
    // Sent by a lead: a lead's goes out at any amount.
    const sent = await send((await refund(c, PRIYA)).id, 4_000, PRIYA);
    const pay = (await jobs(c)).find((t) => t.playbookStep?.startsWith("pay_refund:"))!;
    expect(await row(c, LENA)).toBeUndefined();
    const line = async () => (await panel(c)).card.line as string;
    expect(await line()).toMatch(/^Refund of €40 sent at \d\d:\d\d\. To pay by \d+ \w+\.$/);
    expect((await panel(c)).fix.steps).toEqual([]);
    expect((await call("POST", `/jobs/${pay.id}/move`, LENA, { to: "cancelled", reason: "x" })).status).toBe(403);
    // The rule is the domain's: an accepted suggestion of the dispatcher's runs the change as
    // the person who accepts it, through TicketsService; a colleague who is not a lead is refused there too.
    await expect(app.get(TicketsService).changeStatus(pay.id, { to: "cancelled", reason: "Fixie suggested it" }, { type: "staff", staffId: LENA_ID, name: "Lena Hartmann" })).rejects.toThrow("Only a lead cancels the job to pay a refund");
    // A property management lead is no money lead: Jonas is refused like Lena.
    expect((await call("POST", `/jobs/${pay.id}/move`, JONAS, { to: "cancelled", reason: "x" })).status).toBe(403);
    expect((await call("POST", `/jobs/${pay.id}/move`, PRIYA, { to: "cancelled", reason: "Wrong card" })).status).toBe(200);
    await settle(400);
    expect((await get(`/documents/${sent.body.id}`, PRIYA)).body).toMatchObject({ payJob: { id: pay.id, status: "cancelled" } });
    expect((await call("POST", `/jobs/${pay.id}/move`, PRIYA, { to: "todo", reason: "Reopened" })).status).toBe(200);
    await call("POST", `/jobs/${pay.id}/move`, LENA, { to: "done", reason: "Paid" });
    await settle(400);
    expect(await line()).toMatch(/^Paid on \d+ \w+\.$/);
  });
});

describe("refunds: stale reads, the board and nights", () => {
  const secondCase = async (c1: Case): Promise<Case> => {
    await app.get(CasesService).setStatus(c1.id, "resolved", { type: "system" });
    const row = await app.get(CasesService).open({ conversationId: c1.conversationId, playbookId: "wifi_down", summary: "Wi-Fi down" }, { type: "agent", agentId: "concierge" });
    return { ...c1, id: row.id };
  };
  const sendAs = (id: string, cents: number, expect: "send" | "ask_lead", reason?: string) =>
    call("POST", `/documents/${id}/send`, LENA, { amountCents: cents, expect, ...(reason ? { reason } : {}) });

  it("two sends the console made from €0 at once: one goes, the other writes nothing and asks to read it again", async () => {
    const c1 = await freshCase("LST-7309");
    const c2 = await secondCase(c1);
    const [d1, d2] = [await refund(c1), await refund(c2)];
    // As the console sends it: the preview said "Send €100", so no reason.
    const rs = await Promise.all([sendAs(d1.id, 10_000, "send"), sendAs(d2.id, 10_000, "send")]);
    const ok = rs.find((r) => r.status === 201 || r.status === 200)!;
    const refused = rs.find((r) => r !== ok)!;
    expect(ok.body.status).toBe("sent");
    expect(refused).toMatchObject({ status: 409, body: { error: { code: "conflict", reread: true, message: "This stay's refunds changed meanwhile: €100 sent, €0 waiting for a lead. Read it again." } } });
    const other = ok === rs[0] ? d2 : d1;
    expect((await get(`/documents/${other.id}`, LENA)).body.status).toBe("draft");
  });

  it("the person chose to ask the lead; the stay changed so it would go out: nothing is sent", async () => {
    const c1 = await freshCase("LST-7309");
    const c2 = await secondCase(c1);
    const d1 = await refund(c1);
    expect((await sendAs(d1.id, 15_000, "ask_lead", "Two nights.")).body.status).toBe("waiting_lead");
    const d2 = await refund(c2);
    expect((await get(`/documents/${d2.id}`, LENA)).body.decide).toMatchObject({ alreadyCents: 15_000 });
    // Lena reads "Ask a lead to approve €50"; meanwhile Priya declines the €150.
    expect((await lead(d1.id, PRIYA, { decision: "decline", note: "Too much." })).body.status).toBe("draft");
    const before = await guestLines(c2);
    const r = await sendAs(d2.id, 5_000, "ask_lead", "Wi-Fi down a day.");
    expect(r).toMatchObject({ status: 409, body: { error: { code: "conflict", reread: true, message: "This stay's refunds changed meanwhile: €0 sent, €0 waiting for a lead. Read it again." } } });
    expect((await get(`/documents/${d2.id}`, LENA)).body.status).toBe("draft");
    expect((await jobs(c2)).filter((t) => t.playbookStep?.startsWith("pay_refund:"))).toEqual([]);
    expect(await guestLines(c2)).toBe(before);
    // Read again: the preview now says "Send €50", and it goes.
    expect((await sendAs(d2.id, 5_000, "send")).body.status).toBe("sent");
  });

  it("a resolved case with its job to pay open stays on the board days later; due in 3 hours it needs you", async () => {
    const c = await freshCase("LST-7305");
    const sent = await send((await refund(c, PRIYA)).id, 3_000, PRIYA);
    expect(sent.body.status).toBe("sent");
    await app.get(CasesService).setStatus(c.id, "resolved", { type: "system" });
    const pay = (await jobs(c)).find((t) => t.playbookStep?.startsWith("pay_refund:"))!;
    const em = orm.em.fork();
    const old = new Date(Date.now() - 3 * 86_400_000);
    await em.nativeUpdate(CaseSchema, { id: c.id }, { updatedAt: old });
    await em.nativeUpdate(TicketSchema, { id: pay.id }, { dueAt: new Date(Date.now() + 3 * 3_600_000), updatedAt: old });
    const board = await boardOf(LENA);
    const all = [...board.needsYou, ...board.waitingForOthers, ...board.onTrack, ...board.closedToday].map((x: { caseId: string }) => x.caseId);
    expect(all).toContain(c.id);
    // Due within 4 hours: guest communication's "Needs you now", not only somewhere on the board.
    expect(board.needsYou.map((x: { caseId: string }) => x.caseId)).toContain(c.id);
    expect(await row(c, LENA)).toBeDefined();
  });

  it("a refund-only case is not 'fixed' because its money hand-over is done; a later 'No refund' does not hide the payment", async () => {
    // A refund request of its own (the case the concierge opens for money alone: the catch-all playbook).
    const base = await freshCase("LST-7304");
    await app.get(CasesService).setStatus(base.id, "resolved", { type: "system" });
    await app.get(CaseWorkflowService).callPerson({ conversationId: base.conversationId, reservationId: base.reservationId }, { kind: "money", reason: "The guest asks for money back." }, { type: "agent", agentId: "concierge" });
    // The stay's case, closed: the hand-over goes to it, or a new one opens (caseForRequest).
    const all = await orm.em.fork().find(CaseSchema, { conversation: base.conversationId }, { orderBy: { createdAt: "desc" } });
    const c = { ...base, id: all[0]!.id };
    if (all[0]!.status === "resolved") await app.get(CasesService).setStatus(c.id, "escalated", { type: "system" });
    expect((await jobs(c)).map((t) => t.playbookStep)).toEqual(["guest_asked_for_person"]);
    const sent = await send((await refund(c, PRIYA)).id, 2_000, PRIYA);
    expect(sent.body.status).toBe("sent");
    const p = await panel(c);
    expect(p.card.stage).not.toBe("fixed");
    expect(JSON.stringify(p.fix)).not.toMatch(/confirm that it is fixed/);
    expect(p.card.line).toMatch(/^Refund of €20 sent at \d\d:\d\d\. To pay by \d+ \w+\.$/);
    // The guest asks again; Lena says no more: the payment still stands, and the no is said after it.
    await app.get(CasesService).recordRefundRequest(c.id, { type: "guest" });
    expect((await call("POST", `/cases/${c.id}/refund-request`, LENA, { decision: "no_refund", text: "We refunded the night already." })).status).toBe(201);
    expect((await panel(c)).card.line).toMatch(/^Refund of €20 sent at \d\d:\d\d\. To pay by \d+ \w+\. No more refund, said Lena\.$/);
  });

  it("nights are counted in the apartment's time, not in 24-hour blocks", () => {
    const at = (s: string) => Date.parse(s);
    const tz = "Europe/Berlin";
    // Monday 08:00 to Tuesday 20:00: one night.
    expect(nightsAffected(at("2026-11-23T07:00:00Z"), at("2026-11-24T19:00:00Z"), tz)).toBe(1);
    // Monday 10:00 to Saturday 10:05: five nights.
    expect(nightsAffected(at("2026-11-23T09:00:00Z"), at("2026-11-28T09:05:00Z"), tz)).toBe(5);
    // Reported in the day and fixed an hour later: no night.
    expect(nightsAffected(at("2026-11-23T12:00:00Z"), at("2026-11-23T13:00:00Z"), tz)).toBe(0);
    // 23:30 to 00:30 local: one night.
    expect(nightsAffected(at("2026-11-23T22:30:00Z"), at("2026-11-23T23:30:00Z"), tz)).toBe(1);
  });
});
