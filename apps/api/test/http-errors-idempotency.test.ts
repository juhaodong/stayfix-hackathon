import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, UnprocessableEntityException, type INestApplication } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR } from "@nestjs/core";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { defer, filter, lastValueFrom, of } from "rxjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DomainModule } from "../src/domain/domain.module.js";
import { AccessModule } from "../src/http/access.js";
import { CasesController } from "../src/http/cases.controller.js";
import { CaseViewController } from "../src/http/case-view.controller.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { ApiErrorFilter } from "../src/http/error.filter.js";
import { IdempotencyInterceptor, KEEP_MS } from "../src/http/idempotency.js";
import { ConversationsService } from "../src/domain/conversations.service.js";
import { DecisionsModule } from "../src/decisions/decisions.module.js";
import { DocumentsModule } from "../src/documents/documents.module.js";
import { DecisionSchema, EventSchema, MessageSchema, TeamSchema } from "../src/entities/index.js";
import { OwnersController } from "../src/http/owners.controller.js";
import { JobsController } from "../src/http/jobs.controller.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";

/**
 * the fronts retry a 5xx (and say they cannot reach the server) and keep a 404 as its own calm
 * state. A lookup by an id that finds nothing is a 404, never a 500.
 */
let orm: MikroORM;
let app: INestApplication;
let base: string;
const LENA = { "x-staff-id": "lena", "x-staff-name": "Lena Meyer" };

beforeAll(async () => {
  orm = await createTestOrm();
  await resetDb(orm);
  // A partner manager's person (Katrin, of m_partner) to check that "missing" and "not yours" read alike.
  const em = orm.em.fork();
  await createTeam(em, { manager: "m_partner", id: "t_p", kind: "property_management", name: "Partner Maintenance", city: "Berlin", people: [{ id: "katrin", name: "Katrin Huber" }] });
  await em.flush();
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, DocumentsModule, DecisionsModule],
    controllers: [ConversationsController, JobsController, CasesController, CaseViewController, OwnersController],
    providers: [{ provide: APP_FILTER, useClass: ApiErrorFilter }, { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor }],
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

it("an id that names nothing is a 404 with Nest's body, not a 500", async () => {
  for (const [method, path, headers, body] of [
    ["GET", "/conversations/conv_nope", LENA, undefined],
    ["GET", "/jobs/tkt_nope", LENA, undefined],
    ["GET", "/cases/case_nope/move-options", LENA, undefined],
    ["POST", "/decisions/dec_nope/decide", { "x-owner-id": "o1", "x-owner-name": "Helga Test" }, { outcome: "approve" }],
  ] as const) {
    const res = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    expect(res.status, `${method} ${path}`).toBe(404);
    const json = (await res.json()) as { error: { code: string; message: string } };
    expect(json.error.code).toBe("not_found");
    expect(json.error.message).toMatch(/^No [a-z ]+ \S+_nope$/);
  }
});

const JONAS = { "x-staff-id": "jonas", "x-staff-name": "Jonas Becker" };
const LENA_ACTOR = { type: "staff" as const, staffId: "lena", name: "Lena Meyer" };
const KATRIN = { "x-staff-id": "katrin", "x-staff-name": "Katrin Huber" };
const note = (conversationId: string, who: Record<string, string>, key: string, text = "Checked the boiler") =>
  fetch(`${base}/conversations/${conversationId}/messages`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key, ...who }, body: JSON.stringify({ text, audience: "team" }) });
const notesIn = async (conversationId: string) => orm.em.fork().count(MessageSchema, { conversation: conversationId, audience: "team" });

it("a change sent again with the same key is answered, not done twice; another person's same key is their own", async () => {
  const conv = await app.get(ConversationsService).findOrStart({ reservationId: "r1", channel: "app_chat" });
  const first = await note(conv.id, LENA, "k-1");
  const again = await note(conv.id, LENA, "k-1");
  expect([first.status, again.status]).toEqual([201, 201]);
  expect((await again.json()).id).toBe((await first.json()).id);
  expect(await notesIn(conv.id)).toBe(1);
  // At the same moment: the second waits for the first, still one.
  const [a, b] = await Promise.all([note(conv.id, LENA, "k-2"), note(conv.id, LENA, "k-2")]);
  expect((await a.json()).id).toBe((await b.json()).id);
  expect(await notesIn(conv.id)).toBe(2);
  // Jonas with the same key: his own change.
  expect((await note(conv.id, JONAS, "k-1")).status).toBe(201);
  expect(await notesIn(conv.id)).toBe(3);
});

it("two equal messages are two acts: two keys, two messages", async () => {
  const conv = await app.get(ConversationsService).findOrStart({ reservationId: "r1", channel: "app_chat" });
  const before = await notesIn(conv.id);
  await note(conv.id, LENA, "act-a", "On my way");
  await note(conv.id, LENA, "act-b", "On my way");
  expect(await notesIn(conv.id)).toBe(before + 2);
});

it("the same key with another body is not the same act: refused, nothing done", async () => {
  const conv = await app.get(ConversationsService).findOrStart({ reservationId: "r1", channel: "app_chat" });
  const before = await notesIn(conv.id);
  expect((await note(conv.id, LENA, "k-body", "First words")).status).toBe(201);
  const other = await note(conv.id, LENA, "k-body", "Other words");
  expect(other.status).toBe(422);
  expect(await notesIn(conv.id)).toBe(before + 1);
});

it("a refusal is not kept: after the state changed, the same act's repeat runs", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, { type: "agent", agentId: "concierge" });
  const unit = { kind: "unit" as const, unitId: "u1" };
  const x = await s.tickets.create({ caseId: c.id, title: "Fix the boiler", description: "", priority: "p2", slaMinutes: null, playbookStep: null, team: "property_management", scope: unit, guestFacing: true }, LENA_ACTOR);
  const y = await s.tickets.create({ caseId: c.id, title: "Bring a heater", description: "", priority: "p3", slaMinutes: null, playbookStep: null, team: "property_management", scope: unit, guestFacing: false }, LENA_ACTOR);
  const make = () =>
    fetch(`${base}/jobs/${y.id}/set-guest-facing`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": "k-wait", ...LENA }, body: JSON.stringify({ guestFacing: true }) });
  const refused = await make();
  expect(refused.status).toBe(400);
  expect((await refused.json()).error).toMatchObject({ code: "invalid_input", message: expect.stringMatching(/already waits for “Fix the boiler”/) });
  // The colleague takes the first job off what the guest waits for, and clicks the same thing again.
  await s.tickets.setGuestFacing(x.id, { guestFacing: false }, LENA_ACTOR);
  const ran = await make();
  expect(ran.status).toBe(200);
  expect((await ran.json()).guestFacing).toBe(true);
});

it("an owner's decision sent again with its key is decided once", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, { type: "agent", agentId: "concierge" });
  const t = await s.tickets.create({ caseId: c.id, title: "Replace the boiler", description: "", priority: "p2", slaMinutes: null, playbookStep: null, team: "property_management", scope: { kind: "unit", unitId: "u1" }, guestFacing: false }, LENA_ACTOR);
  await s.owners.estimate(t.id, { amountEur: 900 }, LENA_ACTOR);
  const owner = { "content-type": "application/json", "idempotency-key": "k-own", "x-owner-id": "o1", "x-owner-name": "Helga Test" };
  // The owner decides the decision: its id is on the repair's approval.
  const id = (await orm.em.fork().findOneOrFail(DecisionSchema, { ticketId: t.id, status: "open" })).id;
  const decide = () => fetch(`${base}/decisions/${id}/decide`, { method: "POST", headers: owner, body: JSON.stringify({ outcome: "approve" }) });
  const [one, two] = [await decide(), await decide()];
  expect([one.status, two.status]).toEqual([200, 200]);
  // The repeat is the first answer, not a second decision.
  expect((await two.json()).decision.decidedAt).toBe((await one.json()).decision.decidedAt);
  // Another act (another key) is the api's own refusal (409): the decision stands once.
  const noKey = await fetch(`${base}/decisions/${id}/decide`, { method: "POST", headers: { ...owner, "idempotency-key": "k-own-2" }, body: JSON.stringify({ outcome: "approve" }) });
  expect(noKey.status).toBe(409);
});

it("a write whose lookup finds nothing answers 404 and leaves nothing behind", async () => {
  const before = await orm.em.fork().count(EventSchema, {});
  for (const [path, body] of [
    ["/jobs/tkt_nope/estimate", { amountEur: 900 }],
    ["/decisions/dec_nope/decide", { outcome: "approve" }],
    ["/cases/case_nope/move-guest", { unitId: "u2" }],
  ] as const) {
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...LENA, "x-owner-id": "o1", "x-owner-name": "Helga Test" }, body: JSON.stringify(body) });
    expect(res.status, path).toBe(404);
  }
  expect(await orm.em.fork().count(EventSchema, {})).toBe(before);
});

it("a partner's person gets the same 404 for a missing conversation and for one that is not theirs", async () => {
  const theirs = await app.get(ConversationsService).findOrStart({ reservationId: "r1", channel: "app_chat" });
  const notTheirs = await fetch(`${base}/conversations/${theirs.id}`, { headers: KATRIN });
  const missing = await fetch(`${base}/conversations/conv_nope`, { headers: KATRIN });
  expect([notTheirs.status, missing.status]).toEqual([404, 404]);
  type Body = { error: { code: string; message: string } };
  const [a, b] = [((await notTheirs.json()) as Body).error, ((await missing.json()) as Body).error];
  expect(a.message.replace(theirs.id, "ID")).toBe(b.message.replace("conv_nope", "ID"));
  expect(a.code).toBe(b.code);
});

describe("the interceptor on its own", () => {
  const ctx = (body: unknown) =>
    ({
      getType: () => "http",
      getClass: () => class {},
      getHandler: () => function h() {},
      switchToHttp: () => ({ getRequest: () => ({ method: "POST", path: "/x", body, header: (n: string) => ({ "idempotency-key": "k", "x-staff-id": "lena" })[n] }) }),
    }) as never;

  it("after a failed first try one waiter runs, the others wait for it", async () => {
    const i = new IdempotencyInterceptor();
    let runs = 0;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const next = {
      handle: () =>
        defer(async () => {
          runs++;
          if (runs === 1) {
            await gate;
            throw new Error("ours");
          }
          return { n: runs };
        }),
    };
    const first = lastValueFrom(i.intercept(ctx({ a: 1 }), next)).catch((e: Error) => e.message);
    const waiters = [lastValueFrom(i.intercept(ctx({ a: 1 }), next)), lastValueFrom(i.intercept(ctx({ a: 1 }), next))];
    open();
    expect(await first).toBe("ours");
    expect(await Promise.all(waiters)).toEqual([{ n: 2 }, { n: 2 }]);
    expect(runs).toBe(2);
    i.onModuleDestroy();
  });

  it("the same key with another body is 422; old answers are swept", async () => {
    const i = new IdempotencyInterceptor();
    const next = { handle: () => of({ ok: true }) };
    await lastValueFrom(i.intercept(ctx({ a: 1 }), next));
    await expect(lastValueFrom(i.intercept(ctx({ a: 2 }), next))).rejects.toBeInstanceOf(UnprocessableEntityException);
    i.sweep(Date.now() + KEEP_MS + 1);
    // Swept: the key is free again.
    expect(await lastValueFrom(i.intercept(ctx({ a: 2 }), next))).toEqual({ ok: true });
    i.onModuleDestroy();
  });

  it("a first try that ends with no value (cancelled) lets the waiters run again", async () => {
    const i = new IdempotencyInterceptor();
    let runs = 0;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const next = {
      handle: () => {
        runs++;
        return runs === 1 ? defer(async () => gate).pipe(filter(() => false)) : of({ n: runs });
      },
    };
    const first = lastValueFrom(i.intercept(ctx({ a: 1 }), next)).catch((e: Error) => e.name);
    const waiter = lastValueFrom(i.intercept(ctx({ a: 1 }), next));
    open();
    expect(await first).toBe("EmptyError");
    expect(await waiter).toEqual({ n: 2 });
    i.onModuleDestroy();
  });

  it("an entry swept while its first try is still running wakes its waiters", async () => {
    const i = new IdempotencyInterceptor();
    let runs = 0;
    const never = new Promise<never>(() => {});
    const next = { handle: () => (++runs === 1 ? defer(() => never) : of({ n: runs })) };
    void lastValueFrom(i.intercept(ctx({ a: 1 }), next)).catch(() => undefined);
    const waiter = lastValueFrom(i.intercept(ctx({ a: 1 }), next));
    await new Promise((r) => setTimeout(r, 20));
    i.sweep(Date.now() + KEEP_MS + 1);
    expect(await waiter).toEqual({ n: 2 });
    i.onModuleDestroy();
  });
});
