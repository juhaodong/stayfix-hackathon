import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { CALL_SOCKET_PATH, CallClientMessage, type CallServerMessage } from "@stayfix/contracts";
import { WebSocketServer, type WebSocket } from "ws";
import type { CallHub, Peer } from "./call-hub.js";
import type { CallGate, Caller } from "./ports.js";

export type CallSocketOptions = { hub: CallHub; gate: CallGate; originAllowed: (origin: string) => boolean };

function refuse(socket: Duplex, status: 401 | 403 | 404) {
  const text = { 401: "Unauthorized", 403: "Forbidden", 404: "Not Found" }[status];
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

async function callerOf(gate: CallGate, url: URL): Promise<{ conversationId: string; caller: Caller } | null> {
  const conversationId = url.searchParams.get("conversation") ?? "";
  if (!conversationId) return null;
  const role = url.searchParams.get("role");
  const caller =
    role === "guest" ? await gate.guest(conversationId, url.searchParams.get("gt") ?? "") : role === "staff" ? await gate.staff(conversationId, url.searchParams.get("staff") ?? "") : null;
  return caller ? { conversationId, caller } : null;
}

function peerOf(ws: WebSocket): Peer {
  return {
    send: (message: CallServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    },
    audio: (pcm: Buffer) => {
      if (ws.readyState === ws.OPEN) ws.send(pcm, { binary: true });
    },
  };
}

/**
 * Call sockets on the api's own HTTP server, outside Nest's router (an upgrade never reaches
 * `AccessGuard`): the gate decides who may connect, the page's origin must be one the api allows.
 */
export function attachCallSocket(server: Server, { hub, gate, originAllowed }: CallSocketOptions) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== CALL_SOCKET_PATH) return refuse(socket, 404);
    const origin = req.headers.origin;
    if (origin && !originAllowed(origin)) return refuse(socket, 403);
    void callerOf(gate, url)
      .then((found) => {
        if (!found) return refuse(socket, 401);
        wss.handleUpgrade(req, socket, head, (ws) => {
          const peer = peerOf(ws);
          const handle =
            found.caller.speaker === "guest" ? hub.connectGuest(found.conversationId, found.caller, peer) : hub.watch(found.conversationId, found.caller, peer);
          ws.on("message", (data, isBinary) => {
            if (isBinary) return handle.audio(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
            let parsed: unknown;
            try {
              parsed = JSON.parse(data.toString());
            } catch {
              return;
            }
            const message = CallClientMessage.safeParse(parsed);
            if (message.success) handle.message(message.data);
          });
          ws.on("close", () => handle.close());
          ws.on("error", () => ws.terminate());
        });
      })
      .catch(() => refuse(socket, 401));
  };

  server.on("upgrade", onUpgrade);
  return {
    close() {
      server.off("upgrade", onUpgrade);
      for (const client of wss.clients) client.terminate();
      wss.close();
    },
  };
}
