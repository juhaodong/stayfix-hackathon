import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { CallHub } from "../src/calls/call-hub.js";
import { attachCallSocket } from "../src/calls/call-socket.js";
import type { CallGate } from "../src/calls/ports.js";
import { MemoryTranscript, ScriptedConcierge } from "../src/calls/stub-ports.js";
import { FakeSpeech } from "./fake-speech.js";

const gate: CallGate = { guest: async () => null, staff: async () => null };

let server: Server;
let socket: { close(): void };
let port: number;

beforeEach(async () => {
  const hub = new CallHub({ speech: new FakeSpeech(), transcript: new MemoryTranscript(), concierge: new ScriptedConcierge(0) });
  server = createServer((_req, res) => res.writeHead(404).end());
  socket = attachCallSocket(server, { hub, gate, originAllowed: () => true });
  await new Promise<void>((r) => server.listen(0, r));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  socket.close();
  await new Promise((r) => server.close(r));
});

describe("call socket on another path", () => {
  it("answers an upgrade to any other path with 404", async () => {
    const ws = new WebSocket(`ws://localhost:${port}/not-a-call`);
    const status = await new Promise<number>((r, j) => {
      ws.on("unexpected-response", (_req, res) => r(res.statusCode ?? 0));
      ws.on("error", j);
    });
    expect(status).toBe(404);
  });
});
