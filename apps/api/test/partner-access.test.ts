/**
 * A partner manager's person (Katrin, Isar Homes) opens only Isar Homes' things by their
 * address; Arbio's people (Lena) keep seeing everything. Over http, on the demo seed: Katrin
 * against a Berlin case of Arbio (404, the body of a missing one), against her own Munich case
 * (200), Lena against the Munich case (200), the ops stream, Ask Fixie's tools, and that every route
 * says how it is scoped.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import type { UIMessage, UIMessageChunk } from "ai";
import { ORGANISATION_ID } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { AssistantController } from "../src/assistant/assistant.controller.js";
import { AssistantService } from "../src/assistant/assistant.service.js";
import { ChatController } from "../src/chat/chat.controller.js";
import { CopilotController } from "../src/copilot/copilot.controller.js";
import { CopilotModule } from "../src/copilot/copilot.module.js";
import { SuggestionsController } from "../src/dispatcher/suggestions.controller.js";
import { DispatcherModule } from "../src/dispatcher/dispatcher.module.js";
import { DocumentSchema } from "../src/documents/document.entity.js";
import { DocumentsController } from "../src/documents/documents.controller.js";
import { DocumentsModule } from "../src/documents/documents.module.js";
import { DocumentsService } from "../src/documents/documents.service.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { AttachmentSchema, BuildingSchema, CaseSchema, CitySchema, ManagerSchema, MessageSchema, OwnerSchema, PropertySchema, ReservationSchema, TeamSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { setSecret } from "../src/domain/access-codes.js";
import { HealthController } from "../src/health.controller.js";
import { PlaybookProposalSchema } from "../src/learning/entities.js";
import { ACCESS, AccessGuard, AccessModule, AccessService, type Rule } from "../src/http/access.js";
import { AppModule, HTTP_GLOBALS } from "../src/app.module.js";
import { Reflector } from "@nestjs/core";
import { ApartmentsController } from "../src/http/apartments.controller.js";
import { AttachmentsController } from "../src/http/attachments.controller.js";
import { BoardController } from "../src/http/board.controller.js";
import { CasesController } from "../src/http/cases.controller.js";
import { CaseViewController } from "../src/http/case-view.controller.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { GuestController } from "../src/http/guest.controller.js";
import { OwnersController } from "../src/http/owners.controller.js";
import { JobsController } from "../src/http/jobs.controller.js";
import { LearningController } from "../src/learning/learning.controller.js";
import { LearningModule } from "../src/learning/learning.module.js";
import config from "../src/mikro-orm.config.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { ReadModule } from "../src/read/read.module.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { seedBase } from "../src/seed/base.js";
import { DemoController } from "../src/seed/demo.controller.js";
import { DEMO } from "../src/seed/demo.js";
import { seedDemoWithCases } from "./demo-cases.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { StreamController } from "../src/stream/stream.controller.js";
import { StreamModule } from "../src/stream/stream.module.js";
import { createTeam, createTestOrm, services, settle, testReservation, testUnit } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const KATRIN = { "x-staff-id": "katrin", "x-staff-name": "Katrin Huber" };
const LENA_ID = "80204b2637f39f058f9823c3";
const LENA = { "x-staff-id": LENA_ID, "x-staff-name": "Lena Hartmann" };
/** Arbio's apartments' codes (`LST-73xx`) and its guest's name: none of it may reach Katrin. */
const ARBIO_TEXT = /LST-73|Anna|Zieli/;
const ISAR = "m_isar";
/** Arbio's Guest Communication, Central Ops and FinOps: Isar Homes has no team of these kinds. */
const ARBIO_FALLBACK_TEAMS = ["6213096e4461829f8814e3d4", "d615bfffe2e77d0a4438ee2d", "b21db76907404416e650f22c"];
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

/**
 * Isar Homes' work: Sofia in house at MUC-SCH-101 with no heating, handed to Isar's maintenance; and three of the
 * learning history's hob cases happened in its apartments (Fixie's new playbook rests on both managers' cases).
 */
async function seedIsarWork(s: ReturnType<typeof services>, settle: () => Promise<void>) {
  const em = orm.em.fork();
  em.create(ReservationSchema, testReservation({ id: "rsv-muc000000001", unit: "unt-muc000000001", guest: "Sofia Bauer", email: "sofia@example.com", checkInAt: new Date(Date.now() - 86_400_000), checkOutAt: new Date(Date.now() + 3 * 86_400_000) }));
  await em.flush();
  const concierge = { type: "agent", agentId: "concierge" } as const;
  const conv = await s.conversations.findOrStart({ reservationId: "rsv-muc000000001", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The heating is off and the flat is cold.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_heating", summary: "No heating, the flat is cold", severity: "high" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  await settle();
  // A free Berlin apartment of Arbio's, large enough for Anna's party: somewhere to move her to.
  em.create(UnitSchema, testUnit("unt-free00000001", 80, { pmsId: "7001.7101.7202.99", idReference: "LST-7399", parent: "7001.7101.7202", sku: "LIN_FREE", name: "Lindenhof Spare 41", building: "bld-650cdd7b0c00", owner: "7744564f62565b04b93a2314", manager: ORGANISATION_ID, city: "Berlin", maxOccupancy: 6 }));
  await em.flush();
  const hob = (await em.find(CaseSchema, { summary: { $in: ["Hob dead, no display", "Induction hob does not react", "Kitchen hob not working"] } }, { populate: ["reservation"] })).slice(0, 3);
  expect(hob).toHaveLength(3);
  for (const [i, k] of hob.entries()) {
    const unitId = `unt-muc00000000${i + 2}`;
    k.unit = em.getReference(UnitSchema, unitId);
    k.reservation!.unit = em.getReference(UnitSchema, unitId);
    for (const t of await em.find(TicketSchema, { case: k.id })) t.scope = { kind: "reservation", reservationId: k.reservation!.id, unitId };
  }
  await em.flush();
}


let orm: MikroORM;
let app: INestApplication;
let base: string;
/** One case of each manager, with what hangs off it. */
type Ids = { caseId: string; conversationId: string; ticketId: string; ticketKey: string; documentId: string | null; unitCode: string; unitId: string; reservationId: string };
let berlin: Ids;
let munich: Ids;

const call = async (method: string, path: string, who: Record<string, string>, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...who }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: r.status, body: json as Record<string, unknown> & unknown[] };
};
const get = (path: string, who: Record<string, string>) => call("GET", path, who);

async function idsOf(manager: string, where: Record<string, unknown> = {}): Promise<Ids> {
  const em = orm.em.fork();
  // The newest guest case with papers and a ticket.
  const cases = await em.find(CaseSchema, { unit: { manager }, origin: "guest", status: { $nin: ["resolved", "closed"] }, ...where }, { populate: ["unit"], orderBy: { createdAt: "desc" } });
  const docs = await em.find(DocumentSchema, { case: { $in: cases.map((c) => c.id) } });
  const c = cases.find((c) => docs.some((d) => d.case?.id === c.id)) ?? cases[0]!;
  const t = (await em.find(TicketSchema, { case: c.id }))[0]!;
  const d = docs.find((d) => d.case?.id === c.id);
  return { caseId: c.id, conversationId: c.conversation.id, ticketId: t.id, ticketKey: t.key, documentId: d?.id ?? null, unitCode: c.unit.idReference, unitId: c.unit.id, reservationId: c.reservation!.id };
}

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemoWithCases({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  await seedIsarHomes(orm);
  await seedIsarWork(s, done);
  berlin = await idsOf(ORGANISATION_ID, { reservation: DEMO.anna.reservationId });
  munich = await idsOf(ISAR);

  class TestApp {}
  Module({
    imports: [
      MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }),
      EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }),
      DomainModule,
      AccessModule,
      ReadModule,
      StreamModule,
      DocumentsModule,
      CopilotModule,
      DispatcherModule,
      LearningModule,
    ],
    controllers: [BoardController, JobsController, CasesController, CaseViewController, ConversationsController, ApartmentsController, AttachmentsController, OwnersController],
    providers: [...HTTP_GLOBALS],
  })(TestApp);
  const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  // The papers as the running app writes them (the seed's own services write none).
  const documents = app.get(DocumentsService);
  for (const x of [berlin, munich]) {
    await documents.syncCase(x.caseId);
    x.documentId = (await orm.em.fork().findOne(DocumentSchema, { case: x.caseId }))?.id ?? null;
  }
  // Fixie's proposals from the seed's closed cases (Berlin's and Munich's), as a reset makes them.
  expect((await call("POST", "/playbooks/learn", LENA, {})).status).toBe(200);
});
afterAll(async () => {
  await app?.close();
  await orm?.close();
});

/** Each family's routes that address a case by id, as Katrin, Lena and against a missing one. */
const reads = (x: Ids) => [
  `/cases/${x.caseId}`,
  `/cases?conversationId=${x.conversationId}`,
  `/cases/${x.caseId}/move-options`,
  `/cases/${x.caseId}/work`,
  `/cases/${x.caseId}/messages`,
  `/cases/${x.caseId}/stay`,
  `/cases/${x.caseId}/apartment`,
  `/cases/${x.caseId}/documents`,
  `/conversations/${x.conversationId}`,
  `/conversations/${x.conversationId}/messages?internal=1`,
  `/conversations/${x.conversationId}/copilot?source=rules`,
  `/stream/conversations/${x.conversationId}/guest-snapshot`,
  `/jobs/${x.ticketId}`,
  `/jobs/${x.ticketKey}`,
  `/jobs/${x.ticketId}/timeline`,
  `/cases/${x.caseId}/jobs`,
  `/suggestions?caseId=${x.caseId}`,
  ...(x.documentId ? [`/documents/${x.documentId}`] : []),
];

describe("by address", () => {
  it("the case panel: Katrin gets a Berlin case of Arbio as missing, her own and Lena's as before", async () => {
    const foreign = await get(`/cases/${berlin.caseId}?scope=all&manager=${ISAR}`, KATRIN);
    expect(foreign).toEqual({ status: 404, body: { error: { code: "not_found", message: `No case ${berlin.caseId}` } } });
    // Exactly what Lena gets for a case that does not exist.
    const missing = await get(`/cases/case_missing?scope=all`, LENA);
    expect(missing).toEqual({ status: 404, body: { error: { code: "not_found", message: "No case case_missing" } } });
    // Without ?manager= (the browser left it out) it is the same.
    expect((await get(`/cases/${berlin.caseId}?scope=all`, KATRIN)).status).toBe(404);
    expect((await get(`/cases/${munich.caseId}?scope=all&manager=${ISAR}`, KATRIN)).status).toBe(200);
    expect((await get(`/cases/${munich.caseId}?scope=all`, LENA)).status).toBe(200);
    expect((await get(`/cases/${berlin.caseId}?scope=all`, LENA)).status).toBe(200);
  });

  it("every read by id: 404 for Katrin on Arbio's, 200 on her own; Lena reads both", async () => {
    expect(munich.documentId).toBeTruthy();
    const ids = Object.values(berlin).filter((v): v is string => typeof v === "string" && v.length > 6);
    for (const path of reads(berlin)) {
      const r = await get(path, KATRIN);
      // A list asked by an id of someone else's is not found either.
      expect([path, r.status]).toEqual([path, 404]);
      expect(JSON.stringify(r.body)).not.toMatch(ARBIO_TEXT);
      expect(JSON.stringify(r.body)).not.toMatch(/Code:|Wi-Fi/);
      expect([path, r.body]).toEqual([path, { error: { code: "not_found", message: expect.stringMatching(/^No (case|conversation|guest conversation|ticket|job|document|suggestion|stay|apartment) \S+$/) } }]);
      // The same body Lena gets for a missing one, wherever the read side itself says "not found" (else a 500 today, not this card's).
      const id = ids.find((x) => ((r.body.error as { message: string }).message).endsWith(` ${x}`))!;
      const missing = await get(path.replaceAll(id, "missing_1"), LENA);
      if (missing.status === 404) expect([path, missing.body]).toEqual([path, { error: { ...(r.body.error as object), message: ((r.body.error as { message: string }).message).replace(id, "missing_1") } }]);
    }
    for (const path of reads(munich)) expect([path, (await get(path, KATRIN)).status]).toEqual([path, 200]);
    for (const path of [...reads(munich), ...reads(berlin)]) expect([path, (await get(path, LENA)).status]).toEqual([path, 200]);
  });

  it("writes on Arbio's case are refused as missing, and nothing changes (Join, a message, a job)", async () => {
    const before = await get(`/conversations/${berlin.conversationId}`, LENA);
    // A real free apartment for Berlin's guest: the refusal is the guard's, not a bad id's.
    const free = ((await get(`/cases/${berlin.caseId}/move-options`, LENA)).body as { unitId: string }[])[0];
    expect(free?.unitId).toBeTruthy();
    const writes: [string, string, unknown?][] = [
      ["POST", `/conversations/${berlin.conversationId}/members`],
      ["POST", `/conversations/${berlin.conversationId}/messages`, { text: "Hello from Isar", audience: "team" }],
      ["DELETE", `/conversations/${berlin.conversationId}/members/${LENA_ID}`],
      ["PATCH", `/conversations/${berlin.conversationId}/mode`, { mode: "assisted", assigneeId: "katrin" }],
      ["POST", `/cases/${berlin.caseId}/close`, { to: "resolved" }],
      ["POST", `/cases/${berlin.caseId}/set-severity`, { to: "low" }],
      ["POST", `/cases/${berlin.caseId}/move-guest`, { unitId: free!.unitId }],
      ["POST", `/cases/${berlin.caseId}/documents`, { kind: "refund" }],
      ["POST", `/jobs/${berlin.ticketKey}/move`, { to: "acknowledged" }],
      ["POST", `/jobs/${berlin.ticketKey}/take`],
      ["POST", `/jobs/${berlin.ticketId}/assign`, { assignee: "Katrin Huber" }],
      ["POST", `/jobs/${berlin.ticketId}/set-eta`, { eta: new Date(Date.now() + 3_600_000).toISOString() }],
      ["POST", `/jobs/${berlin.ticketId}/set-guest-facing`, { guestFacing: false }],
      ["POST", `/jobs/${berlin.ticketId}/estimate`, { amountEur: 980 }],
      ["POST", `/jobs/${berlin.ticketId}/comment`, { text: "x" }],
      ["POST", `/jobs`, { caseId: berlin.caseId, title: "x", team: "property_management", scope: { kind: "unit", unitId: berlin.unitId } }],
      ["POST", `/jobs/${berlin.ticketId}/set-scope`, { scope: { kind: "unit", unitId: berlin.unitId }, reason: "x" }],
      ["POST", `/conversations`, { reservationId: berlin.reservationId }],
      ["POST", `/cases`, { origin: "team", playbookId: "other", summary: "x", unitId: berlin.unitId }],
      ["POST", `/suggestions/run/${berlin.caseId}`],
    ];
    for (const [method, path, body] of writes) expect([method, path, (await call(method, path, KATRIN, body ?? {})).status]).toEqual([method, path, 404]);
    expect(await get(`/conversations/${berlin.conversationId}`, LENA)).toEqual(before);
    expect((await get(`/jobs/${berlin.ticketId}/timeline`, LENA)).body.some((e: { actor?: { staffId?: string } }) => e.actor?.staffId === "katrin")).toBe(false);
    // On her own room Join works as before.
    expect((await call("POST", `/conversations/${munich.conversationId}/members`, KATRIN, {})).status).toBe(201);
  });

  it("a guest's photo: Katrin with her headers gets Arbio's as missing", async () => {
    const em = orm.em.fork();
    // A guest's photo belongs to its message, and through it to the conversation.
    const photo = (conversation: string, id: string) => {
      em.create(MessageSchema, { id: `msg_${id}`, conversation, role: "guest", text: "photo", audience: "everyone", attachments: [{ id, mediaType: "image/png" }] });
      em.create(AttachmentSchema, { id, ownerKind: "message", ownerId: `msg_${id}`, sha256: "x", mediaType: "image/png", size: 3, data: Buffer.from("png") });
    };
    photo(berlin.conversationId, "att_berlin");
    photo(munich.conversationId, "att_munich");
    await em.flush();
    expect((await get(`/attachments/att_berlin`, KATRIN)).body).toEqual({ error: { code: "not_found", message: "No attachment att_berlin" } });
    expect((await get(`/attachments/att_munich`, KATRIN)).status).toBe(200);
    expect((await get(`/attachments/att_berlin`, LENA)).status).toBe(200);
  });
});

describe("a job's scope", () => {
  it("every apartment of a building scope and the stay of a reservation scope are checked; what is not an id refuses", async () => {
    const job = (scope: unknown, caseId: unknown = munich.caseId) => ({ caseId, title: "Check the lock", team: "property_management", scope });
    const refused: [string, unknown][] = [
      ["Munich + Berlin in one building job", job({ kind: "building", buildingId: "b_any", unitIds: [munich.unitId, berlin.unitId] })],
      ["Berlin second", job({ kind: "building", buildingId: "b_any", unitIds: [munich.unitId, munich.unitId, berlin.unitId] })],
      ["Berlin's stay in a Munich apartment", job({ kind: "reservation", reservationId: berlin.reservationId, unitId: munich.unitId })],
      ["a number for a case", job({ kind: "unit", unitId: munich.unitId }, 123)],
      ["an object for an apartment", job({ kind: "unit", unitId: { $ne: "x" } })],
      ["an empty apartment", job({ kind: "unit", unitId: "" })],
    ];
    for (const [what, body] of refused) expect([what, (await call("POST", "/jobs", KATRIN, body)).status]).toEqual([what, 404]);
    for (const [what, body] of refused.slice(0, 3)) {
      const scope = (body as { scope: unknown }).scope;
      expect([what, (await call("POST", `/jobs/${munich.ticketId}/set-scope`, KATRIN, { scope, reason: "x" })).status]).toEqual([what, 404]);
    }
    // Her own, with a real body: the job is made.
    expect((await call("POST", "/jobs", KATRIN, job({ kind: "reservation", reservationId: munich.reservationId, unitId: munich.unitId }))).status).toBe(201);
    // Lena may put both in one job, as before (zod and the service decide).
    expect((await call("POST", "/jobs", LENA, job({ kind: "building", buildingId: "b_any", unitIds: [munich.unitId, berlin.unitId] }))).status).not.toBe(404);
  });
});

describe("lists", () => {
  it("Katrin's lists hold Isar Homes only, whatever ?manager= says; Lena's are unchanged", async () => {
    const board = await get(`/cases?scope=all`, KATRIN);
    const places = JSON.stringify(board.body);
    expect(places).toContain("Schelling 10");
    expect(places).not.toMatch(ARBIO_TEXT);
    // Asking for Arbio's apartments never widens: nothing.
    expect((await get(`/apartments?manager=${ORGANISATION_ID}`, KATRIN)).body).toEqual([]);
    expect((await get(`/apartments`, KATRIN)).body.every((a: { code: string }) => a.code.startsWith("MUC-"))).toBe(true);
    expect((await get(`/apartments/${berlin.unitCode}`, KATRIN)).status).toBe(404);
    // Isar Homes' teams, and Arbio's teams of the kinds Isar has none of (guest communication answers their guests too).
    expect((await get(`/teams`, KATRIN)).body.map((t: { id: string }) => t.id).sort()).toEqual([...ARBIO_FALLBACK_TEAMS, "t_isar_clean", "t_isar_gx", "t_isar_pm"].sort());
    expect((await get(`/managers`, KATRIN)).body.map((m: { id: string }) => m.id)).toEqual([ISAR]);
    const cases = ((await get(`/cases?scope=all`, KATRIN)).body as { items: { caseId: string }[] }).items;
    expect(cases.length).toBeGreaterThan(0);
    expect(cases.map((c) => c.caseId)).not.toContain(berlin.caseId);
    const tickets = ((await get(`/jobs`, KATRIN)).body as { jobs: { id: string }[] }).jobs;
    expect(tickets.map((t) => t.id)).toContain(munich.ticketId);
    expect(tickets.map((t) => t.id)).not.toContain(berlin.ticketId);
    // Lena: everything, partner cases included.
    const lena = ((await get(`/cases?scope=all`, LENA)).body as { items: { caseId: string }[] }).items;
    expect(lena.map((c) => c.caseId)).toEqual(expect.arrayContaining([berlin.caseId, munich.caseId]));
    expect(JSON.stringify((await get(`/cases?scope=all`, LENA)).body)).toMatch(/Lindenhof/);
    expect((await get(`/managers`, LENA)).body).toHaveLength(2);
  });

  it("the owner portal's sign-in list says who, nothing more", async () => {
    const owners = (await get(`/owners`, {})).body as Record<string, unknown>[];
    expect(owners.length).toBeGreaterThan(0);
    for (const o of owners) expect(Object.keys(o).sort()).toEqual(["id", "name"]);
  });

  it("a proposal shows Katrin only her own cases as evidence", async () => {
    const all = (await get(`/playbooks/proposals`, LENA)).body as { id: string; caseIds: string[] }[];
    const mine = (await get(`/playbooks/proposals`, KATRIN)).body as { id: string; caseIds: string[] }[];
    const isar = new Set((await orm.em.fork().find(CaseSchema, { unit: { manager: ISAR } })).map((c) => c.id));
    for (const p of mine) expect(p.caseIds.every((id) => isar.has(id))).toBe(true);
    for (const p of all) {
      const r = await get(`/playbooks/proposals/${p.id}`, KATRIN);
      if (p.caseIds.some((id) => isar.has(id))) expect(r.body.caseIds).toEqual(p.caseIds.filter((id) => isar.has(id)));
      else expect(r.status).toBe(404);
    }
  });
});

describe("playbooks", () => {
  it("the playbook page lists only proposals with her cases, with only her cases; deciding and learning are not hers", async () => {
    const isar = new Set((await orm.em.fork().find(CaseSchema, { unit: { manager: ISAR } })).map((c) => c.id));
    const all = (await get(`/playbooks/proposals?status=pending`, LENA)).body as { id: string; playbookId: string; caseIds: string[] }[];
    expect(all.length).toBeGreaterThan(0);
    for (const playbookId of new Set(all.map((p) => p.playbookId))) {
      const page = await get(`/playbooks/${playbookId}`, LENA);
      // A new playbook's proposal has no page until it is published.
      if (page.status === 404) continue;
      const lena = page.body as { proposals: { id: string; caseIds: string[] }[] };
      const katrin = (await get(`/playbooks/${playbookId}`, KATRIN)).body as { proposals: { id: string; caseIds: string[] }[] };
      const expected = lena.proposals.flatMap((p) => {
        const caseIds = p.caseIds.filter((id) => isar.has(id));
        return caseIds.length ? [{ id: p.id, caseIds }] : [];
      });
      expect(katrin.proposals.map((p) => ({ id: p.id, caseIds: p.caseIds }))).toEqual(expected);
    }
    // At least one proposal of Arbio's alone, hidden from her on the page and by id.
    const arbioOnly = all.find((p) => !p.caseIds.some((id) => isar.has(id)));
    expect(arbioOnly).toBeTruthy();
    const page = await get(`/playbooks/${arbioOnly!.playbookId}`, KATRIN);
    if (page.status === 200) expect(page.body.proposals.map((p: { id: string }) => p.id)).not.toContain(arbioOnly!.id);
    expect((await get(`/playbooks/proposals/${arbioOnly!.id}`, KATRIN)).status).toBe(404);

    // Deciding (even one with her cases) and a learning run: not there for her; nothing changed.
    const mine = all.find((p) => p.caseIds.some((id) => isar.has(id)))!;
    for (const decision of ["publish", "dismiss"]) {
      const r = await call("POST", `/playbooks/proposals/${mine.id}/decide`, KATRIN, { decision });
      expect(r).toEqual({ status: 404, body: { error: { code: "not_found", message: `Cannot POST /playbooks/proposals/${mine.id}/decide` } } });
    }
    expect((await get(`/playbooks/proposals/${mine.id}`, LENA)).body.status).toBe("pending");
    expect((await call("POST", `/playbooks/learn`, KATRIN, {})).status).toBe(404);
    expect((await call("POST", `/playbooks/learn`, LENA, {})).status).toBe(200);
  });

  it("taking a change back is not hers either; the history is the platform's, colleagues by first name", async () => {
    const isar = new Set((await orm.em.fork().find(CaseSchema, { unit: { manager: ISAR } })).map((c) => c.id));
    const all = (await get(`/playbooks/proposals?status=pending`, LENA)).body as { id: string; kind: string; playbookId: string; caseIds: string[] }[];
    // A change resting on Arbio's cases only (the seed's rests on both: narrowed here), published by Lena.
    const change = all.find((p) => p.kind === "change")!;
    const em = orm.em.fork();
    const row = await em.findOneOrFail(PlaybookProposalSchema, change.id);
    row.caseIds = change.caseIds.filter((id) => !isar.has(id));
    await em.flush();
    const arbioChange = { ...change, caseIds: row.caseIds };
    expect(arbioChange.caseIds.length).toBeGreaterThan(0);
    expect((await call("POST", `/playbooks/proposals/${arbioChange.id}/decide`, LENA, { decision: "publish" })).status).toBe(200);
    type V = { id: string; summary: string | null; publishedBy: { name?: string } | null };
    const lena = (await get(`/playbooks/${arbioChange.playbookId}`, LENA)).body as { history: V[]; proposals: { id: string }[] };
    const katrin = (await get(`/playbooks/${arbioChange.playbookId}`, KATRIN)).body as { history: V[]; proposals: { id: string }[] };
    // Published changes may be read by anyone: the same versions and summaries; Lena by first name for Katrin.
    expect(katrin.history.map((v) => [v.id, v.summary])).toEqual(lena.history.map((v) => [v.id, v.summary]));
    expect(lena.history[0]!.publishedBy?.name).toBe("Lena Hartmann");
    expect(katrin.history[0]!.publishedBy?.name).toBe("Lena");
    expect(JSON.stringify(katrin.history)).not.toContain("Hartmann");
    // No case ids of Arbio's anywhere on her page.
    for (const id of arbioChange.caseIds) expect(JSON.stringify(katrin)).not.toContain(id);

    // Going back and bringing back: not there for her; nothing changed.
    const back = await call("POST", `/playbooks/${arbioChange.playbookId}/versions/code/restore`, KATRIN, {});
    expect(back).toEqual({ status: 404, body: { error: { code: "not_found", message: `Cannot POST /playbooks/${arbioChange.playbookId}/versions/code/restore` } } });
    expect(((await get(`/playbooks/${arbioChange.playbookId}`, LENA)).body as { history: unknown[] }).history).toHaveLength(lena.history.length);
    // Bringing back: Lena throws the new playbook's draft away; Katrin cannot bring it back, Lena can.
    const mine = all.find((p) => p.id !== arbioChange.id)!;
    expect((await call("POST", `/playbooks/proposals/${mine.id}/decide`, LENA, { decision: "dismiss" })).status).toBe(200);
    expect((await call("POST", `/playbooks/proposals/${mine.id}/decide`, KATRIN, { decision: "bring_back" })).status).toBe(404);
    expect((await get(`/playbooks/proposals/${mine.id}`, LENA)).body.status).toBe("dismissed");
    expect((await call("POST", `/playbooks/proposals/${mine.id}/decide`, LENA, { decision: "bring_back" })).status).toBe(200);
  });
});

describe("the ops stream", () => {
  /** What arrives on /stream/ops for `staff` while `act` runs. */
  async function heard(staff: string | null, act: () => Promise<unknown>) {
    const ctl = new AbortController();
    const r = await fetch(`${base}/stream/ops${staff ? `?staff=${staff}` : ""}`, { signal: ctl.signal });
    const reader = r.body!.getReader();
    let text = "";
    const reading = (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += new TextDecoder().decode(value);
        }
      } catch {
        // aborted
      }
    })();
    await settle(100);
    await act();
    await settle(400);
    ctl.abort();
    await reading;
    return text;
  }

  it("Katrin hears Isar Homes' events only; Lena hears both", async () => {
    const both = async () => {
      await call("POST", `/conversations/${berlin.conversationId}/messages`, LENA, { text: "Berlin note BER-ONLY", audience: "team" });
      await call("POST", `/conversations/${munich.conversationId}/messages`, LENA, { text: "Munich note", audience: "team" });
    };
    const katrin = await heard("katrin", both);
    expect(katrin).toContain(munich.conversationId);
    expect(katrin).not.toContain(berlin.conversationId);
    const lena = await heard(LENA_ID, both);
    expect(lena).toContain(munich.conversationId);
    expect(lena).toContain(berlin.conversationId);
  });

  it("job, case and paper events too: Katrin hears Munich's only", async () => {
    const changes = async () => {
      await call("POST", `/jobs/${berlin.ticketId}/comment`, LENA, { text: "Berlin job note" });
      await call("POST", `/cases/${berlin.caseId}/set-severity`, LENA, { to: "high" });
      await call("POST", `/cases/${berlin.caseId}/documents`, LENA, { kind: "stay_confirmation" });
      await call("POST", `/jobs/${munich.ticketId}/comment`, LENA, { text: "Munich job note" });
    };
    const katrin = await heard("katrin", changes);
    expect(katrin).toContain(munich.ticketId);
    for (const id of [berlin.ticketId, berlin.caseId]) expect(katrin).not.toContain(id);
    const lena = await heard(LENA_ID, changes);
    for (const id of [berlin.ticketId, berlin.caseId, munich.ticketId]) expect(lena).toContain(id);
  });

  it("what cannot be put to a manager reaches a partner's person only when it is the platform's", async () => {
    const access = new AccessService(orm.em);
    const base = { id: "evt_1", at: new Date().toISOString(), actor: { type: "system" } };
    expect(await access.eventVisible([ISAR], { ...base, type: "playbook.published", playbookId: "no_hot_water", proposalId: null } as never)).toBe(true);
    expect(await access.eventVisible([ISAR], { ...base, type: "owner.something", unitId: berlin.unitId, ownerId: "7744564f62565b04b93a2314" } as never)).toBe(false);
    expect(await access.eventVisible(null, { ...base, type: "owner.something", ownerId: "7744564f62565b04b93a2314" } as never)).toBe(true);
  });

  it("a staff conversation stream of Arbio's is not found for Katrin", async () => {
    expect((await fetch(`${base}/stream/conversations/${berlin.conversationId}?audience=staff&staff=katrin`)).status).toBe(404);
    const ctl = new AbortController();
    const own = await fetch(`${base}/stream/conversations/${munich.conversationId}?audience=staff&staff=katrin`, { signal: ctl.signal });
    expect(own.status).toBe(200);
    ctl.abort();
  });
});

it("Ask Fixie: for Katrin the tools and the page on screen are Isar Homes' only", async () => {
  const s = services(orm);
  const { model, prompts } = scriptedModel([{ tools: [{ name: "find_tickets", input: { includeClosed: true } }] }, { text: "Here is what is open." }]);
  const board = new JobViewService(orm.em, s.conversations);
  const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments));
  const assistant = new AssistantService(new AgentsService(s.cases, s.tickets, s.workflow, model, board, apartments), board, new RoomFactsService(orm.em, s.conversations, board), apartments, s.conversations, new AccessService(orm.em));
  const ask: UIMessage = { id: "m1", role: "user", parts: [{ type: "text", text: "what is open?" }] };
  for await (const _ of assistant.chat([ask], { path: "/board", conversationId: berlin.conversationId, ticketKey: berlin.ticketKey, apartmentCode: berlin.unitCode }, { type: "staff", staffId: "katrin", name: "Katrin Huber" }) as unknown as AsyncIterable<UIMessageChunk>);
  const seen = JSON.stringify(prompts);
  expect(seen).toContain("MUC-");
  expect(seen).not.toMatch(ARBIO_TEXT);
  expect(seen).not.toContain(berlin.ticketKey);
});

it("Ask Fixie: get_ticket and get_apartment answer Arbio's as missing for Katrin", async () => {
  const s = services(orm);
  const { model, prompts } = scriptedModel([
    { tools: [{ name: "get_ticket", input: { key: berlin.ticketKey } }, { name: "get_apartment", input: { code: berlin.unitCode } }, { name: "get_ticket", input: { key: munich.ticketKey } }] },
    { text: "Done." },
  ]);
  const board = new JobViewService(orm.em, s.conversations);
  const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments));
  const assistant = new AssistantService(new AgentsService(s.cases, s.tickets, s.workflow, model, board, apartments), board, new RoomFactsService(orm.em, s.conversations, board), apartments, s.conversations, new AccessService(orm.em));
  const ask: UIMessage = { id: "m1", role: "user", parts: [{ type: "text", text: "tell me about these" }] };
  for await (const _ of assistant.chat([ask], { path: "/board" }, { type: "staff", staffId: "katrin", name: "Katrin Huber" }) as unknown as AsyncIterable<UIMessageChunk>);
  const seen = JSON.stringify(prompts.at(-1));
  expect(seen).toContain(`No ticket ${berlin.ticketKey}`);
  expect(seen).toContain(`No apartment ${berlin.unitCode}`);
  expect(seen).toContain("MUC-SCH");
  const berlinCase = await orm.em.fork().findOneOrFail(CaseSchema, berlin.caseId);
  expect(seen).not.toContain(berlinCase.summary);
});

it("Fixie in an Isar Homes room answers within Isar Homes, whoever asks (Lena too)", async () => {
  const s = services(orm);
  const { model, prompts } = scriptedModel([{ tools: [{ name: "find_tickets", input: { includeClosed: true } }] }, { text: "Here is what is open." }]);
  const board = new JobViewService(orm.em, s.conversations);
  const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments));
  const assistant = new AssistantService(new AgentsService(s.cases, s.tickets, s.workflow, model, board, apartments), board, new RoomFactsService(orm.em, s.conversations, board), apartments, s.conversations, new AccessService(orm.em));
  const lena = { type: "staff" as const, staffId: LENA_ID, name: "Lena Hartmann" };
  await s.conversations.post(munich.conversationId, { role: "staff", text: "@Fixie what is open in Berlin?", audience: "team" }, lena);
  await assistant.onMessage(s.published.findLast((e) => e.type === "message.received")!);
  const seen = JSON.stringify(prompts);
  expect(seen).toContain("MUC-");
  expect(seen).not.toMatch(ARBIO_TEXT);
  // In an Arbio room, as before: everything.
  const { model: m2, prompts: p2 } = scriptedModel([{ tools: [{ name: "find_tickets", input: { includeClosed: true } }] }, { text: "ok" }]);
  const arbio = new AssistantService(new AgentsService(s.cases, s.tickets, s.workflow, m2, board, apartments), board, new RoomFactsService(orm.em, s.conversations, board), apartments, s.conversations, new AccessService(orm.em));
  await s.conversations.post(berlin.conversationId, { role: "staff", text: "@Fixie anything in Munich?", audience: "team" }, lena);
  await arbio.onMessage(s.published.findLast((e) => e.type === "message.received")!);
  expect(JSON.stringify(p2)).toMatch(/LST-73/);
  expect(JSON.stringify(p2)).toMatch(/MUC-/);
});

it("the copilot's tools read only the conversation's own manager's", async () => {
  const s = services(orm);
  const board = new JobViewService(orm.em, s.conversations);
  const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments));
  const deps = new AgentsService(s.cases, s.tickets, s.workflow, undefined, board, apartments, undefined, new AccessService(orm.em)).modelDeps.staff;
  const bound = { conversationId: munich.conversationId, reservationId: munich.reservationId };
  await expect(deps.reservationContext(berlin.reservationId, bound)).rejects.toThrow(`No stay ${berlin.reservationId}`);
  await expect(deps.listTickets({ caseId: berlin.caseId }, bound)).rejects.toThrow(`No case ${berlin.caseId}`);
  await expect(deps.listTickets({ unitId: berlin.unitId }, bound)).rejects.toThrow(`No apartment ${berlin.unitId}`);
  expect((await deps.reservationContext(munich.reservationId, bound)).unit.idReference).toBe(munich.unitCode);
  expect((await deps.listTickets({ caseId: munich.caseId }, bound)).length).toBeGreaterThan(0);
});

it("a partner's person on a route that says nothing, and on the platform's own actions: 404; others pass", async () => {
  const access = new AccessService(orm.em);
  const ctxFor = (handler: () => void, staff?: string) => {
    const req = { method: "GET", path: "/somewhere", query: {}, params: {}, header: (n: string) => (n === "x-staff-id" ? staff : undefined) };
    return { getType: () => "http", getHandler: () => handler, switchToHttp: () => ({ getRequest: () => req }) } as never;
  };
  const guard = new AccessGuard(new Reflector(), access);
  const bare = () => {};
  await expect(guard.canActivate(ctxFor(bare, "katrin"))).rejects.toThrow("Cannot GET /somewhere");
  expect(await guard.canActivate(ctxFor(bare, LENA_ID))).toBe(true);
  // Without a staff id a route that says nothing is the team's: 401 (the default deny).
  await expect(guard.canActivate(ctxFor(bare))).rejects.toThrow("Sign in as a colleague");
  // An id nobody has is no colleague: never the platform's.
  await expect(guard.canActivate(ctxFor(bare, "someone_unknown"))).rejects.toThrow("Sign in as a colleague");
  const reset = Object.getOwnPropertyDescriptor(DemoController.prototype, "reset")!.value;
  await expect(guard.canActivate(ctxFor(reset, "katrin"))).rejects.toThrow("Cannot GET /somewhere");
});

it("a person of two partner managers sees both, in a fixed order", async () => {
  const em = orm.em.fork();
  em.create(ManagerSchema, { id: "m_spree", name: "Spree Homes", kind: "third_party" });
  await createTeam(em, { id: "t_spree", kind: "cleaning", name: "Spree Cleaning", city: "Berlin", manager: "m_spree", people: [{ id: "katrin", name: "Katrin Huber" }] });
  await em.flush();
  try {
    expect(await new AccessService(orm.em).partnerOf("katrin")).toEqual([ISAR, "m_spree"]);
  } finally {
    await orm.em.fork().nativeDelete(TeamSchema, { id: "t_spree" });
    await orm.em.fork().nativeDelete(ManagerSchema, { id: "m_spree" });
  }
});

it("every route of the app says how it is scoped (walked from AppModule)", () => {
  type Mod = { module?: unknown; controllers?: unknown[]; imports?: unknown[] };
  const seen = new Set<unknown>();
  const controllers = new Set<new (...a: never[]) => unknown>();
  const walk = (m: unknown) => {
    if (!m || seen.has(m)) return;
    seen.add(m);
    const dyn = typeof m === "object" ? (m as Mod) : null;
    const cls = dyn ? dyn.module : m;
    const meta = (key: string): unknown[] => (typeof cls === "function" ? (Reflect.getMetadata(key, cls) ?? []) : []);
    for (const c of [...meta("controllers"), ...(dyn?.controllers ?? [])]) controllers.add(c as new (...a: never[]) => unknown);
    for (const i of [...meta("imports"), ...(dyn?.imports ?? [])]) walk(i);
  };
  walk(AppModule);
  expect(controllers.size).toBeGreaterThanOrEqual(19);
  const missing: string[] = [];
  for (const c of controllers) {
    for (const name of Object.getOwnPropertyNames(c.prototype)) {
      const fn = (c.prototype as Record<string, unknown>)[name];
      if (name === "constructor" || typeof fn !== "function" || Reflect.getMetadata("path", fn) === undefined) continue;
      const rules: Rule[] = Reflect.getMetadata(ACCESS, fn) ?? [];
      if (!rules.length) missing.push(`${c.name}.${name}`);
    }
  }
  expect(missing).toEqual([]);
});

describe("the city picker", () => {
  it("Katrin sees Munich only, with its four apartments; Lena every city", async () => {
    const katrin = await get(`/apartments/cities?manager=${ISAR}`, KATRIN);
    expect(katrin.status).toBe(200);
    expect((katrin.body as unknown as { city: string; apartments: number }[]).map((c) => [c.city, c.apartments])).toEqual([["Munich", 4]]);
    // Without ?manager= she is narrowed the same way.
    expect(((await get(`/apartments/cities`, KATRIN)).body as unknown as { city: string }[]).map((c) => c.city)).toEqual(["Munich"]);
    // Asking for another manager's cities gives nothing of theirs.
    expect(((await get(`/apartments/cities?manager=${ORGANISATION_ID}`, KATRIN)).body as unknown as { city: string }[]).map((c) => c.city)).not.toContain("Berlin");
    const lena = (await get(`/apartments/cities`, LENA)).body as unknown as { city: string }[];
    expect(lena.map((c) => c.city)).toEqual(["Berlin", "Munich", "Wien"]);
  });
});
