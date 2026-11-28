import { describe, expect, it } from "vitest";
import { colleagueReason, withoutClockAsides } from "../src/dispatcher/reason.js";

const ctx = {
  tickets: [
    { key: "SF-427", title: "No hot water at BER-MIT-101" },
    { key: "SF-428", title: "Check hot water before next arrival at BER-MIT-101" },
    // Another open ticket of the apartment, listed in the brief.
    { key: "SF-301", title: "Dishwasher leaks at BER-MIT-101" },
  ],
  stayCode: "R-240101",
  nextArrivalCode: "R-240103",
};

describe("colleagueReason", () => {
  it("names the brief's jobs by their title, in quotes, once", () => {
    expect(colleagueReason("SF-427 is blocked: part on order, and SF-428 depends on it.", ctx)).toBe(
      "“No hot water at BER-MIT-101” is blocked: part on order, and “Check hot water before next arrival at BER-MIT-101” depends on it.",
    );
    expect(colleagueReason("“SF-427” is blocked.", ctx)).toBe("“No hot water at BER-MIT-101” is blocked.");
    expect(colleagueReason('"SF-427" is blocked.', ctx)).toBe("“No hot water at BER-MIT-101” is blocked.");
    expect(colleagueReason("Same work as SF-301 in the apartment.", ctx)).toBe("Same work as “Dishwasher leaks at BER-MIT-101” in the apartment.");
  });
  it("says 'the job' for a key the brief did not list", () => {
    expect(colleagueReason("SF-999 is a duplicate of SF-427.", ctx)).toBe("The job is a duplicate of “No hot water at BER-MIT-101”.");
  });
  it("drops a code in brackets and names the people behind a bare one", () => {
    expect(colleagueReason("The next guests (R-240103) check in tomorrow at 16:00.", ctx)).toBe("The next guests check in tomorrow at 16:00.");
    expect(colleagueReason("The next guests (“R-240103”) check in.", ctx)).toBe("The next guests check in.");
    expect(colleagueReason("R-240103 checks in before the fix.", ctx)).toBe("The next guests checks in before the fix.");
    expect(colleagueReason("The guest of R-240777 arrives at 16:00.", ctx)).toBe("The guest of the booking arrives at 16:00.");
    expect(colleagueReason("R-240103's check-in is at 16:00.", ctx)).toBe("The next guests’ check-in is at 16:00.");
    expect(colleagueReason("R-240101’s stay ends on Monday.", ctx)).toBe("The guest’s stay ends on Monday.");
    expect(colleagueReason("Wait for “R-240103” to arrive.", ctx)).toBe("Wait for the next guests to arrive.");
  });
  it("leaves what is not a code alone", () => {
    expect(colleagueReason("Fix it before r-1 arrives.", ctx)).toBe("Fix it before r-1 arrives.");
    expect(colleagueReason("The guest mentions a leak under the sink.", ctx)).toBe("The guest mentions a leak under the sink.");
  });
  it("names the stay's and the next arrival's codes whatever their shape", () => {
    const seeded = { ...ctx, nextArrivalCode: "R-NEXT", stayCode: "BK/77" };
    expect(colleagueReason("R-NEXT checks in at 15:00, before the fix.", seeded)).toBe("The next guests checks in at 15:00, before the fix.");
    expect(colleagueReason("The next guests (R-NEXT) arrive at 15:00.", seeded)).toBe("The next guests arrive at 15:00.");
    expect(colleagueReason("BK/77 stays until Monday.", seeded)).toBe("The guest stays until Monday.");
    expect(colleagueReason("R-NEXTDOOR is not a code we know.", seeded)).toBe("R-NEXTDOOR is not a code we know.");
  });
  it("does not double the noun after a code", () => {
    expect(colleagueReason("R-999 booking starts tomorrow.", ctx)).toBe("The booking starts tomorrow.");
    expect(colleagueReason("Move R-999 reservation.", ctx)).toBe("Move the reservation.");
    expect(colleagueReason("R-240103 booking starts at 16:00.", ctx)).toBe("The next guests’ booking starts at 16:00.");
    expect(colleagueReason("R-240101 reservation ends on Monday.", ctx)).toBe("The guest’s reservation ends on Monday.");
  });
  it("gives nothing when nothing is left to read", () => {
    expect(colleagueReason("(R-240103)", ctx)).toBeNull();
    expect(colleagueReason("  .  ", ctx)).toBeNull();
    expect(colleagueReason("R-240103", ctx)).toBe("The next guests");
  });
});

describe("withoutClockAsides", () => {
  it("drops a bracket that only states the current time", () => {
    expect(withoutClockAsides("Tom is on his way (it is 23:24 Thu local). The guest knows.")).toBe("Tom is on his way. The guest knows.");
    expect(withoutClockAsides("Nothing new yet (it's 23:24).")).toBe("Nothing new yet.");
    expect(withoutClockAsides("Nothing new yet (it is 23:24 local time).")).toBe("Nothing new yet.");
    expect(withoutClockAsides("Quiet night (it is Thursday 23:24).")).toBe("Quiet night.");
  });
  it("leaves every other bracket and the text's layout alone, byte for byte", () => {
    for (const t of [
      "Tom is late (since 23:10, now 25 minutes over).",
      "Ask the guest (it’s due at 14:00).",
      "Check-in is late (arrives 15:30 local time).",
      "The refund (now €12.50) was sent.",
      "Tom arrives (due 14:00) and the next guests at 15:00.",
      "- Tom\n  - ETA 23:40\n  - Part on order",
      "Done :white_check_mark:",
      "Two  spaces stay , and so does this.",
    ])
      expect(withoutClockAsides(t)).toBe(t);
    expect(withoutClockAsides("- Tom (it is 23:24)\n  - ETA 23:40")).toBe("- Tom\n  - ETA 23:40");
  });
  it("is applied to a suggestion's reason", () => {
    expect(colleagueReason("SF-427 is blocked (it's 23:24 local), the guest has 6 people.", ctx)).toBe("“No hot water at BER-MIT-101” is blocked, the guest has 6 people.");
  });
});
