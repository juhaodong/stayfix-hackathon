import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { CALL_SOCKET_PATH, type CallServerMessage } from "@stayfix/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { CallHub } from "../src/calls/call-hub.js";
import { attachCallSocket } from "../src/calls/call-socket.js";
import type { CallGate } from "../src/calls/ports.js";
import { MemoryTranscript, ScriptedConcierge } from "../src/calls/stub-ports.js";
import { FakeSpeech } from "./fake-speech.js";

const gate: CallGate = {
  guest: async (id) => (id ? { speaker: "guest", id: `guest:${id}`, name: "Guest" } : null),
  staff: async (_id, staffId) => (staffId ? { speaker: "staff", id: staffId, name: staffId } : null),
};

let server: Server;
let socket: { close(): void };
let speech: FakeSpeech;
let base: string;

beforeEach(async () => {
  speech = new FakeSpeech();
  const hub = new CallHub({ speech, transcript: new MemoryTranscript(), concierge: new ScriptedConcierge(0) });
  server = createServer((_req, res) => res.writeHead(404).end());
  socket = attachCallSocket(server, { hub, gate, originAllowed: (o) => o === "http://localhost:5173" });
  await new Promise<void>((r) => server.listen(0, r));
  base = `ws://localhost:${(server.address() as AddressInfo).port}${CALL_SOCKET_PATH}`;
});

afterEach(async () => {
  socket.close();
  await new Promise((r) => server.close(r));
});

function open(query: string, origin = "http://localhost:5173") {
  const ws = new WebSocket(`${base}?${query}`, { headers: { origin } });
  const messages: CallServerMessage[] = [];
  ws.on("message", (data, binary) => {
    if (!binary) messages.push(JSON.parse(data.toString()) as CallServerMessage);
  });
  return { ws, messages };
}

const refused = (ws: WebSocket) => new Promise<number>((r) => ws.on("unexpected-response", (_req, res) => r(res.statusCode ?? 0)));
const opened = (ws: WebSocket) => new Promise<void>((r, j) => (ws.on("open", () => r()), ws.on("error", j)));
const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};

describe("call socket", () => {
  it("refuses a page from another origin, and a socket without a conversation or role", async () => {
    expect(await refused(open("conversation=c1&role=guest", "https://evil.example").ws)).toBe(403);
    expect(await refused(open("role=guest").ws)).toBe(401);
    expect(await refused(open("conversation=c1&role=owner").ws)).toBe(401);
  });

  it("carries the guest's audio to speech recognition and tells a colleague's console about the call", async () => {
    const lena = open("conversation=c1&role=staff&staff=lena");
    await opened(lena.ws);
    await until(() => lena.messages.length === 1);
    expect(lena.messages[0]).toEqual({ type: "call", call: null });

    const guest = open("conversation=c1&role=guest");
    await opened(guest.ws);
    await until(() => guest.messages.some((m) => m.type === "call"));
    guest.ws.send(Buffer.from([1, 2, 3, 4]));
    await until(() => speech.stts[0]?.audio.length === 1);
    await until(() => lena.messages.some((m) => m.type === "call" && m.call?.state === "agent"));

    guest.ws.send(JSON.stringify({ type: "hang_up" }));
    await until(() => lena.messages.some((m) => m.type === "call" && m.call?.state === "ended"));
    guest.ws.close();
    lena.ws.close();
  });
});
