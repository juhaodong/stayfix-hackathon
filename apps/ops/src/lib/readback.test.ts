import { afterEach, describe, expect, it, vi } from "vitest";

import { landed } from "@/components/ticket/commands";

/**
 * a read-back compares what the server stored with the server's own time of the
 * click (the answers' Date header), never with this browser's clock; a move and a reminder are read back.
 */
const SKEW = 60_000; // this browser's clock is a minute fast
const serverNow = () => Date.now() - SKEW;
function serve(routes: Record<string, () => unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      const body = routes[path]?.();
      return new Response(JSON.stringify(body ?? { message: "Not found" }), {
        status: body === undefined ? 404 : 200,
        headers: { "content-type": "application/json", date: new Date(serverNow()).toUTCString() },
      });
    }),
  );
}
const job = (id: string, title: string, createdAt: number) => ({ id, title, createdAt: new Date(createdAt).toISOString() });
const add = { kind: "create", body: { title: "Check the radiator valve", team: "property_management", scope: { kind: "unit", unitId: "u1" }, caseId: "c1" } } as const;

afterEach(() => vi.unstubAllGlobals());

describe("reading a command back", () => {
  it("a new job is found by the server's clock though this browser's is a minute fast", async () => {
    const at = Date.now();
    serve({ "/cases/c1/jobs": () => ({ items: [job("t_old", "Other", serverNow() - 3_600_000), job("t_new", add.body.title, serverNow() + 200)] }) });
    expect(await landed(add as never, { at, ticketIds: new Set(["t_old"]) })).toBe(true);
  });

  it("an older job with the same words that the case no longer shows (done, cancelled) is not this click's", async () => {
    const at = Date.now();
    serve({ "/cases/c1/jobs": () => ({ items: [job("t_cancelled", add.body.title, serverNow() - 86_400_000)] }) });
    expect(await landed(add as never, { at, ticketIds: new Set() })).toBe(false);
  });

  it("a move: the guest is in the chosen apartment now", async () => {
    serve({ "/cases/c1": () => ({ guest: { nowIn: "BER-MIT-204" } }) });
    expect(await landed({ kind: "relocate", caseId: "c1", body: { unitId: "u204" }, code: "BER-MIT-204" }, { at: Date.now() })).toBe(true);
    expect(await landed({ kind: "relocate", caseId: "c1", body: { unitId: "u205" }, code: "BER-MIT-205" }, { at: Date.now() })).toBe(false);
  });

  it("a reminder: reminded at or after the click, by the server's clock", async () => {
    const at = Date.now();
    serve({ "/documents/d1": () => ({ remindedAt: new Date(serverNow() + 100).toISOString() }) });
    expect(await landed({ kind: "remind", documentId: "d1", remindedAt: null }, { at })).toBe(true);
    serve({ "/documents/d1": () => ({ remindedAt: new Date(serverNow() - 600_000).toISOString() }) });
    expect(await landed({ kind: "remind", documentId: "d1", remindedAt: null }, { at })).toBe(false);
  });
});
