import { describe, expect, it } from "vitest";
import { catalogue, catalogueEntry, CATALOGUE_ROWS, codePlaybook, explainChange, flowKeyOf, flowOf, flowStats, getPlaybook, playbooks, shapeOf, startsWhen, traceOf, type TraceFacts, validatePlaybook } from "../src/index.js";

const hotWater = getPlaybook("no_hot_water")!;

describe("the workflow drawn", () => {
  it("shapes and what starts it", () => {
    expect(shapeOf(hotWater)).toEqual(["start", "intake", "rule", "self_serve", "ticket", "follow_up"]);
    expect(shapeOf(catalogueEntry("refund_request")!)).toEqual(["start", "intake", "rule", "decision", "paper"]);
    expect(shapeOf(catalogueEntry("getting_in")!)).toEqual(["start", "rule", "answer", "self_serve", "handover"]);
    expect(startsWhen(hotWater)).toBe("The guest says “The water is cold”");
    expect(startsWhen(catalogueEntry("turnover_cleaning")!)).toBe("A guest checks out");
  });

  it("No hot water: the steps with their outcomes and counts, the job, the follow-up, each end where it branches", () => {
    const f = flowOf(hotWater, { total: 41, worked: 17, stillNotWorking: 21, askedForPerson: 3, ends: { "fixed_confirmed@self_serve": 17, "checked@precheck_next_arrival": 11 } }, {}, 41);
    expect(f.about).toBe("What Fixie and the teams do when a guest has no hot water. Used in 41 cases in the last 30 days. Click a step to see what the guest reads.");
    expect(f.nodes.map((n) => n.key)).toEqual(["start", "intake", "rules", "rules:1", "self_serve", "fix_boiler", "precheck_next_arrival"]);
    expect(f.nodes[0]!.lines).toEqual(["Fixie hears: no hot water, cold shower, boiler, kein Warmwasser … *+5*"]);
    expect(f.nodes[1]!.title).toBe("Since when? Every tap? An error code on the boiler?");
    expect(f.nodes[2]).toMatchObject({ title: "The guest mentions gas or a water leak", lines: ["↓ No steps. Straight to the job."] });
    const self = f.nodes.find((n) => n.key === "self_serve")!;
    expect(self).toMatchObject({ label: "The guest tries · 4 steps, 1 round · the apartment's own steps first", title: "Find the boiler, check the pressure, reset it, run the tap" });
    expect(self.outcomes).toEqual([
      { label: "Worked", arrow: "→", count: "17 of 41" },
      { label: "Still not working", arrow: "↓", count: "21" },
      { label: "Asks for a person · a colleague joins the group", arrow: "↓", count: "3" },
    ]);
    expect(f.nodes.find((n) => n.key === "fix_boiler")).toMatchObject({ title: "Fix the boiler", lines: ["*Property Management* · within *2 h* · priority *High* · visit *as soon as possible*, the technician gives a time"] });
    expect(f.nodes.find((n) => n.key === "precheck_next_arrival")).toMatchObject({ label: "Follow-up · only if the next guest arrives within 48 h", title: "Check hot water before the next arrival" });
    expect(f.ends.map((e) => [e.label, e.from, e.count])).toEqual(
      expect.arrayContaining([
        ["Emergency line", "rules", "gas"],
        ["Fixed and confirmed", "self_serve", "17"],
        ["Fixed and confirmed", "fix_boiler", null],
        ["The guest moved", "fix_boiler", null],
        ["Checked before arrival", "precheck_next_arrival", "11"],
      ]),
    );
    expect(flowOf(hotWater).about).toBe("What Fixie and the teams do when a guest has no hot water. Click a step to see what the guest reads.");
  });

  it("Refund request: the rules, a person decides, the paper; the ends where the design puts them", () => {
    const f = flowOf(catalogueEntry("refund_request")!);
    expect(f.nodes.map((n) => n.key)).toEqual(["start", "intake", "rules", "case_facts", "decision", "papers"]);
    expect(f.nodes.find((n) => n.kind === "decision")).toMatchObject({ label: "A person decides · within 24 h", title: "Refund or not, and how much", lines: ["Up to *€100* the person on duty · above that *the guest support lead*"] });
    expect(f.nodes.find((n) => n.kind === "decision")!.detail.guestReadsAfter).toBe("We've refunded €48 to the card you paid with. It can take 5 to 10 days to show.");
    expect(f.ends.map((e) => [e.label, e.from])).toEqual([
      ["Answered: ask the platform", "rules"],
      ["Refund sent", "papers"],
      ["No refund, reason told", "papers"],
    ]);
  });

  it("Getting in: the rules first, Fixie answers from the stay, a code that fails goes to Locked out", () => {
    const f = flowOf(catalogueEntry("getting_in")!, { total: 71, worked: 0, stillNotWorking: 0, askedForPerson: 0, ends: { "answered@answers": 60 }, steps: { answers: { total: 71, worked: 60, failed: 8, person: 3 }, self_serve: { total: 8, worked: 5, failed: 3, person: 0 } } });
    expect(f.nodes.map((n) => n.key)).toEqual(["start", "rules", "rules:1", "answers", "self_serve", "handover"]);
    expect(f.nodes.find((n) => n.key === "answers")!.outcomes).toEqual([
      { label: "Got in", arrow: "→", count: "60 of 71" },
      { label: "The code does not work", arrow: "↓", count: "8" },
      { label: "Asks for a person", arrow: "↓", count: "3" },
    ]);
    expect(f.nodes.find((n) => n.key === "self_serve")!.outcomes.map((o) => o.label)).toEqual(["Got in", "Still locked out"]);
    expect(f.ends.map((e) => [e.label, e.from, e.count])).toEqual([
      ["Goes to: Early check-in", "rules:1", null],
      ["Answered", "answers", "60"],
      ["Answered", "self_serve", null],
      ["Let in by the local team", "handover", null],
    ]);
  });

  it("every playbook in the catalogue draws; every catalogue row names a known playbook", () => {
    for (const p of catalogue()) expect(() => flowOf(p)).not.toThrow();
    for (const r of CATALOGUE_ROWS) for (const n of r.names) expect([n.id, !!catalogueEntry(n.id)]).toEqual([n.id, true]);
    // The trace names its steps "intake", "rules", "self_serve" and the template ids: the same keys.
    expect(flowOf(hotWater).nodes.map((n) => n.key)).toEqual(expect.arrayContaining(["intake", "rules", "self_serve", ...hotWater.tickets.map((t) => t.id)]));
  });

  it("counts from closed cases' traces", () => {
    const st = (detail: string) => [{ kind: "self_serve", key: "self_serve", state: "done", detail }, { kind: "confirm", key: "confirm", state: "done", detail: "Mei said it works." }];
    const s = flowStats([
      { stages: st("1 round in the playbook · it worked."), jobs: [] },
      { stages: st("1 round in the playbook; Mei tried once · did not help."), jobs: [{ templateId: "fix_boiler", opened: true }] },
    ]);
    expect(s).toMatchObject({ total: 2, worked: 1, stillNotWorking: 1, ends: { "fixed_confirmed@self_serve": 1, "fixed_confirmed@fix_boiler": 1 } });
  });
});

describe("explainChange", () => {
  const hw = codePlaybook("no_hot_water")!;
  const f28 = { ...hw, escalateWhen: [...hw.escalateWhen, { kind: "guest_says" as const, anyOf: ["F28"], skipsSelfHelp: true, line: "The boiler shows F28. Send a technician straight away." }] };

  it("reads a rule that skips the steps as the design does", () => {
    const e = explainChange(hw, f28)!;
    expect(e.changes).toBe("Adds a rule before the steps; the reset is not offered with F28");
    expect(e.effect).toBe("With this change, a guest who mentions F28 is not asked to reset the boiler: the technician's job opens right after Fixie's questions. Every other guest still tries the 4 steps first.");
    expect(e.guestReads).toBe(`"${hw.guestComms.escalated}"`);
  });

  it("returns null for any other change", () => {
    expect(explainChange(hw, { ...hw, staffTips: [...hw.staffTips, "A tip."] })).toBeNull();
  });
});

describe("flowOf names people", () => {
  it("fills who joins and the lead, and drops the lead's brackets when unknown", () => {
    const refund = catalogueEntry("refund_request")!;
    const above = (vars: Record<string, unknown>) => flowOf(refund, undefined, vars).nodes.find((n) => n.kind === "decision")!.detail.facts.find((f) => f.label.startsWith("Above"))!.value;
    expect(above({ lead: "Jonas" })).toBe("The guest support lead (Jonas)");
    expect(above({})).toBe("The guest support lead");
    const hw = flowOf(codePlaybook("no_hot_water")!, undefined, { onDuty: "Lena" });
    expect(hw.nodes.find((n) => n.key === "self_serve")!.outcomes.map((o) => o.label)).toContain("Asks for a person · Lena joins the group");
  });
});

describe("the flow and the trace share their keys", () => {
  const at = new Date("2026-11-27T09:00:00+01:00");
  const traced = (p: ReturnType<typeof getPlaybook> & {}, over: Partial<TraceFacts> = {}) =>
    traceOf({ playbook: p, revision: null, startedAt: at, guestText: null, guestFirst: null, severity: { current: p.defaultSeverity, raisedBy: null }, stepsHandedAt: null, skippedBy: null, escalation: null, jobs: [], suggestedTeams: [], ended: null, workedAt: null, ...over });

  it("every code playbook's trace stage stands on its flow, under the same key where the flow has that step", () => {
    for (const p of playbooks) {
      const flow = flowOf(p);
      for (const s of traced(p).stages) {
        const key = flowKeyOf(flow, s.key);
        // "confirm" needs a fixed-and-confirmed end; a playbook without one (the catch-all) has none to show.
        if (s.key === "confirm" && !flow.ends.some((e) => e.kind === "fixed_confirmed")) continue;
        expect(key, `${p.id}: trace stage ${s.key}`).not.toBeNull();
        if (s.key !== "handover" && s.key !== "confirm") expect(key, `${p.id}: ${s.key}`).toBe(s.key);
        expect([...flow.nodes.map((n) => n.key), ...flow.ends.map((e) => e.key)], `${p.id}: ${s.key}`).toContain(key);
      }
    }
  });

  it("a job's trace key is its template id on the flow", () => {
    const hw = getPlaybook("no_hot_water")!;
    const keys = traced(hw).stages.map((s) => s.key);
    expect(keys).toEqual(expect.arrayContaining(["intake", "rules", "self_serve", "fix_boiler", "precheck_next_arrival"]));
    expect(flowOf(hw).nodes.map((n) => n.key)).toEqual(expect.arrayContaining(["intake", "rules", "self_serve", "fix_boiler", "precheck_next_arrival"]));
  });
});

describe("a job that books a visit", () => {
  const wifi = getPlaybook("wifi_down")!;
  const visit = {
    who: "assignee_else_team" as const,
    minutes: 45,
    windowMinutes: 60,
    leadMinutes: 120,
    hours: { days: [1, 2, 3, 4, 5, 6], from: "08:00", to: "18:00" },
    within: "stay" as const,
    offer: 3,
    entry: "ask" as const,
    remindMinutesBefore: 60,
    guestLines: { offer: "A technician can come to swap the router. Which time suits you?", booked: "Booked: {slot}. {firstName}, a technician, will come." },
  };
  const withVisit = (v: typeof visit) => ({
    ...wifi,
    tickets: [wifi.tickets[0]!, { ...wifi.tickets[1]!, when: undefined, guestFacing: false, visit: v }],
    ends: [...(wifi.ends ?? []), "handed_to_person" as const],
  });

  it("draws its Book a visit step after the job, with its two ends", () => {
    const flow = flowOf(withVisit(visit));
    const step = flow.nodes.find((n) => n.key === "replace_router:visit")!;
    expect(step).toMatchObject({ kind: "visit", label: "Book a visit", title: "Fixie offers 3 times in the chat", lines: ["45 min · during the stay · asks before entering"] });
    expect(flow.nodes.find((n) => n.key === "replace_router")!.lines).toEqual(["*Property Management* · visit: *book a visit*"]);
    expect(flow.ends.filter((e) => e.from === "replace_router:visit").map((e) => e.label)).toEqual(["Visit done", "No time fits → a person"]);
  });

  it("is checked: 2–3 times, a visit no longer than its window, the guest's lines in roles", () => {
    expect(validatePlaybook(withVisit(visit))).toEqual([]);
    expect(validatePlaybook(withVisit({ ...visit, offer: 4 })).join(" ")).toMatch(/offer/);
    expect(validatePlaybook(withVisit({ ...visit, minutes: 90 })).join(" ")).toMatch(/no longer than the window/);
    expect(validatePlaybook(withVisit({ ...visit, guestLines: { ...visit.guestLines, offer: "A Maintenance technician can come." } })).join(" ")).toMatch(/visit\.guestLines\.offer: the guest hears roles/);
  });
});
