import { describe, expect, it } from "vitest";
import { shiftOn } from "../src/read/people.service.js";

const TZ = "Europe/Berlin";
const KOWALCZYK = [
  { days: [1, 2, 3, 4, 5], from: "07:00", to: "16:00", timeZone: TZ, kind: "shift" as const },
  { days: [6, 0], from: "07:00", to: "22:00", timeZone: TZ, kind: "on_call" as const },
];

describe("the hours of a day", () => {
  it("a weekday has its shift, a weekend day its on-call hours", () => {
    expect(shiftOn(KOWALCZYK, "2026-11-30")).toMatchObject({ kind: "shift", from: "07:00", to: "16:00" });
    expect(shiftOn(KOWALCZYK, "2026-11-29")).toMatchObject({ kind: "on_call", from: "07:00", to: "22:00" });
  });

  it("a day without either keeps the shift's hours; no hours at all is none", () => {
    expect(shiftOn([KOWALCZYK[0]!], "2026-11-29")).toMatchObject({ kind: "shift", from: "07:00" });
    expect(shiftOn([], "2026-11-29")).toBeNull();
  });
});
