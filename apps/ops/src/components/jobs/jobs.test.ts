import type { JobCard as Job } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

import { applyFilters, buildingSummary, byUrgency, citiesOf, countsBy, groupsOf, holdChip, moveTargets, NO_FILTERS, NOBODY, personName } from "./jobs";

/** A card from shorthands: `assignee`, `late` and `guestWaitingSince` say the person and the facts too (the Board reads those). */
const job = (o: Partial<Job> & { key: string }): Job => {
  const base = card(o);
  return {
    ...base,
    person: o.person !== undefined ? o.person : base.assignee ? { id: base.assignee, name: base.assignee } : null,
    facts: { late: base.late, guestWaitingSince: base.guestWaitingSince, onHold: null, waitsForOwner: null, untaken: !base.assignee, ...o.facts },
  };
};
const card = (o: Partial<Job> & { key: string }): Job => ({
  id: o.key,
  title: `Job ${o.key}`,
  status: "todo",
  priority: "p3",
  dueAt: null,
  late: false,
  team: { id: "t_maint_berlin", name: "Maintenance Berlin", kind: "property_management" },
  assignee: null,
  mine: false,
  takeable: false,
  place: { label: "BER-MIT-305", buildingId: "b_ber_mitte", buildingName: "Linienstraße 112", city: "Berlin" },
  case: { id: `c_${o.key}`, key: "C-1", conversationId: "conv", title: "Dishwasher leaks" },
  guestWaitingSince: null,
  holdReason: null,
  doneAt: null,
  manager: { id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" },
  person: null,
  facts: { late: false, guestWaitingSince: null, onHold: null, waitsForOwner: null, untaken: true },
  ...o,
});

describe("the Board's rules", () => {
  it("someone not among the staff still has the job: the assignee's name stands in for the person", () => {
    const outside = job({ key: "SF-9", priority: "p1", assignee: "Kai (contractor)", person: null });
    expect(personName(outside)).toBe("Kai (contractor)");
    expect(applyFilters([outside], { ...NO_FILTERS, people: [NOBODY] })).toEqual([]);
    expect(countsBy([outside], "people")).toMatchObject([{ label: "Kai (contractor)", count: 1 }]);
    expect(buildingSummary([outside]).urgent).toBe(false);
    expect(personName(job({ key: "SF-10" }))).toBeNull();
  });

  it("filters: any choice within a kind, every kind together, and the search box", () => {
    const jobs = [job({ key: "SF-1", assignee: "Tom Weber" }), job({ key: "SF-2", priority: "p1" }), job({ key: "SF-3", team: { id: "t_clean", name: "Cleaning Berlin", kind: "cleaning" } })];
    expect(applyFilters(jobs, { ...NO_FILTERS, people: [NOBODY] }).map((j) => j.key)).toEqual(["SF-2", "SF-3"]);
    expect(applyFilters(jobs, { ...NO_FILTERS, people: [NOBODY], teams: ["t_clean"] }).map((j) => j.key)).toEqual(["SF-3"]);
    expect(applyFilters(jobs, { ...NO_FILTERS, priorities: ["p1", "p2"] }).map((j) => j.key)).toEqual(["SF-2"]);
    expect(applyFilters(jobs, { ...NO_FILTERS, text: "tom" }).map((j) => j.key)).toEqual(["SF-1"]);
  });

  it("orders a column: urgent, yours to take, late, a guest waiting, priority, then the soonest due", () => {
    const list = [job({ key: "SF-1", dueAt: "2026-11-28T10:00:00Z" }), job({ key: "SF-2", late: true }), job({ key: "SF-3", takeable: true }), job({ key: "SF-4", priority: "p1" }), job({ key: "SF-5", guestWaitingSince: "2026-11-27T20:00:00Z" })];
    expect([...list].sort(byUrgency).map((j) => j.key)).toEqual(["SF-4", "SF-3", "SF-2", "SF-5", "SF-1"]);
  });

  it("groups by team or case, what needs a move first", () => {
    const list = [job({ key: "SF-1", team: { id: "t_clean", name: "Cleaning Berlin", kind: "cleaning" } }), job({ key: "SF-2", takeable: true })];
    expect(groupsOf(list, "team").map((g) => [g.name, g.toPickUp])).toEqual([
      ["Maintenance Berlin", 1],
      ["Cleaning Berlin", 0],
    ]);
    expect(groupsOf(list, "none").map((g) => g.jobs.length)).toEqual([2]);
    expect(groupsOf([job({ key: "SF-9" })], "case")[0]!.name).toBe("BER-MIT-305 · C-1");
  });

  it("orders groups late, to pick up, a guest waiting, urgent with nobody; an urgent job nobody has is said once", () => {
    const team = (id: string, name: string) => ({ id, name, kind: "property_management" as const });
    const list = [
      job({ key: "SF-1", team: team("t_local", "Local team"), priority: "p1", guestWaitingSince: "2026-11-27T20:00:00Z" }),
      job({ key: "SF-2", team: team("t_maint", "Maintenance"), takeable: true }),
      job({ key: "SF-3", team: team("t_comms", "Guest communication"), late: true, assignee: "Lena Meyer", guestWaitingSince: "2026-11-27T20:00:00Z" }),
    ];
    expect(groupsOf(list, "team").map((g) => [g.name, g.late, g.toPickUp, g.guestsWaiting, g.urgentNobody])).toEqual([
      ["Guest communication", 1, 0, 1, 0],
      ["Maintenance", 0, 1, 0, 0],
      ["Local team", 0, 0, 0, 1],
    ]);
  });

  it("a card can be dragged only by the person whose job it is, to the states the api allows", () => {
    expect(moveTargets({ mine: false, status: "acknowledged" })).toEqual([]);
    expect(moveTargets({ mine: true, status: "in_progress" })).toEqual(["acknowledged", "blocked", "done"]);
    expect(moveTargets({ mine: true, status: "todo" })).toEqual(["acknowledged", "in_progress", "blocked", "done"]);
  });

  it("says you as You, right after nobody", () => {
    const list = [job({ key: "SF-1", assignee: "Tom Weber" }), job({ key: "SF-2", assignee: "Jonas Becker", mine: true }), job({ key: "SF-3" })];
    expect(countsBy(list, "people").map((r) => r.label)).toEqual(["Nobody yet", "You", "Tom Weber"]);
  });

  it("counts for the side panel, nobody first", () => {
    const list = [job({ key: "SF-1", assignee: "Tom Weber" }), job({ key: "SF-2" }), job({ key: "SF-3" })];
    expect(countsBy(list, "people")).toEqual([
      { value: NOBODY, label: "Nobody yet", count: 2 },
      { value: "Tom Weber", label: "Tom Weber", count: 1 },
    ]);
  });

  it("the map: the viewer's city first, and a building says its most pressing fact", () => {
    const view = {
      buildings: [
        { id: "b_vie_neu", name: "Neubaugasse 44", city: "Vienna", address: "", lat: 48.2, lng: 16.35 },
        { id: "b_ber_mitte", name: "Linienstraße 112", city: "Berlin", address: "", lat: 52.5, lng: 13.4 },
      ],
      jobs: [job({ key: "SF-1", place: { label: "VIE-NEU-101", buildingId: "b_vie_neu", buildingName: null, city: "Vienna" } }), job({ key: "SF-2", takeable: true })],
    };
    expect(citiesOf(view)).toEqual(["Berlin", "Vienna"]);
    expect(buildingSummary([job({ key: "SF-1", priority: "p1" }), job({ key: "SF-2", late: true })])).toMatchObject({ count: 2, urgent: true, fact: "1 urgent, nobody yet" });
    expect(buildingSummary([job({ key: "SF-1", status: "blocked", assignee: "Erik Lange" })])).toMatchObject({ urgent: false, fact: "1 on hold" });
  });
});

describe("the Board's hold chip", () => {
  it("says what holds a job", () => {
    const now = new Date("2026-11-28T12:00:00.000Z");
    expect(holdChip(job({ key: "SF-1", blockedBy: { id: "x", key: "SF-207" } }), now)).toBe("Blocked by SF-207");
    expect(holdChip(job({ key: "SF-1", status: "blocked", hold: { kind: "part", part: "pump", orderedBy: null, arrives: "2026-11-30" } }), now, "Europe/Berlin")).toBe("Waits for: pump, arrives Mon");
    expect(holdChip(job({ key: "SF-1", status: "blocked", hold: { kind: "owner" } }), now)).toBe("Waits for: the owner's OK");
    expect(holdChip(job({ key: "SF-1", status: "blocked" }), now)).toBe("On hold");
    expect(holdChip(job({ key: "SF-1" }), now)).toBeNull();
  });
});
