import { describe, expect, it } from "vitest";

import { CALENDAR, VIEW } from "@/fixtures/design/apartment-detail-common";

import { monthTitle, weekTitle } from "./detail-calendar";

describe("the apartment page", () => {
  it("names the calendar's span", () => {
    expect(monthTitle(CALENDAR.from, CALENDAR.weeks)).toBe("16 Nov – 20 Dec 2026");
    expect(weekTitle(CALENDAR.weekOf)).toBe("Mon 23 – Sun 29 Nov 2026");
  });

  it("the design's data: one stay here now, one visit with its popover, one item that needs you", () => {
    expect(CALENDAR.stays.filter((s) => s.state === "here").map((s) => s.label)).toEqual(["James Haddad · 3 guests"]);
    expect(CALENDAR.items.filter((i) => i.detail).map((i) => i.detail!.title)).toEqual(["Visit · check the boiler pressure"]);
    expect(CALENDAR.items.filter((i) => i.needsYou).map((i) => i.label)).toEqual(["Pre-arrival check"]);
    // Only one filled button on the page: Book a visit (the header's).
    expect(VIEW.now.open.filter((o) => o.status.tone === "attention")).toHaveLength(1);
  });
});
