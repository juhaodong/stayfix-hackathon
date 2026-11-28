import { describe, expect, it } from "vitest";

import { outbox } from "./outbox";

const msg = (id: string, text: string, createdAt: string) => ({ id, role: "guest", text, createdAt, attachments: [] }) as never;

/** a message tried before the thread was read is never taken for an older one. */
describe("the outbox before the first read", () => {
  it("an older message with the same words is not its copy; after the read, only newer ones count", () => {
    const conv = "c-before";
    outbox.adopt(conv, "Thanks", [], "pending", "yes" as never);
    const stored = [msg("m1", "Thanks", "2026-11-26T10:00:00.000Z")];
    outbox.reconcile(conv, stored);
    expect(outbox.items(conv)).toHaveLength(1);
    outbox.settleAfter(conv, "2026-11-26T10:00:00.000Z");
    outbox.reconcile(conv, stored);
    expect(outbox.items(conv)).toHaveLength(1);
    expect(outbox.items(conv)[0]!.chip).toBe("yes");
    outbox.reconcile(conv, [...stored, msg("m2", "Thanks", "2026-11-27T09:00:00.000Z")]);
    expect(outbox.items(conv)).toHaveLength(0);
  });
});

/** a quick reply sent from the outbox carries its chip; the api decides what it counts for. */
describe("a quick reply sent from the outbox", () => {
  it("goes with metadata.chip, queued or tapped again after it was not sent", async () => {
    const { vi } = await import("vitest");
    const bodies: { messages: { metadata?: { chip?: string } }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/guest-snapshot")) return new Response(JSON.stringify({ messages: [] }), { status: 200 });
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(new ReadableStream({ start: (c) => c.close() }), { status: 200 });
      }),
    );
    outbox.enqueue("c-chip", "No, still not working", [], "confirm_no" as never);
    outbox.adopt("c-chip2", "Yes", [], null, "confirm_yes" as never);
    outbox.retry("c-chip2", outbox.items("c-chip2")[0]!.id);
    await vi.waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies.map((b) => b.messages[0]!.metadata?.chip).sort()).toEqual(["confirm_no", "confirm_yes"]);
    vi.unstubAllGlobals();
  });
});
