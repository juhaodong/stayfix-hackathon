import { describe, expect, it } from "vitest";
import { catalogue, catalogueEntry, catalogueOnlyPlaybooks, codePlaybooks, getPlaybook, playbookBySignals, playbooks, validatePlaybookSet, workflowProblems, type Playbook } from "../src/index.js";

const hotWater = getPlaybook("no_hot_water")!;

describe("workflows", () => {
  it("every playbook in code and every catalogue-only one is valid as one set, hand-overs included", () => {
    expect(validatePlaybookSet([...codePlaybooks, ...catalogueOnlyPlaybooks])).toEqual([]);
  });

  it("every playbook says its group and how it can end", () => {
    for (const p of [...codePlaybooks, ...catalogueOnlyPlaybooks]) expect([p.id, !!p.group, (p.ends ?? []).length > 0]).toEqual([p.id, true, true]);
  });

  it("the catalogue lists all of them by group; the engine sees none of the catalogue-only ones", () => {
    const ids = catalogue().map((p) => p.id);
    expect(ids).toHaveLength(codePlaybooks.length + catalogueOnlyPlaybooks.length);
    expect(catalogue().map((p) => p.group)).toEqual([...catalogue().map((p) => p.group)].sort((a, b) => ["repair", "access", "money", "stay", "info", "handover", "safety", "between_stays"].indexOf(a!) - ["repair", "access", "money", "stay", "info", "handover", "safety", "between_stays"].indexOf(b!)));
    for (const p of catalogueOnlyPlaybooks) {
      expect(p.catalogueOnly).toBe(true);
      expect(playbooks.some((x) => x.id === p.id)).toBe(false);
      expect(getPlaybook(p.id)).toBeUndefined();
      expect(catalogueEntry(p.id)).toBe(p);
    }
  });

  it("their words never pull a guest's message into them: today's classification stays", () => {
    const said: [string, string | null][] = [
      ["There is no hot water and I want a refund", "no_hot_water"],
      ["Can I get my money back?", null],
      ["The door code does not work, I'm locked out", "locked_out"],
      ["How do I get in? Where is the key box?", null],
    ];
    for (const [text, before] of said) {
      const got = playbookBySignals(text)?.id ?? null;
      expect(catalogueOnlyPlaybooks.some((p) => p.id === got)).toBe(false);
      if (before) expect([text, got]).toEqual([text, before]);
    }
  });

  it("an end that cannot be reached, a hand-over to itself and a decision line with a team name are refused", () => {
    const bad: Playbook = {
      ...hotWater,
      ends: ["extended", "goes_to"],
      goesTo: [{ when: { kind: "always" }, playbookId: "no_hot_water", why: "x" }],
      decision: { by: "lead", aboveTo: "lead", dueMinutes: 60, guestLines: { waiting: "The maintenance team decides.", yes: "Yes.", no: "No." } },
    };
    expect(workflowProblems(bad)).toEqual(
      expect.arrayContaining([
        'ends: "extended" cannot be reached from what this playbook has',
        'goesTo: "no_hot_water" cannot hand over to itself',
        expect.stringMatching(/^decision\.guestLines\.waiting: the guest hears roles/),
        "decision: a lead decides already; aboveTo is for the colleague on duty",
      ]),
    );
  });

  it("hand-overs that go round in a circle are refused", () => {
    const a = { ...catalogueEntry("getting_in")!, goesTo: [{ when: { kind: "always" as const }, playbookId: "locked_out", why: "x" }] };
    const locked = { ...getPlaybook("locked_out")!, ends: [...getPlaybook("locked_out")!.ends!, "goes_to" as const], goesTo: [{ when: { kind: "always" as const }, playbookId: "getting_in", why: "y" }] };
    expect(validatePlaybookSet([a, locked]).some((e) => /round in a circle/.test(e))).toBe(true);
  });
});
