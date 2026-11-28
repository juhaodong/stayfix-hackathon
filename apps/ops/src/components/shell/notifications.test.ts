import { describe, expect, it } from "vitest";

import { quietAfter } from "./notifications";

describe("quiet alerts", () => {
  const now = 1_000_000;

  it("lasts the time asked for, 30 seconds when none or nonsense is asked, and at most 2 minutes", () => {
    expect(quietAfter(5_000, now, 0)).toBe(now + 5_000);
    expect(quietAfter(undefined, now, 0)).toBe(now + 30_000);
    expect(quietAfter(0, now, 0)).toBe(now + 30_000);
    expect(quietAfter(-1, now, 0)).toBe(now + 30_000);
    expect(quietAfter("60000", now, 0)).toBe(now + 30_000);
    expect(quietAfter(10 * 60_000, now, 0)).toBe(now + 120_000);
  });

  it("never shortens a quiet time already running", () => {
    expect(quietAfter(5_000, now, now + 60_000)).toBe(now + 60_000);
    expect(quietAfter(90_000, now, now + 60_000)).toBe(now + 90_000);
  });
});
