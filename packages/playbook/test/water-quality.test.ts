import { describe, expect, it } from "vitest";
import { catalogue, decide, getPlaybook, playbookBySignals, validatePlaybook, type CaseFacts } from "../src/index.js";

/** Dirty tap water: a water problem for maintenance, never the cleaning playbook. */
const wq = getPlaybook("water_quality")!;
const base: CaseFacts = {
  now: new Date("2026-11-27T14:00:00+01:00"),
  timeZone: "Europe/Berlin",
  severity: "medium",
  selfServeFailed: false,
  selfServeRounds: 0,
  guestRequestedHuman: false,
  guestText: "",
  nextCheckIn: null,
  previousSameTypeCases: [],
};

describe("water_quality", () => {
  it("is a valid playbook in code and in the catalogue's repair group", () => {
    expect(validatePlaybook(wq)).toEqual([]);
    expect(catalogue().find((p) => p.id === "water_quality")?.group).toBe("repair");
  });

  it.each([
    "The tap water is dirty",
    "The water is brown",
    "Brown water comes out of the shower",
    "Rusty water from the kitchen tap",
    "Das Leitungswasser ist braun",
    "Das Wasser ist trüb",
    "L'eau est marron",
    "El agua sucia sale del grifo",
    "L'acqua sporca esce dal rubinetto",
    "Er komt bruin water uit de kraan",
  ])("finds it: %s", (text) => {
    expect(playbookBySignals(text)?.id).toBe("water_quality");
  });

  it("leaves the others theirs: a dirty flat is cleaning, water from the ceiling is the danger, cold water the boiler", () => {
    expect(playbookBySignals("The bathroom is dirty")?.id).toBe("unit_not_clean");
    expect(playbookBySignals("Brown water is dripping from the ceiling")?.id).toBe("water_leak");
    expect(playbookBySignals("No hot water, the water is cold")?.id).toBe("no_hot_water");
  });

  it("one step first (run the cold tap); when it stays dirty, a technician for the guest's stay", () => {
    expect(wq.selfServe?.fallbackSteps[0]).toBe("Let the cold tap run for a minute.");
    expect(decide(wq, base).escalate).toBe(false);
    const d = decide(wq, { ...base, selfServeFailed: true, selfServeRounds: 1 });
    expect(d.escalate).toBe(true);
    expect(d.tickets.map((t) => [t.id, t.team, t.guestFacing])).toEqual([["check_water", "property_management", true]]);
  });

  it("tells the guest not to drink it, in roles, never a team", () => {
    expect(wq.guestComms.acknowledge).toMatch(/don't drink/);
    expect(wq.guestComms.escalated).toMatch(/technician/);
    expect(JSON.stringify(wq.guestComms)).not.toMatch(/maintenance|building services/i);
  });

  it("a question about the tap water is no repair: only water said to be wrong is", () => {
    for (const text of ["Can I drink the tap water?", "Is the tap water safe here?", "Kann man das Leitungswasser trinken?"])
      expect([text, playbookBySignals(text)?.id ?? null]).not.toEqual([text, "water_quality"]);
    expect(playbookBySignals("The tap water is brown")?.id).toBe("water_quality");
  });
});

