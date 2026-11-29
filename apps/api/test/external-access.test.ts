/**
 * External partners: a cleaner (Olena, CleanCrew Berlin) and a technician (Haustechnik Kowalczyk) sign in
 * and see only their own work. Only routes marked `Access.external` answer them, and only for their own
 * jobs, those jobs' cases and apartments; the door code only while their job there is on. Over http, on the
 * demo seed; an employee (Lena) reads everything as before.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { JobsView } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { CopilotModule } from "../src/copilot/copilot.module.js";
import { DecisionsModule } from "../src/decisions/decisions.module.js";
import { DispatcherModule } from "../src/dispatcher/dispatcher.module.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { AttachmentSchema, CaseSchema, EventSchema, MessageSchema, PersonSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { AccessModule } from "../src/http/access.js";
import { ApartmentsController } from "../src/http/apartments.controller.js";
import { BoardController } from "../src/http/board.controller.js";
import { CaseViewController } from "../src/http/case-view.controller.js";
import { JobsController } from "../src/http/jobs.controller.js";
import { KnowledgeController } from "../src/http/knowledge.controller.js";
import { OwnersController } from "../src/http/owners.controller.js";
import { LearningModule } from "../src/learning/learning.module.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { DEMO } from "../src/seed/demo.js";
import { seedDemoWithCases } from "./demo-cases.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { StreamModule } from "../src/stream/stream.module.js";
import { createTestOrm, services } from "./db.js";

const LENA = { "x-staff-id": "80204b2637f39f058f9823c3", "x-staff-name": "Lena Hartmann" };
const OLENA_ID = "85ff793cc76fd28735c18e50";
const KOWALCZYK_ID = "b70fe5232d0d2703da973a5d";
const OLENA = { "x-staff-id": OLENA_ID, "x-staff-name": "Olena Shevchenko" };
const KOWALCZYK = { "x-staff-id": KOWALCZYK_ID, "x-staff-name": "Haustechnik Kowalczyk" };
const OWNER_ID = "7744564f62565b04b93a2314";
const MEHMET_ID = "2fcb089de60880a30459fbe0";
const HOUR = 3_600_000;

let orm: MikroORM;
let app: INestApplication;
let base: string;

/** One partner's job and what hangs off it, and something of someone else's. */
type Theirs = { who: Record<string, string>; id: string; jobId: string; jobKey: string; caseId: string; unitCode: string };
let olena: Theirs;
let kowalczyk: Theirs;
let other: { jobKey: string; caseId: string; unitCode: string };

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
const showDoor = (code: string, who: Record<string, string>) => call("POST", `/apartments/${code}/access/codes/door/show`, who);
/** The job's time, set as the plan would: the door code's window follows it. */
const setTime = (jobId: string, at: Date) => orm.em.fork().nativeUpdate(TicketSchema, { id: jobId }, { eta: at, dueAt: at });

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemoWithCases({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });

  const em = orm.em.fork();
  // Each partner has one job here: the plan's other jobs of theirs go to nobody.
  await em.nativeUpdate(TicketSchema, { assignee: { $in: [OLENA_ID, KOWALCZYK_ID] } }, { assignee: null });
  const lena = { type: "staff", staffId: LENA["x-staff-id"], name: LENA["x-staff-name"] } as const;
  const caseOf = async (reservationId: string) => (await em.findOneOrFail(CaseSchema, { reservation: reservationId }, { orderBy: { createdAt: "desc" }, populate: ["unit"] }));

  // Olena cleans the Kanalblick Loft before Carlos arrives (S05's case).
  const carlos = await caseOf(DEMO.carlos.reservationId);
  const clean = await s.tickets.create(
    { caseId: carlos.id, title: "Clean the Kanalblick Loft before Carlos arrives", description: "A full clean before the arrival.", team: "cleaning", scope: { kind: "reservation", reservationId: DEMO.carlos.reservationId, unitId: DEMO.carlos.unitId }, priority: "p3", slaMinutes: 240, playbookStep: null, guestFacing: false },
    lena,
  );
  await s.tickets.assign(clean.id, { assigneeId: OLENA_ID }, lena);
  olena = { who: OLENA, id: OLENA_ID, jobId: clean.id, jobKey: clean.key, caseId: carlos.id, unitCode: carlos.unit.idReference };

  // Kowalczyk takes Anna's boiler (S01's job for Property Management Berlin, nobody's yet).
  const anna = await caseOf(DEMO.anna.reservationId);
  const boiler = await em.findOneOrFail(TicketSchema, { case: anna.id, team: "property_management" });
  boiler.assignee = em.getReference(PersonSchema, KOWALCZYK_ID);
  await em.flush();
  kowalczyk = { who: KOWALCZYK, id: KOWALCZYK_ID, jobId: boiler.id, jobKey: boiler.key, caseId: anna.id, unitCode: anna.unit.idReference };

  // Someone else's: S02's lock job (Sophie's) on its team case at Studio 11, and an apartment none of theirs.
  const lock = await em.findOneOrFail(TicketSchema, { scope: { reservationId: DEMO.daniel.reservationId } } as never, { populate: ["case"] });
  const elsewhere = await em.findOneOrFail(UnitSchema, { idReference: "LST-7310" });
  other = { jobKey: lock.key, caseId: lock.case!.id, unitCode: elsewhere.idReference };

  class TestApp {}
  Module({
    imports: [
      MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }),
      EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }),
      DomainModule,
      AccessModule,
      ReadModule,
      StreamModule,
      CopilotModule,
      DispatcherModule,
      DecisionsModule,
      LearningModule,
    ],
    controllers: [JobsController, BoardController, CaseViewController, ApartmentsController, OwnersController, KnowledgeController],
    providers: [...HTTP_GLOBALS],
  })(TestApp);
  const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
}, 120_000);

afterAll(async () => {
  await app?.close();
  await orm?.close();
});

/** The team's routes a partner never reaches: 404, the body of a route that is not there. */
const teamOnly = (x: Theirs) => [
  `/cases/${x.caseId}`,
  `/cases/${x.caseId}/work`,
  `/cases/${x.caseId}/stay`,
  `/cases/${x.caseId}/apartment`,
  "/decisions",
  "/emails",
  "/knowledge",
  `/owners/${OWNER_ID}`,
  "/apartments",
  `/apartments/${x.unitCode}`,
  "/playbooks",
  "/teams",
];

describe.each([
  ["a cleaner", () => olena],
  ["a technician", () => kowalczyk],
])("%s", (_, theirs) => {
  it("the Board lists only their own jobs and no technicians", async () => {
    const x = theirs();
    const r = await get("/jobs?scope=all", x.who);
    expect(r.status).toBe(200);
    const view = JobsView.parse(r.body);
    expect(view.jobs.map((j) => j.key)).toEqual([x.jobKey]);
    expect([...view.jobs, ...view.doneToday].every((j) => j.person?.id === x.id)).toBe(true);
    expect([...view.jobs, ...view.doneToday].every((j) => j.case?.jobs === undefined)).toBe(true);
    expect(view.technicians).toEqual([]);
  });

  it("their job and its case by address; anyone else's job and case are not found", async () => {
    const x = theirs();
    const job = await get(`/jobs/${x.jobKey}`, x.who);
    expect(job.status).toBe(200);
    const d = job.body as { conversation: { audience: string }[]; timeline: { type: string }[]; related: unknown[]; ownerApproval: unknown };
    expect(d.related).toEqual([]);
    expect(d.ownerApproval).toBeNull();
    expect(d.conversation.every((m) => m.audience === "everyone")).toBe(true);
    expect(d.timeline.every((e) => e.type.startsWith("ticket.") && !/decision|cost|suggestion/.test(e.type))).toBe(true);
    const events = (await get(`/jobs/${x.jobKey}/timeline`, x.who)).body as { type: string }[];
    expect(events.every((e) => e.type.startsWith("ticket.") && e.type !== "ticket.cost_estimated")).toBe(true);
    expect((await get(`/jobs/${x.jobId}`, x.who)).status).toBe(200);
    expect(await get(`/jobs/${other.jobKey}`, x.who)).toEqual({ status: 404, body: { error: { code: "not_found", message: `No job ${other.jobKey}` } } });
    expect((await get(`/cases/${x.caseId}/messages`, x.who)).status).toBe(200);
    const said = (await get(`/cases/${x.caseId}/messages`, x.who)).body as { audience: string }[];
    expect(said.every((m) => m.audience === "everyone")).toBe(true);
    for (const path of [`/cases/${other.caseId}`, `/cases/${other.caseId}/messages`, `/cases/${other.caseId}/work`]) expect([path, (await get(path, x.who)).status]).toEqual([path, 404]);
  });

  it("the team's routes are not there for them", async () => {
    const x = theirs();
    for (const path of teamOnly(x)) {
      const r = await get(path, x.who);
      expect([path, r.status]).toEqual([path, 404]);
      expect(JSON.stringify(r.body)).not.toMatch(/LST-7310|Anna|Daniel/);
    }
  });

  it("the door code of their job's apartment only from 2 hours before its time until 4 hours after; another apartment's never", async () => {
    const x = theirs();
    const now = Date.now();
    await setTime(x.jobId, new Date(now + HOUR));
    const shown = await showDoor(x.unitCode, x.who);
    expect(shown.status, JSON.stringify(shown.body)).toBe(201);
    expect(shown.body).toMatchObject({ which: "door", value: expect.any(String) });
    await setTime(x.jobId, new Date(now - 3 * HOUR));
    expect((await showDoor(x.unitCode, x.who)).status).toBe(201);
    for (const at of [now + 3 * HOUR, now - 5 * HOUR]) {
      await setTime(x.jobId, new Date(at));
      const r = await showDoor(x.unitCode, x.who);
      expect(r).toMatchObject({ status: 422, body: { error: { code: "refused", message: expect.stringMatching(/only while your job there is on/) } } });
    }
    await setTime(x.jobId, new Date(now + HOUR));
    expect((await showDoor(other.unitCode, x.who)).status).toBe(404);
  });

  it("their job's case only while the job is open, and for a day after it is done", async () => {
    const x = theirs();
    const em = orm.em.fork();
    await em.nativeUpdate(TicketSchema, { id: x.jobId }, { status: "done", updatedAt: new Date(Date.now() - HOUR) });
    expect((await get(`/cases/${x.caseId}/messages`, x.who)).status).toBe(200);
    await em.nativeUpdate(TicketSchema, { id: x.jobId }, { updatedAt: new Date(Date.now() - 25 * HOUR) });
    for (const path of [`/cases/${x.caseId}/messages`, `/jobs/${x.jobKey}`]) expect([path, (await get(path, x.who)).status]).toEqual([path, 404]);
    await em.nativeUpdate(TicketSchema, { id: x.jobId }, { status: "todo", updatedAt: new Date() });
  });
});

describe("an employee", () => {
  it("still reads every route the partners are refused, and anyone's job, case and code", async () => {
    for (const x of [olena, kowalczyk]) {
      for (const path of [...teamOnly(x).filter((p) => !p.startsWith("/owners/")), `/jobs/${other.jobKey}`, `/cases/${other.caseId}`, `/cases/${other.caseId}/work`]) expect([path, (await get(path, LENA)).status]).toEqual([path, 200]);
      // The owner portal is the owner's own: the handler refuses a colleague, the guard does not hide it.
      expect((await get(`/owners/${OWNER_ID}`, LENA)).status).toBe(403);
      await setTime(x.jobId, new Date(Date.now() + 10 * HOUR));
      expect((await showDoor(x.unitCode, LENA)).status).toBe(201);
    }
    // Another apartment: past the guard for her; without a stay or a code of its own there is nothing to show.
    expect(await showDoor(other.unitCode, LENA)).toMatchObject({ body: { error: { message: `No door code is set for ${other.unitCode}` } } });
    expect((await get("/jobs?scope=all", LENA)).body.jobs.length).toBeGreaterThan(2);
  });
});

describe("marking a job done", () => {
  const PHOTO = `data:image/png;base64,${Buffer.from("\x89PNG\r\n\x1a\n0000").toString("base64")}`;
  it("with a note and a photo: a team line with the photo in the case group, and the note on the move", async () => {
    // The note itself is said by the case group's done line (job-room-lines, done-note-once.test.ts).
    const r = await call("POST", `/jobs/${olena.jobKey}/move`, olena.who, { to: "done", note: "Fridge defrosted, towels restocked.", photo: PHOTO });
    expect(r.status).toBe(200);
    const em = orm.em.fork();
    expect((await em.findOneOrFail(TicketSchema, olena.jobId)).status).toBe("done");
    const conversation = (await em.findOneOrFail(CaseSchema, olena.caseId)).conversation.id;
    const line = await em.findOneOrFail(MessageSchema, { conversation, text: { $like: "Photo of the finished work%" } });
    expect(line).toMatchObject({ audience: "team", role: "staff" });
    expect(await em.count(AttachmentSchema, { ownerKind: "message", ownerId: line.id })).toBe(1);
    const [comment] = await em.find(EventSchema, { type: "ticket.comment", ticketId: olena.jobId }, { orderBy: { at: "desc" }, limit: 1 });
    expect(comment?.payload).toMatchObject({ text: "Fridge defrosted, towels restocked." });
    await em.nativeUpdate(TicketSchema, { id: olena.jobId }, { status: "todo", updatedAt: new Date() });
  });

  it("a note goes only with done", async () => {
    expect((await call("POST", `/jobs/${olena.jobKey}/move`, olena.who, { to: "in_progress", note: "Starting" })).status).toBe(422);
  });
});

describe("the owner's note on a repair's cost", () => {
  it("reaches the technician on their job, never a guest", async () => {
    const em = orm.em.fork();
    const washer = await em.findOneOrFail(TicketSchema, { jobId: 31143390 }, { populate: ["ownerDecision"] });
    washer.assignee = em.getReference(PersonSchema, KOWALCZYK_ID);
    await em.flush();
    const note = "Please keep the old motor, I want to see it.";
    const decided = await call("POST", `/decisions/${washer.ownerDecision!.id}/decide`, { "x-owner-id": MEHMET_ID }, { outcome: "approve", note });
    expect(decided.status).toBe(200);

    const job = await get(`/jobs/${washer.key}`, KOWALCZYK);
    expect(job.body).toMatchObject({ ownerNote: { approved: true, note }, ownerApproval: null });
    expect((await get(`/jobs/${washer.key}`, LENA)).body.ownerNote).toMatchObject({ approved: true, note });

    const toGuests = await em.find(MessageSchema, { audience: "everyone" });
    expect(toGuests.filter((m) => m.text.includes(note))).toEqual([]);
    await em.nativeUpdate(TicketSchema, { id: washer.id }, { assignee: null });
  });
});
