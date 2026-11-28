/**
 * No headers, no team data. A request without a known `x-staff-id` sees nothing. Every route is the team's
 * unless it says it is the guest app's (`Access.guest`), the owner portal's (`Access.owner`) or public
 * (`Access.public`). The walk runs the real guard over every route of AppModule; the named cases go
 * over http.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, UnauthorizedException, type ExecutionContext, type INestApplication } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { ORGANISATION_ID } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule, HTTP_GLOBALS } from "../src/app.module.js";
import { currentSecret } from "../src/domain/access-codes.js";
import { signGuestToken } from "../src/domain/guest-token.js";
import { DocumentsModule } from "../src/documents/documents.module.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { AttachmentSchema, CaseSchema, MessageSchema, UnitSchema } from "../src/entities/index.js";
import { ACCESS, AccessGuard, AccessModule, AccessService, type Rule } from "../src/http/access.js";
import { ApartmentsController } from "../src/http/apartments.controller.js";
import { AttachmentsController } from "../src/http/attachments.controller.js";
import { CaseViewController } from "../src/http/case-view.controller.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { JobsController } from "../src/http/jobs.controller.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemoWithCases } from "./demo-cases.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { StreamModule } from "../src/stream/stream.module.js";
import { createTestOrm, services } from "./db.js";

const LENA_ID = "80204b2637f39f058f9823c3";
const JONAS_ID = "8f743b3dd2a2a18bd68c8663";
const LENA = { "x-staff-id": LENA_ID, "x-staff-name": "Lena Hartmann" };
const NOBODY = {};
const OWNER = { "x-owner-id": "7744564f62565b04b93a2314", "x-owner-name": "Lindenhof Grundbesitz GmbH" };

// ---------------------------------------------------------------------------------------------
// The walk: every route of the app, through the real guard, without headers and as an owner.

type Route = { name: string; rules: Rule[]; handler: () => unknown };
function routesOf(): Route[] {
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
  const out: Route[] = [];
  for (const c of controllers)
    for (const name of Object.getOwnPropertyNames(c.prototype)) {
      const fn = (c.prototype as Record<string, unknown>)[name];
      if (name === "constructor" || typeof fn !== "function" || Reflect.getMetadata("path", fn) === undefined) continue;
      out.push({ name: `${c.name}.${name}`, rules: Reflect.getMetadata(ACCESS, fn) ?? [], handler: fn as () => unknown });
    }
  return out;
}

/** What the guard does for a request with these headers on this route: "pass" or "401". */
async function guardSays(route: Route, headers: Record<string, string>): Promise<"pass" | "401"> {
  const req = { method: "GET", path: `/${route.name}`, params: {}, query: {}, body: {}, header: (h: string) => headers[h.toLowerCase()] };
  const ctx = { getType: () => "http", getHandler: () => route.handler, getClass: () => Object, switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
  // Not reached for a caller who is not staff: a guard that asked it would fail here.
  const access = { partnerOf: async () => null, isColleague: async (id: string) => id === LENA_ID, isExternal: async () => false } as unknown as AccessService;
  try {
    await new AccessGuard(new Reflector(), access).canActivate(ctx);
    return "pass";
  } catch (e) {
    if (e instanceof UnauthorizedException) return "401";
    throw e;
  }
}

/** The routes the guest app calls (and the owner portal's photos): a new one is a decision, made here. */
const GUEST_ROUTES = [
  "AttachmentsController.get",
  "ChatController.turn",
  "FloorPlansController.guestCard",
  "FloorPlansController.guestCardPhoto",
  "GuestController.handoff",
  "GuestController.session",
  "StreamController.conversation",
  "StreamController.guestSnapshot",
];
/** The owner portal's routes (the signed-in owner's own; each handler checks the owner). */
const OWNER_ROUTES = ["DecisionsController.decide", "DecisionsController.list", "FloorPlansController.owner", "OwnersController.overview", "OwnersController.paper"];
/** Anyone: the health check, the owner portal's and the field app's sign-in lists, the guest app's start page, and what answers only behind `x-demo-reset`. */
const PUBLIC_ROUTES = ["DemoController.reset", "GuestController.newStay", "GuestController.redeem", "GuestController.situations", "HealthController.check", "OwnersController.list", "PeopleController.signIn"];

describe("the walk: every route of the app", () => {
  const routes = routesOf();

  it("finds the whole app", () => {
    expect(routes.length).toBeGreaterThan(120);
  });

  it("without headers, only the guest app's and the public routes pass; every other route answers 401", async () => {
    const passing: string[] = [];
    for (const r of routes) if ((await guardSays(r, NOBODY)) === "pass") passing.push(r.name);
    expect(passing.sort()).toEqual([...GUEST_ROUTES, ...PUBLIC_ROUTES].sort());
  });

  it("as an owner, only the owner portal's and the public routes pass", async () => {
    const passing: string[] = [];
    for (const r of routes) if ((await guardSays(r, OWNER)) === "pass") passing.push(r.name);
    expect(passing.sort()).toEqual([...OWNER_ROUTES, ...PUBLIC_ROUTES].sort());
  });

  it("no route is in two of the lists, and none of them is also a staff `none` route", () => {
    const all = [...GUEST_ROUTES, ...OWNER_ROUTES, ...PUBLIC_ROUTES];
    expect(new Set(all).size).toBe(all.length);
    const open = routes.filter((r) => all.includes(r.name));
    expect(open.filter((r) => r.rules.some((x) => x.how === "none")).map((r) => r.name)).toEqual([]);
  });

  it("an id nobody has is not a colleague: 401 on every route (it is no guest either: it said it was staff)", async () => {
    for (const r of routes) expect(await guardSays(r, { "x-staff-id": "x" }), r.name).toBe("401");
  });

  it("a colleague passes the guard everywhere (their manager's scope and each handler's checks follow)", async () => {
    for (const r of routes) expect(await guardSays(r, { "x-staff-id": LENA_ID }), r.name).toBe("pass");
  });
});

// ---------------------------------------------------------------------------------------------
// The sweep's worst cases, over http, on the demo seed.

let orm: MikroORM;
let app: INestApplication;
let base: string;
let caseId: string;
let conversationId: string;
let unitCode: string;
let unitId: string;

const call = async (method: string, path: string, who: Record<string, string>, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...who }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: r.status, body: json as Record<string, any>, text };
};

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemoWithCases({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  const c = await orm.em.fork().findOneOrFail(CaseSchema, { origin: "guest", status: { $nin: ["resolved", "closed"] }, unit: { manager: ORGANISATION_ID } }, { populate: ["unit"], orderBy: { createdAt: "desc" } });
  caseId = c.id;
  conversationId = c.conversation.id;
  unitCode = c.unit.idReference;
  unitId = c.unit.id;
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, StreamModule, DocumentsModule],
    controllers: [CaseViewController, ConversationsController, ApartmentsController, AttachmentsController, JobsController],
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

describe("the sweep's worst cases, without headers", () => {
  it("cannot set a door code (and the code stays as it was)", async () => {
    const before = await currentSecret(orm.em.fork(), unitId, "door");
    const r = await call("POST", `/apartments/${unitCode}/access/codes`, NOBODY, { which: "door", code: "999999", when: "now", tellGuest: false });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("unauthorized");
    expect(await currentSecret(orm.em.fork(), unitId, "door")).toBe(before);
    expect((await call("PATCH", `/apartments/${unitCode}/access`, NOBODY, { steps: [] })).status).toBe(401);
    expect((await call("POST", `/apartments/${unitCode}/blocks`, NOBODY, { from: "2030-01-01", to: "2030-01-02", reason: "x" })).status).toBe(401);
  });

  it("cannot read team notes through ?internal=1, nor the case, its work or its apartment", async () => {
    const r = await call("GET", `/conversations/${conversationId}/messages?internal=1`, NOBODY);
    expect(r.status).toBe(401);
    expect(r.text).not.toContain('"audience":"team"');
    for (const path of [`/cases/${caseId}`, `/cases/${caseId}/work`, `/cases/${caseId}/messages`, `/cases/${caseId}/stay`, `/cases/${caseId}/apartment`, `/cases?conversationId=${conversationId}`, `/apartments/${unitCode}`, `/apartments/${unitCode}/calendar`, `/jobs`])
      expect((await call("GET", path, NOBODY)).status, path).toBe(401);
  });

  it("cannot close a case, move a guest or post as the team", async () => {
    expect((await call("POST", `/cases/${caseId}/close`, NOBODY, { basedOn: 0 })).status).toBe(401);
    expect((await call("POST", `/cases/${caseId}/move-guest`, NOBODY, { toUnitId: "u_x" })).status).toBe(401);
    expect((await call("POST", `/cases/${caseId}/notes`, NOBODY, { text: "From nobody" })).status).toBe(401);
    const posted = await call("POST", `/conversations/${conversationId}/messages`, NOBODY, { text: "Hi, the team here", audience: "everyone" });
    expect(posted.status).toBe(401);
    expect(await orm.em.fork().count(MessageSchema, { conversation: conversationId, text: { $in: ["Hi, the team here", "From nobody"] } })).toBe(0);
    expect((await orm.em.fork().findOneOrFail(CaseSchema, caseId)).status).not.toBe("closed");
  });

  it("cannot follow the ops stream nor a conversation's team stream", async () => {
    expect((await call("GET", "/stream/ops", NOBODY)).status).toBe(401);
    expect((await call("GET", `/stream/conversations/${conversationId}?audience=staff`, NOBODY)).status).toBe(401);
  });

  it("an id nobody has gets 401 on a team GET and a team POST; ?staff= works on a GET only, and only for a colleague", async () => {
    const X = { "x-staff-id": "x", "x-staff-name": "X" };
    expect((await call("GET", `/cases/${caseId}`, X)).status).toBe(401);
    expect((await call("POST", `/cases/${caseId}/notes`, X, { text: "From x" })).status).toBe(401);
    expect((await call("POST", `/cases/${caseId}/notes?staff=${JONAS_ID}`, NOBODY, { text: "From ?staff=" })).status).toBe(401);
    expect((await call("GET", `/cases/${caseId}?staff=x`, NOBODY)).status).toBe(401);
    expect((await call("GET", `/cases/${caseId}?staff=${JONAS_ID}`, NOBODY)).status).toBe(200);
    expect(await orm.em.fork().count(MessageSchema, { conversation: conversationId, text: { $in: ["From x", "From ?staff="] } })).toBe(0);
  });

  it("an owner gets 401 on the team's routes too", async () => {
    expect((await call("GET", `/cases/${caseId}`, OWNER)).status).toBe(401);
    expect((await call("POST", `/apartments/${unitCode}/access/codes`, OWNER, { which: "door", code: "999999", when: "now", tellGuest: false })).status).toBe(401);
  });
});

describe("the guest app's routes serve only what its guest may see", () => {
  it("the guest snapshot of their own conversation with its signed session, never a team note", async () => {
    await services(orm).conversations.post(conversationId, { role: "staff", text: "TEAM ONLY: check the boiler's warranty", audience: "team" }, { type: "staff", staffId: LENA_ID, name: "Lena Hartmann" });
    expect((await call("GET", `/stream/conversations/${conversationId}/guest-snapshot`, NOBODY)).status).toBe(401);
    const { token } = signGuestToken({ conversationId, reservationId: "rsv-000000000000" }, "session");
    const r = await call("GET", `/stream/conversations/${conversationId}/guest-snapshot`, { "x-guest-token": token });
    expect(r.status).toBe(200);
    expect(r.text).not.toContain("TEAM ONLY");
  });

  it("a photo of a message to everyone, but never a team note's photo", async () => {
    const s = services(orm);
    const guest = await s.conversations.post(conversationId, { role: "guest", text: "Look", audience: "everyone", photos: [{ mediaType: "image/png", data: Buffer.from("guest-png") }] }, { type: "guest" });
    const team = await s.conversations.post(conversationId, { role: "staff", text: "The meter", audience: "team", photos: [{ mediaType: "image/png", data: Buffer.from("team-png") }] }, { type: "staff", staffId: LENA_ID, name: "Lena Hartmann" });
    expect((await call("GET", `/attachments/${guest.attachments[0]!.id}`, NOBODY)).status).toBe(200);
    expect((await call("GET", `/attachments/${team.attachments[0]!.id}`, NOBODY)).status).toBe(404);
    // A colleague still reads the team note's photo (`?staff=` for an <img>).
    expect((await call("GET", `/attachments/${team.attachments[0]!.id}?staff=${LENA_ID}`, NOBODY)).status).toBe(200);
    expect(await orm.em.fork().count(AttachmentSchema, { ownerId: team.id })).toBe(1);
  });

  it("a colleague is unaffected: Lena reads the case and sees the team note", async () => {
    expect((await call("GET", `/cases/${caseId}`, LENA)).status).toBe(200);
    const notes = await call("GET", `/conversations/${conversationId}/messages?internal=1`, LENA);
    expect(notes.status).toBe(200);
    expect(notes.text).toContain("TEAM ONLY");
    expect((await orm.em.fork().findOneOrFail(UnitSchema, unitId)).idReference).toBe(unitCode);
  });
});
