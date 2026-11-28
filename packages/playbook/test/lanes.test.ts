import { describe, expect, it } from "vitest";
import { catalogue, catalogueEntry, flowOf, getPlaybook, lanesOf } from "../src/index.js";

const lanes = (id: string) => {
  const p = catalogueEntry(id)!;
  return lanesOf(p, flowOf(p));
};
const at = (l: ReturnType<typeof lanes>, id: string) => {
  const c = l.cells.find((x) => x.id === id)!;
  return [c.lane, c.col];
};

describe("lanesOf: flow B", () => {
  it("lays No hot water out as the design does", () => {
    const l = lanes("no_hot_water");
    expect(l.columns).toBe(6);
    expect([at(l, "start"), at(l, "recognises"), at(l, "intake"), at(l, "intake_g"), at(l, "rules"), at(l, "self_serve"), at(l, "hands_over")]).toEqual([
      ["guest", 0], ["fixie", 0], ["fixie", 1], ["guest", 1], ["fixie", 2], ["guest", 2], ["fixie", 3],
    ]);
    expect([at(l, "fix_boiler"), at(l, "fix_boiler_g"), at(l, "confirm"), at(l, "confirm_g"), at(l, "precheck_next_arrival")]).toEqual([["team", 4], ["guest", 4], ["fixie", 5], ["guest", 5], ["team", 5]]);
    expect(l.cells.find((c) => c.id === "self_serve")).toMatchObject({ kicker: "tries · 4 steps", title: "Pressure, reset, tap", line: "4 steps, 1 round" });
    // The side ends (pre-signed) stand in the team lane; the guest's "yes" ends it in the guest's.
    expect(l.cells.filter((c) => c.end).map((c) => [c.title, c.lane])).toEqual([["Fixed and confirmed", "guest"], ["The guest moved", "team"], ["Refund sent", "team"], ["Checked", "team"]]);
    expect(l.wires.find((w) => w.from === "fix_boiler" && w.to === "precheck_next_arrival")).toMatchObject({ dashed: true, label: "next guest ≤ 48 h" });
  });

  it("fills a wire's counts from the flow, and drops an unknown one", () => {
    const p = getPlaybook("no_hot_water")!;
    const stats = { total: 41, worked: 17, stillNotWorking: 21, askedForPerson: 3, ends: {} };
    const label = (s?: typeof stats) => lanesOf(p, flowOf(p, s)).wires.find((w) => w.from === "self_serve" && w.to === "hands_over")!.label;
    expect(label(stats)).toBe("still not working 21 · a person 3");
    expect(label()).toBe("still not working · a person");
    expect(lanesOf(p, flowOf(p, stats)).wires.find((w) => w.to === "end:fixed_confirmed:guest" && w.from === "self_serve")!.label).toBe("worked · 17 of 41");
  });

  it("Refund request: the person decides in the team's lane, the guest waits above", () => {
    const l = lanes("refund_request");
    expect([at(l, "rules"), at(l, "decision"), at(l, "decision_g"), at(l, "papers"), at(l, "papers_t"), at(l, "papers_g")]).toEqual([["fixie", 2], ["team", 3], ["guest", 3], ["fixie", 4], ["team", 5], ["guest", 5]]);
    expect(l.lanes[2]!.sub).toBe("people, in the group");
    expect(l.cells.filter((c) => c.end).map((c) => [c.title, c.lane, c.slot])).toEqual([
      ["Ask the platform", "fixie", { i: 0, n: 1 }],
      ["Refund sent", "team", { i: 0, n: 2 }],
      ["No refund", "team", { i: 1, n: 2 }],
    ]);
  });

  it("Getting in: the team only if it fails, its job in the last column", () => {
    const l = lanes("getting_in");
    expect(at(l, "handover_job")).toEqual(["team", 5]);
    expect(l.cells.find((c) => c.id === "handover_job")).toMatchObject({ title: "Let the guest in", kicker: "job · 30 min" });
    expect(l.lanes[2]!.sub).toBe("only if it fails");
  });

  it("every playbook in the catalogue lays out: one cell per lane and column, every wire between cells, every key a step or an end", () => {
    for (const p of catalogue()) {
      const flow = flowOf(p);
      const l = lanesOf(p, flow);
      const places = l.cells.filter((c) => !c.end).map((c) => `${c.lane}:${c.col}`);
      expect(new Set(places).size, p.id).toBe(places.length);
      const ids = new Set(l.cells.map((c) => c.id));
      for (const w of l.wires) expect(ids.has(w.from) && ids.has(w.to), `${p.id}: ${w.from} > ${w.to}`).toBe(true);
      const keys = new Set([...flow.nodes.map((n) => n.key), ...flow.ends.map((e) => e.key)]);
      for (const c of l.cells) expect(keys.has(c.key), `${p.id}: ${c.id} → ${c.key}`).toBe(true);
    }
  });
});
