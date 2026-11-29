import { jobPhase } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

const NOW = new Date("2026-11-29T06:00:00.000Z");
const TZ = "Europe/Berlin";

describe("a booked job's phase", () => {
  it("names the time a colleague set, so the person doing it sees when", () => {
    expect(jobPhase({ status: "todo", assignee: "Haustechnik Kowalczyk", eta: "2026-11-29T09:00:00.000Z" }, NOW, TZ).label).toBe("Booked · 10:00");
  });

  it("stays plain without a time", () => {
    expect(jobPhase({ status: "todo", assignee: "Haustechnik Kowalczyk" }, NOW, TZ).label).toBe("Booked");
    expect(jobPhase({ status: "todo", assignee: "Clean & Co", scheduledDate: "2026-11-29", scheduledTime: "11:00" }, NOW, TZ).label).toBe("Booked");
  });
});
