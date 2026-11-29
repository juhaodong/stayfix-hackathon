import type { DomainEvent, JobCard } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

import { gaveTimeThemselves, isoDate, nextStep, split, waitLine, whenOf } from "./jobs";

const card = (o: Partial<JobCard> & { key: string }): JobCard => ({
  id: `job-${o.key}`,
  title: "Boiler",
  status: "todo",
  priority: "p3",
  dueAt: null,
  late: false,
  team: { id: "t_m", name: "Property Management Berlin", kind: "property_management" },
  assignee: null,
  mine: false,
  takeable: false,
  place: { label: "BER-MIT-101", buildingId: "b1", buildingName: "Mitte", city: "Berlin" },
  case: null,
  guestWaitingSince: null,
  holdReason: null,
  doneAt: null,
  manager: null,
  person: null,
  facts: { late: false, guestWaitingSince: null, onHold: null, waitsForOwner: null, untaken: true },
  ...o,
});

describe("the list", () => {
  it("puts the viewer's work under way first and keeps what the team may take apart", () => {
    const { mine, takeable } = split([
      card({ key: "SF-1", mine: true, status: "todo" }),
      card({ key: "SF-2", mine: true, status: "in_progress" }),
      card({ key: "SF-3", takeable: true }),
      card({ key: "SF-4" }),
      card({ key: "SF-5", mine: true, status: "acknowledged", facts: { late: true, guestWaitingSince: null, onHold: null, waitsForOwner: null, untaken: false } }),
    ]);
    expect(mine.map((j) => j.key)).toEqual(["SF-2", "SF-5", "SF-1"]);
    expect(takeable.map((j) => j.key)).toEqual(["SF-3"]);
  });
});

describe("a job's line", () => {
  const facts = { late: false, onHold: null };
  it("says why it is on hold, the time given, or when it is due", () => {
    expect(waitLine({ status: "blocked", dueAt: null, facts: { late: false, onHold: { since: "2026-11-28T09:00:00Z", reason: "part ordered" } } })).toBe("On hold: part ordered");
    expect(waitLine({ status: "acknowledged", eta: "2026-11-28T13:30:00Z", dueAt: null, facts })).toMatch(/^You said \d\d:\d\d$/);
    expect(waitLine({ status: "in_progress", dueAt: "2026-11-28T17:00:00Z", facts: { late: true, onHold: null } })).toMatch(/^Was due /);
    expect(waitLine({ status: "todo", dueAt: null, facts })).toBeNull();
  });
});

describe("the next step", () => {
  it("is take for the team's untaken job, on my way until they tapped it, then start, done, go on", () => {
    expect(nextStep({ status: "todo" }, false, true, false)).toBe("take");
    expect(nextStep({ status: "todo" }, false, false, false)).toBeNull();
    expect(nextStep({ status: "todo" }, true, false, false)).toBe("on_my_way");
    expect(nextStep({ status: "acknowledged" }, true, false, false)).toBe("on_my_way");
    expect(nextStep({ status: "acknowledged" }, true, false, true)).toBe("start");
    expect(nextStep({ status: "in_progress" }, true, false, false)).toBe("done");
    expect(nextStep({ status: "blocked" }, true, false, false)).toBe("resume");
    expect(nextStep({ status: "done" }, true, false, false)).toBeNull();
  });

  it("asks the day by its local date", () => {
    expect(isoDate(new Date(2026, 10, 8, 23, 30))).toBe("2026-11-08");
  });
});

describe("who gave the time", () => {
  const eta = (actor: DomainEvent["actor"]) => ({ id: "evt-1", at: "2026-11-29T06:40:00.000Z", actor, type: "ticket.eta_set", ticketId: "job-1", eta: "2026-11-29T07:12:00.000Z" }) as unknown as DomainEvent;
  it("their own On my way counts, a colleague's booked visit does not", () => {
    expect(gaveTimeThemselves([eta({ type: "staff", staffId: "tech", name: "Kowalczyk" })], "tech")).toBe(true);
    expect(gaveTimeThemselves([eta({ type: "staff", staffId: "tech", name: "Kowalczyk" }), eta({ type: "staff", staffId: "lena", name: "Lena" })], "tech")).toBe(false);
    expect(gaveTimeThemselves([], "tech")).toBe(false);
  });
});

describe("when a job of mine is", () => {
  const job = (o: { scheduledDate?: string | null; dueAt?: string | null; visit?: { start: string; end: string; entry: null } | null }) => ({ scheduledDate: null, dueAt: null, visit: null, ...o });
  it("goes by the planned day, else the visit, else the due time; no day at all is today", () => {
    expect(whenOf(job({ scheduledDate: "2026-11-28" }), "2026-11-29")).toBe("overdue");
    expect(whenOf(job({ scheduledDate: "2026-11-29" }), "2026-11-29")).toBe("today");
    expect(whenOf(job({ scheduledDate: "2026-12-01" }), "2026-11-29")).toBe("later");
    expect(whenOf(job({ visit: { start: "2026-12-02T09:00:00", end: "2026-12-02T10:00:00", entry: null } }), "2026-11-29")).toBe("later");
    expect(whenOf(job({}), "2026-11-29")).toBe("today");
  });

  it("a done job has no wait line", () => {
    expect(waitLine({ status: "done", dueAt: "2026-11-29T10:30:00.000Z", facts: { late: false, onHold: null } })).toBeNull();
  });
});
