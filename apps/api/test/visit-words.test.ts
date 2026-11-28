import type * as C from "@stayfix/contracts";
import { describe, expect, it } from "vitest";
import { pickedTime, visitActionOf } from "@stayfix/agents";
import * as Contracts from "@stayfix/contracts";
import { doesWhat, guestIsIn } from "../src/domain/visits/guest-visit.js";
import { instantIn } from "../src/domain/visits/visits.service.js";

describe("the guest's typed words about a visit (rules)", () => {
  const offered = ["Today, 12:00–13:00", "Mon 30 Nov, 08:00–09:00", "Mon 30 Nov, 12:00–13:00"];
  it("a label, a clock time, a day and a clock time, an ordinal", () => {
    expect(pickedTime("Mon 30 Nov, 08:00–09:00", offered)).toBe(1);
    expect(pickedTime("8 am works", offered)).toBe(1);
    expect(pickedTime("locked out for 10 minutes", ["Today, 10:00–11:00"])).toBeNull();
    expect(pickedTime("12:00 please", offered)).toBeNull();
    expect(pickedTime("Monday at 12:00 please", offered)).toBe(2);
    expect(pickedTime("today at 12:00", offered)).toBe(0);
    expect(pickedTime("the second one", offered)).toBe(1);
  });
  it("the key, none of them, another time", () => {
    const asked = { offered: [], booked: "Sat 28 Nov, 10:00–11:00", entryAsked: true };
    expect(visitActionOf("No, only when I'm in", asked)).toEqual({ kind: "entry", answer: "no" });
    expect(visitActionOf("I'll be in", asked)).toEqual({ kind: "entry", answer: "in" });
    expect(visitActionOf("Yes, with the key", asked)).toEqual({ kind: "entry", answer: "key" });
    expect(visitActionOf("None of these work", { offered, booked: null, entryAsked: false })).toEqual({ kind: "none" });
    expect(visitActionOf("Can he come later? I'm out until 3.", { offered: [], booked: "x", entryAsked: false })).toEqual({ kind: "none" });
    expect(visitActionOf("The shower is leaking too", { offered, booked: null, entryAsked: false })).toBeNull();
  });
  it("never swallows a problem or a question about the codes", () => {
    const asked = { offered: [], booked: "Sat 28 Nov, 10:00–11:00", entryAsked: true };
    for (const t of ["I'm locked out, the key doesn't work", "I lost my key", "ok, what's the door code?", "no hot water now either"]) expect(visitActionOf(t, asked)).toBeNull();
    expect(visitActionOf("locked out for 10 minutes", { offered: ["Today, 10:00–11:00"], booked: null, entryAsked: false })).toBeNull();
    expect(visitActionOf("ok", asked)).toEqual({ kind: "entry", answer: "key" });
    expect(visitActionOf("no", asked)).toEqual({ kind: "entry", answer: "no" });
  });
  it("never takes an answer said beside a problem or an access question, in any language the app speaks", () => {
    const open = { offered, booked: "Sat 28 Nov, 10:00–11:00", entryAsked: true };
    const beside = [
      "the first one, but the shower is leaking",
      "12:00 today please, the toilet is blocked",
      "the second one. Also there's a mouse in the kitchen",
      "none of these work, the fridge is broken too",
      "can he come later? the lights don't work",
      "another time please, the stove won't turn on",
      "the first one, what's the wifi password?",
      "Mon 30 Nov, 08:00–09:00, and the door code?",
      "Die zweite, aber ich komme nicht rein",
      "die erste bitte, die Dusche tropft",
      "Keine davon passt, der Kühlschrank ist kaputt",
      "um 8 Uhr, aber die Tür geht nicht auf",
      "la deuxième, mais je ne peux pas entrer",
      "the second one, je suis enfermé dehors",
      "la segunda, pero no puedo entrar",
      "the first one, no hay agua caliente",
      "another time, la calefacción no funciona",
      "the 2nd, ma sono chiuso fuori",
      "the first, il codice non funziona",
    ];
    for (const t of beside) expect(visitActionOf(t, open), t).toBeNull();
  });
  it("still takes a plain answer", () => {
    const open = { offered, booked: null, entryAsked: false };
    expect(visitActionOf("The second one works for me, thanks!", open)).toEqual({ kind: "pick", choice: 1 });
    expect(visitActionOf("Mon 30 Nov, 08:00–09:00", open)).toEqual({ kind: "pick", choice: 1 });
    expect(visitActionOf("Monday at 12:00 please", open)).toEqual({ kind: "pick", choice: 2 });
    expect(visitActionOf("Mon 30 Nov at 08:00 works for me", open)).toEqual({ kind: "pick", choice: 1 });
    expect(visitActionOf("die zweite bitte", open)).toEqual({ kind: "pick", choice: 1 });
    expect(visitActionOf("Keine davon passt", open)).toEqual({ kind: "none" });
  });
});

describe("whose visit it is", () => {
  const job = (scope: C.TicketScope) => ({ scope });
  const inB1 = { id: "u1", building: { id: "b1" } };
  it("an apartment's job: the guest in that apartment only", () => {
    expect(guestIsIn(job({ kind: "unit", unitId: "u1" }), inB1)).toBe(true);
    expect(guestIsIn(job({ kind: "unit", unitId: "u1" }), { id: "u2", building: { id: "b1" } })).toBe(false);
    expect(guestIsIn(job({ kind: "unit", unitId: "u1" }), undefined)).toBe(false);
  });
  it("a building's job: a guest in that building, never one moved to another building", () => {
    expect(guestIsIn(job({ kind: "building", buildingId: "b1", unitIds: ["u1"] }), inB1)).toBe(true);
    expect(guestIsIn(job({ kind: "building", buildingId: "b1", unitIds: ["u1"] }), { id: "u9", building: { id: "b2" } })).toBe(false);
  });
});

describe("what the pinned visit says they come for", () => {
  it("the playbook step's name, else a neutral phrase by role", () => {
    expect(doesWhat("Swap the router", "technician")).toBe("swaps the router");
    expect(doesWhat(null, "technician")).toBe("does the repair");
    expect(doesWhat(null, "cleaner")).toBe("does the cleaning");
  });
});

describe("a time the colleague typed", () => {
  it("is local to the apartment unless it carries a zone", () => {
    expect(instantIn("2026-11-29T10:00", "Europe/Berlin").toISOString()).toBe("2026-11-29T09:00:00.000Z");
    expect(instantIn("2026-07-01T10:00", "Europe/Vienna").toISOString()).toBe("2026-07-01T08:00:00.000Z");
    expect(instantIn("2026-11-29T10:00:00Z", "Europe/Berlin").toISOString()).toBe("2026-11-29T10:00:00.000Z");
    expect(Contracts.RecordVisit.safeParse({ options: [{ start: "2026-11-29T10:00" }] }).success).toBe(true);
    expect(Contracts.RecordVisit.safeParse({ options: [{ start: "tomorrow" }] }).success).toBe(false);
    expect(() => instantIn("2026-03-29T02:30", "Europe/Berlin")).toThrow(/does not exist/);
    expect(instantIn("2026-03-29T03:30", "Europe/Berlin").toISOString()).toBe("2026-03-29T01:30:00.000Z");
  });
});
