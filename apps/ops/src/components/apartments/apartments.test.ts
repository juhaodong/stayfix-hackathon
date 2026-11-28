import type { CaseList, JobCard } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

import { CITIES, ROWS } from "@/fixtures/design/apartments-common";

import { casesHere, handlerWord, waitingWord, workDays, searched, addressLine, buildingFacts, buildingsOf, buildingUrgent, caseLine, citySummary, cityLists, filtered, nightsWord, nightTitle, sizeLine, stateCounts, tonightWord } from "./apartments";

const row = (code: string) => ROWS.find((r) => r.code === code)!;

describe("the Apartments list's words", () => {
  it("says each row's size, address, nights and open case", () => {
    expect(sizeLine(row("BER-MIT-305"))).toBe("3 bed · sleeps 6");
    expect(addressLine(row("BER-PBG-101").address)).toBe("10435 Prenzlauer Berg · floor 1");
    expect(nightsWord(row("BER-KRZ-101"))).toBe("2 free");
    expect(nightsWord(row("BER-BGM-201"))).toBe("7 free");
    // Out of use: no count after the bars.
    expect(nightsWord(row("BER-PBG-101"))).toBe("");
    expect(nightTitle(row("BER-KRZ-101").nights[0]!)).toBe("Fri 27 Nov · booked");
    expect(nightTitle({ date: "2026-11-28", state: "booked", guest: "Anna Z." })).toBe("Sat 28 Nov · booked by Anna Z.");
    expect(nightTitle({ date: "2026-11-28", state: "out", reason: "Painting" })).toBe("Sat 28 Nov · out of use: Painting");
    expect(nightTitle({ date: "2026-11-28", state: "free" })).toBe("Sat 28 Nov · free");
    expect(caseLine(row("BER-MIT-101").openCase!)).toBe("Lift, whole building");
    expect(caseLine(row("BER-KRZ-102").openCase!)).toBe("Nobody yet");
    expect([tonightWord(row("BER-KRZ-101")), tonightWord(row("BER-KRZ-204")), tonightWord(row("BER-PBG-101"))]).toEqual(["Staying", "Free", "Out of use"]);
  });

  it("counts the state filters from the rows, and filters by any of them", () => {
    expect(stateCounts(ROWS)).toEqual({ staying: 11, openCase: 5, out: 1, freeTonight: 3 });
    expect(citySummary("Berlin", ROWS)).toBe("Berlin · 15 apartments in 4 buildings · 11 staying tonight");
    expect(filtered(ROWS, ["out", "freeTonight"]).map((r) => r.code)).toEqual(["BER-KRZ-204", "BER-PBG-101", "BER-BGM-102", "BER-BGM-201"]);
    expect(filtered(ROWS, [])).toHaveLength(15);
  });

  it("the search keeps rows by code, street or tonight's guest", () => {
    expect(searched(ROWS, "krz-10").map((r) => r.code)).toEqual(["BER-KRZ-101", "BER-KRZ-102"]);
    expect(searched(ROWS, "bergmann").map((r) => r.code)).toEqual(["BER-BGM-101", "BER-BGM-102", "BER-BGM-201"]);
    expect(searched(ROWS, "james").map((r) => r.code)).toEqual(["BER-KRZ-101", "BER-KRZ-203"]);
    expect(searched(ROWS, "  ")).toHaveLength(15);
  });

  it("groups the rows by building, in the list's order; a building with a case nobody took is urgent", () => {
    const b = buildingsOf(ROWS);
    expect(b.map((x) => [x.name, x.rows.length])).toEqual([
      ["Linienstraße 112", 6],
      ["Oranienstraße 31", 4],
      ["Kastanienallee 12", 2],
      ["Bergmannstraße 5", 3],
    ]);
    expect(b.filter(buildingUrgent).map((x) => x.name)).toEqual(["Oranienstraße 31"]);
    expect(buildingFacts(b[1]!).line).toBe("3 staying · 1 urgent, nobody yet · 1 open");
    expect(buildingFacts(b[3]!).line).toBe("1 staying · nothing open");
    expect(buildingFacts(b[2]!).line).toBe("1 staying · 1 open · 1 out of use");
  });

  it("the city picker: your city first, then every city by name; a partner's city names its manager", () => {
    const { mine, all, partnersOf } = cityLists(CITIES);
    expect(mine.map((c) => c.city)).toEqual(["Berlin"]);
    expect(all.map((c) => [c.city, c.apartments])).toEqual([
      ["Cologne", 8],
      ["Frankfurt", 6],
      ["Hamburg", 12],
      ["Leipzig", 5],
      ["Munich", 4],
      ["Salzburg", 4],
      ["Vienna", 3],
    ]);
    expect(all.map(partnersOf).flat()).toEqual(["Isar Homes"]);
  });
});

describe("the apartment page's open cases and maintenance", () => {
  const kreuzberg = ROWS.filter((r) => r.code.startsWith("BER-KRZ")).map((r) => ({ code: r.code, buildingId: r.building.id }));
  const item = (key: string, unitCode: string | null, buildingId: string | null, extra: Partial<CaseList["items"][number]> = {}) =>
    ({ caseId: key, caseKey: key, group: "on_track", updatedAt: "2026-11-28T08:00:00.000Z", placeRef: { unitCode, buildingId, label: "", address: "", city: "Berlin" }, ...extra }) as CaseList["items"][number];

  it("lists the open cases at the shown apartments and their buildings, what needs someone first", () => {
    const building = kreuzberg[0]!.buildingId;
    const items = [item("C-1", kreuzberg[0]!.code, building), item("C-2", null, building, { group: "needs_you" }), item("C-3", "BER-MIT-101", "other"), item("C-4", kreuzberg[1]!.code, building, { group: "closed" })];
    expect(casesHere(items, kreuzberg).map((c) => c.caseKey)).toEqual(["C-2", "C-1"]);
    expect(casesHere(items, [kreuzberg[1]!]).map((c) => c.caseKey)).toEqual(["C-2"]);
  });

  it("words who handles a case and how long it waits", () => {
    expect(handlerWord({ handler: { state: "needs_someone", person: null, job: null } })).toBe("Needs someone");
    expect(handlerWord({ handler: { state: "person", person: { id: "p", name: "Lena Hartmann" }, job: null } })).toBe("Lena Hartmann");
    expect(waitingWord({ needsYou: { since: "2026-11-28T11:48:00.000Z" } as never }, new Date("2026-11-28T12:00:00.000Z"))).toBe("waiting 12 min");
  });

  it("puts the shown apartments' jobs by day: overdue, the next seven days, no day yet", () => {
    const at = kreuzberg[0]!;
    const job = (key: string, o: Partial<JobCard>) =>
      ({ id: key, key, status: "todo", team: { id: "t", name: "Maintenance", kind: "property_management" }, place: { label: at.code, buildingId: at.buildingId, buildingName: null, city: "Berlin" }, facts: { late: false }, visit: null, scheduledDate: null, scheduledTime: null, dueAt: null, ...o }) as unknown as JobCard;
    const now = new Date("2026-11-28T12:00:00");
    const days = workDays(
      [
        job("SF-1", { scheduledDate: "2026-11-29", scheduledTime: "10:00" }),
        job("SF-2", { facts: { late: true } as JobCard["facts"] }),
        job("SF-3", {}),
        job("SF-4", { scheduledDate: "2026-12-20" }),
        job("SF-5", { scheduledDate: "2026-11-28", place: { label: "BER-MIT-101", buildingId: "x", buildingName: null, city: "Berlin" } }),
        job("SF-6", { scheduledDate: "2026-11-28", status: "done" }),
        job("SF-7", { scheduledDate: "2026-11-28", team: { id: "g", name: "Guest Communication", kind: "guest_communication" } }),
      ],
      kreuzberg,
      now,
    );
    expect(days.map((d) => [d.label, d.jobs.map((j) => j.key)])).toEqual([
      ["Overdue", ["SF-2"]],
      ["Tomorrow", ["SF-1"]],
      ["No day set", ["SF-3"]],
    ]);
  });
});
