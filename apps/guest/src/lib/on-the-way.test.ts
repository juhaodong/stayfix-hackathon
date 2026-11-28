import { describe, expect, it } from "vitest";

import { shownAt } from "./on-the-way";

describe("the card of the person on the way", () => {
  const at = Date.parse("2026-11-28T10:00:00Z");
  const way = { at: new Date(at).toISOString(), until: new Date(at + 20 * 60_000).toISOString() };

  it("shows while the position is recent and before its end", () => {
    expect(shownAt(way, at + 60_000)).toBe(true);
  });

  it("hides itself at the end the api gave, even with a fresh position", () => {
    const fresh = { ...way, at: new Date(at + 19 * 60_000).toISOString() };
    expect(shownAt(fresh, at + 20 * 60_000)).toBe(true);
    expect(shownAt(fresh, at + 20 * 60_000 + 1)).toBe(false);
  });

  it("hides an old position", () => {
    expect(shownAt(way, at + 10 * 60_000 + 1)).toBe(false);
  });
});
