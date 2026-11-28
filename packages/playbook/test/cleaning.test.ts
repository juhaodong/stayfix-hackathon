import { describe, expect, it } from "vitest";
import { playbookBySignals } from "../src/index.js";

/**
 * A guest's cleaning complaint is the cleaning playbook: "wasn't cleaned" and "dirt" included,
 * in the guest languages the rules read.
 */
describe("a cleaning complaint finds unit_not_clean", () => {
  it.each([
    "The apartment wasn't cleaned when we arrived, there is dirt everywhere",
    "The flat hasn't been cleaned",
    "It is filthy, crumbs on the table and the floor is dusty",
    "Die Wohnung ist nicht geputzt, überall Dreck",
    "Das Bad ist schmutzig",
    "L'appartement n'est pas propre, c'est sale",
    "El apartamento no está limpio, está sucio",
    "L'appartamento non è pulito, il bagno è sporco",
    "Het appartement is niet schoon",
    "Mieszkanie jest brudne",
  ])("%s", (text) => {
    expect(playbookBySignals(text)?.id).toBe("unit_not_clean");
  });

  it("other complaints keep their own playbook, and nothing about dirt is no cleaning complaint", () => {
    // A danger still wins; a longer, more exact signal still wins.
    expect(playbookBySignals("The pipe burst and there is dirt everywhere")?.id).toBe("water_leak");
    expect(playbookBySignals("There is no hot water, and the bathroom is dirty")?.id).toBe("no_hot_water");
    // Whole words: "dirt" is not in "dirtbike", and "sale" alone (English) is not French.
    expect(playbookBySignals("Where can I park my dirtbike?")).toBeNull();
    expect(playbookBySignals("Is there a sale at the shop downstairs?")).toBeNull();
    expect(playbookBySignals("We cleaned the dishes before we left, thanks for the stay")).toBeNull();
  });

  it("a repair said beside a cleaning complaint is the case: the technician is not lost behind the cleaner", () => {
    // "not been cleaned" is the longer signal, but the hot water is the repair.
    expect(playbookBySignals("No hot water and the flat has not been cleaned")?.id).toBe("no_hot_water");
    expect(playbookBySignals("The heating is off and the bathroom is dirty")?.id).toBe("no_heating");
    expect(playbookBySignals("The wifi is down, and it's filthy here")?.id).toBe("wifi_down");
    // Beside work that is not a repair, the cleaning stays: the re-clean is not lost behind a refund.
    expect(playbookBySignals("The apartment is dirty, I want a refund")?.id).toBe("unit_not_clean");
  });

  it("dirty or brown water is a water problem, never the cleaning playbook", () => {
    for (const text of ["The tap water is dirty", "The water is brown", "Brown water comes out of the shower", "Das Leitungswasser ist braun", "Das Wasser ist trüb", "L'acqua è sporca"])
      expect([text, playbookBySignals(text)?.id ?? null]).not.toEqual([text, "unit_not_clean"]);
    // The flat itself dirty, with water said elsewhere, is still cleaning.
    expect(playbookBySignals("The floor is dirty, there are water stains")?.id).toBe("unit_not_clean");
  });

  it("a thing named with \"water\" that is dirty is still a cleaning complaint", () => {
    expect(playbookBySignals("The water glasses are dirty")?.id).toBe("unit_not_clean");
    expect(playbookBySignals("The kettle and the water bottle are dirty")?.id).toBe("unit_not_clean");
    expect(playbookBySignals("The water jug is dirty")?.id).toBe("unit_not_clean");
    expect(playbookBySignals("Die Wassergläser sind schmutzig")?.id).toBe("unit_not_clean");
  });

  it("water stains are cleaning; the water itself dirty or yellow is not", () => {
    expect(playbookBySignals("The water stains are yellow")?.id).toBe("unit_not_clean");
    expect(playbookBySignals("There are yellow water stains on the mirror")?.id).toBe("unit_not_clean");
    expect(playbookBySignals("The water in the glass is brown")?.id).not.toBe("unit_not_clean");
    expect(playbookBySignals("Dirty water comes out of the tap")?.id).not.toBe("unit_not_clean");
  });
});
