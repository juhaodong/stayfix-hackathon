/** STAYFIX_CLOCK: one clock for the whole process, started at a given instant and running on in real time. */
import { afterEach, describe, expect, it } from "vitest";
import { parseClock, startClockAt } from "../src/clock.js";
import { onDay } from "../src/seed/clock.js";

const RealDate = Date;
let undo: (() => void) | null = null;
afterEach(() => {
  undo?.();
  undo = null;
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("parseClock", () => {
  it("reads a local time in the pack's zone, and a time with Z or an offset as written", () => {
    expect(parseClock("2026-11-28T09:55", "Europe/Berlin").toISOString()).toBe("2026-11-28T08:55:00.000Z");
    expect(parseClock("2026-07-04T09:55:30", "Europe/Berlin").toISOString()).toBe("2026-07-04T07:55:30.000Z");
    expect(parseClock("2026-11-28T09:55+01:00", "Europe/Berlin").toISOString()).toBe("2026-11-28T08:55:00.000Z");
    expect(parseClock(" 2026-11-28T08:55:00.000Z ", "Europe/Berlin").toISOString()).toBe("2026-11-28T08:55:00.000Z");
  });

  it("refuses anything else, naming the value", () => {
    for (const v of ["", "tomorrow", "2026-11-28", "2026-11-28 09:55", "2026-13-40T09:55Z"]) expect(() => parseClock(v, "Europe/Berlin")).toThrow(/STAYFIX_CLOCK must be an ISO time/);
  });
});

describe("startClockAt", () => {
  it("now starts at the instant and runs on in real time; dates from a value, instanceof and the undo are untouched", async () => {
    const at = new Date("2026-11-28T08:55:00.000Z");
    const made = new Date();
    undo = startClockAt(at);
    expect(Math.abs(Date.now() - at.getTime())).toBeLessThan(50);
    expect(Math.abs(new Date().getTime() - at.getTime())).toBeLessThan(50);
    await pause(120);
    expect(Date.now() - at.getTime()).toBeGreaterThanOrEqual(100);
    expect(Date.now() - at.getTime()).toBeLessThan(1_000);
    expect(new Date(0).getTime()).toBe(0);
    expect(new Date("2020-01-01T00:00:00Z").toISOString()).toBe("2020-01-01T00:00:00.000Z");
    expect(made instanceof Date && new Date() instanceof RealDate).toBe(true);
    undo();
    undo = null;
    expect(Date).toBe(RealDate);
    expect(Math.abs(Date.now() - made.getTime())).toBeLessThan(5_000);
  });

  it("the seed's day runs on top of it and gives it back", async () => {
    undo = startClockAt(new Date("2026-11-28T08:55:00.000Z"));
    const inside = await onDay(new Date("2026-11-20T10:00:00.000Z"), async () => new Date().toISOString().slice(0, 10));
    expect(inside).toBe("2026-11-20");
    expect(new Date().toISOString().slice(0, 13)).toBe("2026-11-28T08");
  });
});
