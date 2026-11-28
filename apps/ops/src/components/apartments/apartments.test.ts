import { describe, expect, it } from "vitest";

import { CITIES, ROWS } from "@/fixtures/design/apartments-common";

import { searched, addressLine, buildingFacts, buildingsOf, buildingUrgent, caseLine, citySummary, cityLists, filtered, nightsWord, nightTitle, sizeLine, stateCounts, tonightWord } from "./apartments";

const row = (code: string) => ROWS.find((r) => r.code === code)!;

describe("the Apartments list's words", () => {
  it("says each row's size, address, nights and open case", () => {
    expect(sizeLine(row("BER-MIT-305"))).toBe("3 bed · sleeps 6");
    expect(addressLine(row("BER-PBG-101").address)).toBe("10435 Prenzlauer Berg · floor 1");
    expect(nightsWord(row("BER-KRZ-101"))).toBe("2 free");
    expect(nightsWord(row("BER-BGM-201"))).toBe("7 free");
    // Out of use: no count after the bars.
    expect(nightsWord(row("BER-PBG-101"))).toBe("");
    expect(nightTitle(row("BER-KRZ-101").nights[0]!)).toBe("Fri 27 Nov: booked");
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
