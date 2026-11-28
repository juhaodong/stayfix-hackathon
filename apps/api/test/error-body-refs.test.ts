/**
 * The one error body, idempotency on every change, every event type with an
 * access rule, and the refs each event carries on /stream/ops.
 */
import "reflect-metadata";
import type { MikroORM } from "@mikro-orm/postgresql";
import { BadRequestException, ConflictException, Controller, Get, type INestApplication, Module, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from "@nestjs/common/constants.js";
import { RequestMethod } from "@nestjs/common/enums/request-method.enum.js";
import { RouteParamtypes } from "@nestjs/common/enums/route-paramtypes.enum.js";
import { Test } from "@nestjs/testing";
import { DomainEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule, HTTP_GLOBALS } from "../src/app.module.js";
import { errorBodyOf, IDEMPOTENCY_MISMATCH, INTERNAL_MESSAGE } from "../src/http/error.filter.js";
import { EVENT_SUBJECT, eventRef } from "../src/http/access.js";
import { IdempotencyInterceptor } from "../src/http/idempotency.js";
import { StreamRefsService } from "../src/stream/stream-refs.js";
import { createTestOrm, resetDb, services } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
  await resetDb(orm);
});
afterAll(async () => {
  await orm?.close();
});

describe("the one error body", () => {
  it("maps every refusal to { error: { code, message, issues? } }", () => {
    expect(errorBodyOf(new BadRequestException({ message: "Invalid input", issues: [{ path: ["to"], message: "Required" }] }))).toEqual({
      status: 400,
      body: { error: { code: "invalid_input", message: "Invalid input", issues: [{ path: ["to"], message: "Required" }] } },
    });
    expect(errorBodyOf(new NotFoundException("No case case_x"))).toEqual({ status: 404, body: { error: { code: "not_found", message: "No case case_x" } } });
    // A 409's rewritten paper stays beside the message.
    expect(errorBodyOf(new ConflictException({ message: "The case changed", proposal: { id: "doc_1" } }))).toEqual({ status: 409, body: { error: { code: "conflict", message: "The case changed", proposal: { id: "doc_1" } } } });
    // A playbook's problems are its issues.
    expect(errorBodyOf(new UnprocessableEntityException({ message: "This playbook can't be published", problems: ["contains a name"] }))).toEqual({
      status: 422,
      body: { error: { code: "refused", message: "This playbook can't be published", issues: ["contains a name"] } },
    });
    expect(errorBodyOf(new UnprocessableEntityException({ message: IDEMPOTENCY_MISMATCH, code: "idempotency_mismatch" })).body.error.code).toBe("idempotency_mismatch");
  });

  it("a 500 says it was ours, never what broke; a route that is not there is a 404 in the same body", async () => {
    class Broken {
      boom() {
        throw new Error("password=hunter2 at db.ts:12");
      }
    }
    Get("boom")(Broken.prototype, "boom", Object.getOwnPropertyDescriptor(Broken.prototype, "boom")!);
    Controller("x")(Broken);
    class TinyApp {}
    Module({ controllers: [Broken], providers: [...HTTP_GLOBALS] })(TinyApp);
    const app: INestApplication = (await Test.createTestingModule({ imports: [TinyApp] }).compile()).createNestApplication({ logger: false });
    await app.listen(0);
    const base = await app.getUrl();
    try {
      const boom = await fetch(`${base}/x/boom`);
      expect([boom.status, await boom.json()]).toEqual([500, { error: { code: "internal", message: INTERNAL_MESSAGE } }]);
      const none = await fetch(`${base}/nowhere`);
      expect([none.status, await none.json()]).toEqual([404, { error: { code: "not_found", message: "Cannot GET /nowhere" } }]);
    } finally {
      await app.close();
    }
  });
});

/** Every route of the app (walked from AppModule): its controller, method name, HTTP method and path. */
function routes() {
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
  const out: { name: string; method: RequestMethod; path: string; writesItself: boolean }[] = [];
  for (const c of controllers) {
    for (const name of Object.getOwnPropertyNames(c.prototype)) {
      const fn = (c.prototype as Record<string, unknown>)[name];
      if (name === "constructor" || typeof fn !== "function" || Reflect.getMetadata(PATH_METADATA, fn) === undefined) continue;
      const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, c, name) ?? {}) as Record<string, unknown>;
      out.push({
        name: `${c.name}.${name}`,
        method: Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod,
        path: `${Reflect.getMetadata(PATH_METADATA, c)}/${Reflect.getMetadata(PATH_METADATA, fn)}`,
        writesItself: Object.keys(args).some((k) => Number(k.split(":")[0]) === RouteParamtypes.RESPONSE),
      });
    }
  }
  return out;
}

describe("idempotency on every change", () => {
  it("the interceptor is global, and no change answers by itself except the streams that must", () => {
    expect(HTTP_GLOBALS).toContainEqual({ provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor });
    const writes = routes().filter((r) => [RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH, RequestMethod.DELETE].includes(r.method));
    expect(writes.length).toBeGreaterThan(40);
    // These stream their answer (the guest's chat, Fixie's chat): nothing to keep; the guest's outbox checks the thread instead.
    const STREAMS = ["ChatController.turn", "AssistantController.chat"];
    expect(writes.filter((r) => r.writesItself).map((r) => r.name).sort()).toEqual(STREAMS.sort());
  });
});

describe("every event type has an access rule", () => {
  const ID: Record<string, string> = { ticket: "ticketId", case: "caseId", conversation: "conversationId", document: "documentId", suggestion: "suggestionId", reservation: "reservationId", unit: "unitId" };
  it("the table has every event type, and each rule names an id the event carries", () => {
    const types = DomainEvent.options.map((o) => o.shape.type.value);
    expect(Object.keys(EVENT_SUBJECT).sort()).toEqual([...types].sort());
    for (const o of DomainEvent.options) {
      const type = o.shape.type.value;
      const subject = EVENT_SUBJECT[type];
      const fields = Object.keys(o.shape);
      if (subject === "platform") expect([type, fields.filter((f) => Object.values(ID).includes(f))]).toEqual([type, []]);
      else {
        expect([type, fields]).toEqual([type, expect.arrayContaining([ID[subject]])]);
        // With every id filled, /stream/ops scopes the event by that subject.
        const filled = Object.fromEntries(fields.filter((f) => Object.values(ID).includes(f)).map((f) => [f, `${f}_1`]));
        expect([type, eventRef({ type, ...filled } as never)?.kind]).toEqual([type, subject]);
      }
    }
  });
});

describe("refs on /stream/ops", () => {
  it("a job's event says its case, its key, the apartment and who acted", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, { type: "agent", agentId: "concierge" });
    const lena = { type: "staff" as const, staffId: "lena", name: "Lena Meyer" };
    const t = await s.tickets.create({ caseId: c.id, title: "Fix the boiler", description: "", priority: "p2", slaMinutes: null, playbookStep: null, team: "property_management", scope: { kind: "unit", unitId: "u1" }, guestFacing: true }, lena);
    const refs = new StreamRefsService(orm.em);
    const event = { type: "ticket.assigned", ticketId: t.id, caseId: c.id, assignee: "Tom", actor: lena, at: new Date().toISOString(), id: "evt_1" } as unknown as DomainEvent;
    expect(await refs.refsOf(event)).toEqual({ caseId: c.id, jobKey: t.key, unitCode: "U1", staffId: "lena" });
    // A message in the room is about its newest case; the guest acting names nobody.
    const said = { type: "message.received", conversationId: conv.id, messageId: "m1", role: "guest", actor: { type: "guest" }, at: new Date().toISOString(), id: "evt_2" } as unknown as DomainEvent;
    expect(await refs.refsOf(said)).toEqual({ caseId: c.id, unitCode: "U1" });
    // Something the platform did, about nothing of a manager: no refs.
    expect(await refs.refsOf({ type: "playbook.published", playbookId: "p", proposalId: null, actor: { type: "system" }, at: "", id: "e" } as unknown as DomainEvent)).toEqual({});
  });
});
