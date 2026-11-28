import { describe, expect, it, vi } from "vitest";

import { outbox } from "./outbox";

describe("an offered reply sent from the outbox", () => {
  it("goes with metadata.reply, queued or tapped again after it was not sent", async () => {
    const bodies: { messages: { metadata?: { reply?: string } }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/guest-snapshot")) return new Response(JSON.stringify({ messages: [] }), { status: 200 });
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(new ReadableStream({ start: (c) => c.close() }), { status: 200 });
      }),
    );
    outbox.enqueue("c-reply", "Can we change the time?", [], undefined, "change");
    outbox.adopt("c-reply2", "Can we change the time?", [], null, undefined, "change");
    outbox.retry("c-reply2", outbox.items("c-reply2")[0]!.id);
    await vi.waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies.map((b) => b.messages[0]!.metadata?.reply)).toEqual(["change", "change"]);
    vi.unstubAllGlobals();
  });
});
