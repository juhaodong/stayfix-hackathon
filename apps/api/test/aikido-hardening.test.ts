import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { MikroORM } from "@mikro-orm/postgresql";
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
import { createTestOrm, resetDb } from "./db.js";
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
