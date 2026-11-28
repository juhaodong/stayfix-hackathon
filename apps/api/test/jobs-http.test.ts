/**
 * Jobs. `GET /jobs` (the Board), `GET /jobs/:key`, `GET /cases/:id/jobs` and every change
 * a `POST /jobs/:key/<verb>` answering with the job as it is now. Each answer parses with its contract.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { CaseJobs, JobDetail, JobsView, JobView } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { AccessModule } from "../src/http/access.js";
import { BoardController } from "../src/http/board.controller.js";
import { JobsController } from "../src/http/jobs.controller.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { CAST } from "../src/seed/cast.js";
import { seedDemoWithCases } from "./demo-cases.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { ConversationSchema } from "../src/entities/index.js";
import { createTestOrm, services } from "./db.js";

const JONAS = { "x-staff-id": CAST.jonas.staffId, "x-staff-name": CAST.jonas.name };
const LENA = { "x-staff-id": CAST.lena.staffId, "x-staff-name": CAST.lena.name };

let orm: MikroORM;
let app: INestApplication;
let base: string;

const call = async (method: string, path: string, who: Record<string, string>, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...who }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
};

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemoWithCases({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule],
    controllers: [JobsController, BoardController],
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

describe("jobs", () => {
  it("GET /jobs, /jobs/:key and /cases/:id/jobs answer their contracts; a job's facts are the card's", async () => {
    const board = await call("GET", "/jobs?scope=all", JONAS);
    expect(board.status).toBe(200);
    const view = JobsView.parse(board.body);
    expect(view.jobs.length).toBeGreaterThan(0);
    const card = view.jobs.find((j) => j.case)!;
    expect(card.facts).toBeDefined();
    const detail = await call("GET", `/jobs/${card.key}`, JONAS);
    const d = JobDetail.parse(detail.body);
    expect(d.id).toBe(card.id);
    expect(d.facts).toEqual(card.facts);
    expect(d.timeline[0]?.type).toBe("ticket.created");
    const ofCase = CaseJobs.parse((await call("GET", `/cases/${card.case!.id}/jobs`, JONAS)).body);
    expect(ofCase.items.map((j) => j.id)).toContain(card.id);
    // One city on the map at a time: the cards of that city, the buildings all the viewer's.
    const vienna = JobsView.parse((await call("GET", "/jobs?scope=all&city=Wien", JONAS)).body);
    expect(vienna.jobs.length).toBeGreaterThan(0);
    expect(vienna.jobs.every((j) => j.place.city === "Wien")).toBe(true);
    expect(vienna.buildings.length).toBe(view.buildings.length);
  });

  it("every change is a POST /jobs/:key/<verb> that answers with the job as it is now", async () => {
    const todo = JobsView.parse((await call("GET", "/jobs?scope=all", JONAS)).body).jobs.find((j) => j.status === "todo" && !j.assignee)!;
    const took = await call("POST", `/jobs/${todo.key}/take`, LENA);
    expect(took.status).toBe(200);
    expect(JobView.parse(took.body)).toMatchObject({ id: todo.id, assigneeId: CAST.lena.staffId, person: { id: CAST.lena.staffId, name: CAST.lena.name }, facts: { untaken: false } });
    const moved = await call("POST", `/jobs/${todo.key}/move`, LENA, { to: "acknowledged" });
    expect([moved.status, moved.body.status]).toEqual([200, "acknowledged"]);
    const eta = new Date(Date.now() + 3_600_000).toISOString();
    expect((await call("POST", `/jobs/${todo.key}/set-eta`, LENA, { eta })).body.eta).toBe(eta);
    const held = await call("POST", `/jobs/${todo.key}/move`, LENA, { to: "blocked", reason: "The part comes on Friday" });
    expect(JobView.parse(held.body).facts.onHold).toMatchObject({ reason: "The part comes on Friday" });
    expect((await call("POST", `/jobs/${todo.key}/comment`, LENA, { text: "Ordered it." })).status).toBe(200);
    expect((await call("POST", `/jobs/${todo.key}/assign`, LENA, { assigneeId: null })).body).toMatchObject({ assignee: null, person: null });
    // Taking is for a colleague: without x-staff-id the route is not there for the caller.
    expect((await call("POST", `/jobs/${todo.key}/take`, {})).status).toBe(401);
  });

  it("on hold with a cost is one command: above the owner's limit the owner is asked at once", async () => {
    const job = JobsView.parse((await call("GET", "/jobs?scope=all", JONAS)).body).jobs.find((j) => j.status === "todo" && j.case)!;
    expect((await call("POST", `/jobs/${job.key}/move`, LENA, { to: "acknowledged", costEur: 50 })).status).toBe(422);
    const held = await call("POST", `/jobs/${job.key}/move`, LENA, { to: "blocked", reason: "The part comes on Friday", costEur: 9000 });
    expect(held.status).toBe(200);
    const v = JobView.parse(held.body);
    expect(v).toMatchObject({ status: "blocked", costEstimateEur: 9000, ownerApproval: { status: "pending", amountEur: 9000 } });
    expect(v.facts.waitsForOwner).toMatchObject({ amountEur: 9000 });
  });

  it("a job done today never says the guest is waiting, though its case's guest still waits", async () => {
    const view = JobsView.parse((await call("GET", "/jobs?scope=all", JONAS)).body);
    // A guest's case (a team case has no guest to wait).
    const withGuest = new Set((await orm.em.fork().find(ConversationSchema, { reservation: { $ne: null } }, { fields: ["id"] })).map((c) => c.id));
    const job = view.jobs.find((j) => j.case && j.status !== "blocked" && withGuest.has(j.case.conversationId))!;
    // A colleague answers the guest (the AI steps back), then the guest writes again: they wait at once.
    const s = services(orm);
    await s.conversations.setMode(job.case!.conversationId, { mode: "human", assigneeId: CAST.lena.staffId }, CAST.lena);
    await s.conversations.post(job.case!.conversationId, { role: "guest", text: "Any news?", audience: "everyone" }, { type: "guest" });
    const open = JobsView.parse((await call("GET", "/jobs?scope=all", JONAS)).body).jobs.find((j) => j.id === job.id)!;
    expect(open.facts.guestWaitingSince).not.toBeNull();
    expect((await call("POST", `/jobs/${job.key}/move`, JONAS, { to: "done" })).status).toBe(200);
    const done = JobsView.parse((await call("GET", "/jobs?scope=all", JONAS)).body).doneToday.find((j) => j.id === job.id)!;
    expect(done).toMatchObject({ status: "done", guestWaitingSince: null, facts: { guestWaitingSince: null } });
  });

  it("`/tickets*`, `/board/jobs` and `/board/tickets/:id` answer 404", async () => {
    const t = JobsView.parse((await call("GET", "/jobs?scope=all", JONAS)).body).jobs[0]!;
    for (const [method, path] of [
      ["GET", `/tickets/${t.id}`],
      ["GET", `/tickets?caseId=x`],
      ["PATCH", `/tickets/${t.id}/status`],
      ["PATCH", `/tickets/${t.id}/priority`],
      ["GET", `/board/jobs`],
      ["GET", `/board/tickets/${t.key}`],
    ] as const)
      expect([method, path, (await call(method, path, JONAS, method === "PATCH" ? { to: "done" } : undefined)).status]).toEqual([method, path, 404]);
  });
});

