import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { MikroORM } from "@mikro-orm/postgresql";
import { ORGANISATION_ID } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { CallHub } from "../src/calls/call-hub.js";
import { attachCallSocket } from "../src/calls/call-socket.js";
import type { CallGate } from "../src/calls/ports.js";
import { MemoryTranscript, ScriptedConcierge } from "../src/calls/stub-ports.js";
import { ChatController } from "../src/chat/chat.controller.js";
import type { ChatService } from "../src/chat/chat.service.js";
import { KnowledgeEntrySchema, KnowledgeRevisionSchema } from "../src/entities/index.js";
import { GuestController } from "../src/http/guest.controller.js";
import { KnowledgeService } from "../src/read/knowledge.service.js";
import { IdempotencyInterceptor } from "../src/http/idempotency.js";
import { signGuestToken } from "../src/domain/guest-token.js";
import { lastValueFrom, of } from "rxjs";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";
import { FakeSpeech } from "./fake-speech.js";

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

async function entry(id: string, title: string, tags: string[]) {
  const em = orm.em.fork();
  const e = em.create(KnowledgeEntrySchema, { id, status: "published", aiEligible: true, links: [], placeIds: ["u1"], latestRevision: 1 });
  em.create(KnowledgeRevisionSchema, { id: `${id}-1`, entry: e, revision: 1, title, tags, bodyMarkdown: `${title}: the boiler`, createdAt: new Date() });
  await em.flush();
}

it("the concierge never reads entries about owners or past guests; colleagues still do", async () => {
  await entry("kne-000000000001", "Boiler reset", ["technical"]);
  await entry("kne-000000000002", "Working with the owner", ["owner"]);
  await entry("kne-000000000003", "Mould history", ["history", "technical"]);
  const knowledge = new KnowledgeService(orm.em);
  expect((await knowledge.forStay("r1", "boiler")).map((h) => h.title)).toEqual(["Boiler reset"]);
  expect((await knowledge.search({ question: "boiler" })).map((h) => h.title).sort()).toEqual(["Boiler reset", "Mould history", "Working with the owner"]);
});

it("one conversation gets 30 chat turns a minute", () => {
  const chat = new ChatController({} as ChatService) as unknown as { countTurn(id: string): void };
  for (let i = 0; i < 30; i++) chat.countTurn("cnv-000000000001");
  expect(() => chat.countTurn("cnv-000000000001")).toThrow(/Too many messages/);
  expect(() => chat.countTurn("cnv-000000000002")).not.toThrow();
});

it("one caller opens up to 60 different stays in ten minutes, and keeps opening those again", () => {
  const guest = new GuestController(orm.em, undefined as never, undefined as never, undefined as never) as unknown as { countOpened(by: string, id: string): void };
  for (let i = 0; i < 60; i++) guest.countOpened("1.2.3.4", `rsv-${String(i).padStart(12, "0")}`);
  expect(() => guest.countOpened("1.2.3.4", "rsv-999999999999")).toThrow(/Too many stays/);
  expect(() => guest.countOpened("1.2.3.4", "rsv-000000000007")).not.toThrow();
  expect(() => guest.countOpened("5.6.7.8", "rsv-999999999999")).not.toThrow();
});

describe("call socket limits", () => {
  let server: Server;
  let port: number;
  let close: () => void;
  let allowed = true;
  const gate: CallGate = { guest: async () => null, staff: async (_c, id) => (allowed ? { speaker: "staff", id, name: "Lena" } : null) };

  beforeEach(async () => {
    allowed = true;
    const hub = new CallHub({ speech: new FakeSpeech(), transcript: new MemoryTranscript(), concierge: new ScriptedConcierge(0) });
    server = createServer((_req, res) => res.writeHead(404).end());
    close = attachCallSocket(server, { hub, gate, originAllowed: () => true, limits: { perConversation: 1, recheckMs: 50 } }).close;
    await new Promise<void>((r) => server.listen(0, r));
    port = (server.address() as AddressInfo).port;
    return async () => {
      close();
      await new Promise((r) => server.close(r));
    };
  });

  const connect = () => new WebSocket(`ws://localhost:${port}/calls/socket?conversation=cnv-000000000001&role=staff&staff=s1`);
  const opened = (ws: WebSocket) => new Promise<void>((r, j) => (ws.on("open", () => r()), ws.on("error", j)));
  const refused = (ws: WebSocket) => new Promise<number>((r, j) => (ws.on("unexpected-response", (_q, res) => r(res.statusCode ?? 0)), ws.on("error", j)));

  it("refuses a socket beyond the conversation's limit with 429", async () => {
    const first = connect();
    await opened(first);
    expect(await refused(connect())).toBe(429);
    first.close();
  });

  it("closes a colleague's socket once they may no longer see the conversation", async () => {
    const ws = connect();
    await opened(ws);
    allowed = false;
    const code = await new Promise<number>((r) => ws.on("close", (c) => r(c)));
    expect(code).toBe(1008);
  });
});

it("only Fixie, the room's people, the case's teams and whoever has a job on it can be added", async () => {
  const em = orm.em.fork();
  await createTeam(em, { id: "t_partner", kind: "property_management", name: "Partner Maintenance", city: "Berlin", manager: "m_partner", people: [{ id: "katrin", name: "Katrin Huber" }], leadId: "katrin", onDutyId: null, about: null });
  await createTeam(em, { id: "t_arbio", kind: "guest_communication", name: "Guest Communication", city: "Berlin", manager: ORGANISATION_ID, people: [{ id: "lena", name: "Lena Meyer" }], leadId: "lena", onDutyId: null, about: null });
  await createTeam(em, { id: "t_partner_gc", kind: "guest_communication", name: "Partner Guest Care", city: "Berlin", manager: "m_partner", people: [{ id: "jonas", name: "Jonas Becker" }], leadId: "jonas", onDutyId: null, about: null });
  await em.flush();
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  expect(await s.conversations.joinable(conv.id, "jonas")).toBeNull();
  expect(await s.conversations.joinable(conv.id, "fixie")).toMatchObject({ id: "fixie" });
  expect(await s.conversations.joinable(conv.id, "lena")).toEqual({ id: "lena", name: "Lena Meyer" });
  expect(await s.conversations.joinable(conv.id, "katrin")).toBeNull();
  expect(await s.conversations.joinable(conv.id, "nobody")).toBeNull();
});

it("an idempotency key is one guest's or one address's, never every anonymous caller's", async () => {
  const i = new IdempotencyInterceptor();
  const ctx = (headers: Record<string, string>, ip: string) =>
    ({
      getType: () => "http",
      getClass: () => class {},
      getHandler: () => function h() {},
      switchToHttp: () => ({ getRequest: () => ({ method: "POST", path: "/x", body: {}, ip, header: (n: string) => ({ "idempotency-key": "k", ...headers })[n] }) }),
    }) as never;
  let runs = 0;
  const next = { handle: () => of({ n: ++runs }) };
  const token = (conversationId: string) => signGuestToken({ conversationId, reservationId: "rsv-000000000001" }, "session").token;
  expect(await lastValueFrom(i.intercept(ctx({}, "1.1.1.1"), next))).toEqual({ n: 1 });
  expect(await lastValueFrom(i.intercept(ctx({}, "2.2.2.2"), next))).toEqual({ n: 2 });
  expect(await lastValueFrom(i.intercept(ctx({ "x-guest-token": token("cnv-a") }, "1.1.1.1"), next))).toEqual({ n: 3 });
  expect(await lastValueFrom(i.intercept(ctx({ "x-guest-token": token("cnv-a") }, "3.3.3.3"), next))).toEqual({ n: 3 });
  expect(await lastValueFrom(i.intercept(ctx({ "x-guest-token": token("cnv-b") }, "1.1.1.1"), next))).toEqual({ n: 4 });
  i.onModuleDestroy();
});
