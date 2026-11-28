import { PlaybookProgress } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";
import { getPlaybook, matchedWords, severityLine, traceOf, type TraceFacts } from "../src/index.js";

const hotWater = getPlaybook("no_hot_water")!;
const at = (hhmm: string) => new Date(`2026-11-27T${hhmm}:00+01:00`);
const facts = (over: Partial<TraceFacts> = {}): TraceFacts => ({
  playbook: hotWater,
  revision: null,
  startedAt: at("08:58"),
  guestText: "No hot water since this morning, cold shower",
  vars: { unit: { code: "BER-MIT-101" } },
  guestFirst: "Mei",
  severity: { current: "high", raisedBy: null },
  stepsHandedAt: null,
  skippedBy: null,
  escalation: null,
  jobs: [],
  suggestedTeams: [],
  ended: null,
  workedAt: null,
  ...over,
});
const stage = (t: ReturnType<typeof traceOf>, kind: string) => t.stages.find((s) => s.kind === kind)!;

describe("traceOf", () => {
  it("fits the CaseView contract exactly", () => {
    expect(() => PlaybookProgress.parse(traceOf(facts()))).not.toThrow();
  });

  it("a new case: Fixie asks now, the rest waits; jobs say when they open", () => {
    const t = traceOf(facts());
    expect(stage(t, "intake").state).toBe("now");
    expect(stage(t, "handover")).toMatchObject({ state: "todo" });
    expect(t.jobs.find((j) => j.templateId === "precheck_next_arrival")).toMatchObject({ opened: false, whyNot: "only when next guest arrives within 48h" });
    expect(t.jobs.find((j) => j.templateId === "fix_boiler")).toMatchObject({ opened: false, whyNot: "opens when the case is handed over", title: "No hot water at BER-MIT-101" });
    expect(t.matchedOn).toEqual(["no hot water", "cold shower"]);
  });

  it("the steps did not help: the playbook's rounds beside the guest's tries, every rule that fired", () => {
    const t = traceOf(
      facts({
        stepsHandedAt: at("09:00"),
        escalation: { at: at("09:05"), firedRules: ["self-serve steps did not help", "guest asked for a person"], opened: ["SF-1"], skipped: [], selfHelp: { outcome: "still_not_working", tries: 2, rounds: 1, skippedBy: null } },
        jobs: [{ templateId: "fix_boiler", key: "SF-1", status: "acknowledged", createdAt: at("09:05"), doneAt: null }],
      }),
    );
    expect(stage(t, "self_serve")).toMatchObject({ state: "done", detail: "1 round in the playbook; Mei tried twice · did not help." });
    expect(stage(t, "handover")).toMatchObject({ state: "done", detail: "Self-serve steps did not help · Guest asked for a person" });
    expect(t.stages.find((s) => s.key === "fix_boiler")).toMatchObject({ state: "now", detail: "SF-1 · open" });
  });

  it("it worked: no hand-over needed, confirmed", () => {
    const t = traceOf(facts({ stepsHandedAt: at("09:00"), workedAt: at("09:10"), ended: { at: at("09:10"), how: "confirmed" } }));
    expect(stage(t, "self_serve")).toMatchObject({ state: "done", detail: "1 round in the playbook · it worked." });
    expect(stage(t, "handover")).toMatchObject({ state: "skipped", detail: "Not needed: it worked." });
    expect(stage(t, "confirm")).toMatchObject({ state: "done", detail: "Mei said it works." });
  });

  it("says how the severity got where it is", () => {
    expect(severityLine("medium", "critical", "late")).toBe("Normal, raised to Urgent (late)");
    expect(severityLine("high", "high", null)).toBe("High");
    expect(matchedWords(hotWater, null)).toEqual([]);
  });
});
