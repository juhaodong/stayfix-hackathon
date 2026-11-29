import { describe, expect, it } from "vitest";
import { readDevices, readPack } from "../src/seed/pack.js";

describe("the apartments' smart devices (data/stayfix/devices.json)", () => {
  const devices = readDevices();
  const units = readPack().units.map((u) => u.resourceId);

  it("sit on known apartments, one per kind, with unique ids", () => {
    for (const [unitId, list] of Object.entries(devices)) {
      expect(units, unitId).toContain(unitId);
      expect(new Set(list.map((d) => d.kind)).size, unitId).toBe(list.length);
    }
    const ids = Object.values(devices).flatMap((l) => l.map((d) => d.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("leave a few apartments without any", () => {
    const without = units.filter((u) => !devices[u]?.length);
    expect(without.length).toBeGreaterThan(0);
    expect(without.length).toBeLessThan(units.length / 4);
  });
});
