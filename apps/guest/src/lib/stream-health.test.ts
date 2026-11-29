import { describe, expect, it } from "vitest";
import { STALE_AFTER_MS, streamMissed } from "./stream-health";

const now = Date.parse("2026-11-29T10:20:00Z");
const at = (msAgo: number) => new Date(now - msAgo).toISOString();

describe("streamMissed", () => {
  it("a message written a while ago that the page never got: the stream is stale", () => {
    const page = new Map([["a", 1]]);
    expect(streamMissed([{ id: "a", createdAt: at(60_000) }, { id: "refund", createdAt: at(STALE_AFTER_MS + 1) }], page, now)).toBe(true);
  });

  it("a message written just now may still be on its way; one the page has is fine", () => {
    const page = new Map([["a", 1]]);
    expect(streamMissed([{ id: "a", createdAt: at(60_000) }, { id: "b", createdAt: at(2_000) }], page, now)).toBe(false);
  });

  it("the first read of the conversation is never a miss", () => {
    expect(streamMissed([{ id: "a", createdAt: at(60_000) }], new Map(), now)).toBe(false);
  });
});
