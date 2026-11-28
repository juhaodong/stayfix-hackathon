import { afterEach, describe, expect, it } from "vitest";
import {
  catalogueEntry,
  catalogueOnlyProblem,
  codePlaybook,
  codePlaybooks,
  diffPlaybooks,
  getPlaybook,
  handoverProblems,
  isLearned,
  parsePlaybook,
  playbookChapters,
  playbookFor,
  playbooks,
  resetLearnedPlaybooks,
  setLearnedPlaybooks,
  validatePlaybook,
  validatePlaybookSet,
  type Playbook,
} from "../src/index.js";

const hotWater = codePlaybook("no_hot_water")!;
const hob: Playbook = {
  ...codePlaybook("other")!,
  id: "hob_wont_turn_on",
  title: "Hob will not turn on",
  signals: ["hob"],
  tickets: [{ id: "fix_hob", team: "property_management", title: "Hob at {unit.code}", description: "Check the hob.", priority: "p2", slaMinutes: 240, scope: "reservation", guestFacing: true }],
};
const f28: Playbook = {
  ...hotWater,
  escalateWhen: [...hotWater.escalateWhen, { kind: "guest_says", anyOf: ["F28"] }],
};

afterEach(() => resetLearnedPlaybooks());

describe("registry", () => {
  it("starts with the fourteen playbooks in code", () => {
    expect(playbooks.map((p) => p.id)).toEqual(codePlaybooks.map((p) => p.id));
    expect(playbooks).toHaveLength(14);
    expect(isLearned("no_hot_water")).toBe(false);
  });

  it("replaces a playbook by id and adds new ones before the fallback", () => {
    const before = playbooks; // what every caller imported
    setLearnedPlaybooks([f28, hob]);
    expect(playbooks).toBe(before);
    expect(getPlaybook("no_hot_water")).toBe(f28);
    expect(playbookFor("no_hot_water")).toBe(f28);
    expect(getPlaybook("hob_wont_turn_on")).toBe(hob);
    expect(playbooks).toHaveLength(15);
    expect(playbooks.at(-1)!.id).toBe("other");
    expect(playbooks.at(-2)!.id).toBe("hob_wont_turn_on");
    expect(isLearned("no_hot_water")).toBe(true);
    expect(codePlaybook("no_hot_water")).toBe(hotWater);
  });

  it("a new call replaces the learned set; reset is back to the code", () => {
    setLearnedPlaybooks([f28, hob]);
    setLearnedPlaybooks([hob]);
    expect(getPlaybook("no_hot_water")).toBe(hotWater);
    resetLearnedPlaybooks();
    expect(getPlaybook("hob_wont_turn_on")).toBeUndefined();
    expect(playbookFor("hob_wont_turn_on").id).toBe("other");
    expect(playbooks.map((p) => p.id)).toEqual(codePlaybooks.map((p) => p.id));
  });
});

describe("validatePlaybook", () => {
  it("passes every playbook in code", () => {
    expect(validatePlaybookSet(codePlaybooks)).toEqual([]);
  });

  it("refuses a set with the same id twice", () => {
    expect(validatePlaybookSet([hotWater, hotWater])).toContain('the playbook id "no_hot_water" is used twice');
  });

  it("refuses unknown condition kinds and teams", () => {
    expect(validatePlaybook({ ...hotWater, escalateWhen: [{ kind: "full_moon" }] }).join()).toMatch(/escalateWhen/);
    expect(validatePlaybook({ ...hotWater, tickets: [{ ...hotWater.tickets[0], team: "plumbers" }] }).join()).toMatch(/tickets\.0\.team/);
    expect(validatePlaybook({ id: "x" }).length).toBeGreaterThan(0);
  });

  it("refuses duplicate ticket ids, escalation-only facts in `when`, two guest-facing core tickets", () => {
    const fix = hotWater.tickets[0]!;
    expect(validatePlaybook({ ...hotWater, tickets: [fix, fix] })).toContain('tickets: the id "fix_boiler" is used twice');
    expect(validatePlaybook({ ...hotWater, tickets: [{ ...fix, when: { kind: "self_serve_failed" } }] }).join()).toMatch(/only exists at escalation time/);
    expect(validatePlaybook({ ...hotWater, tickets: [fix, { ...fix, id: "fix_again" }] })).toContain("tickets: more than one guest-facing ticket opens on escalation");
  });

  it("refuses team names in what the guest hears", () => {
    expect(validatePlaybook({ ...hotWater, guestComms: { ...hotWater.guestComms, escalated: "Maintenance is on it." } }).join()).toMatch(/roles, never team names/);
  });

  it("is strict: unknown keys are refused, and what it returns is the parsed value", () => {
    expect(validatePlaybook({ ...hotWater, guestComms: { ...hotWater.guestComms, sneaky: "Maintenance is on it." } }).join()).toMatch(/guestComms/);
    expect(validatePlaybook({ ...hotWater, extra: 1 }).join()).toMatch(/extra/);
    const parsed = parsePlaybook({ ...hotWater, title: "  No hot water  " });
    expect(parsed.ok && parsed.playbook.title).toBe("No hot water");
    expect(parsed.playbook).not.toBe(hotWater);
  });

  it("has limits on texts and numbers", () => {
    const fix = hotWater.tickets[0]!;
    expect(validatePlaybook({ ...hotWater, title: "x".repeat(300) }).join()).toMatch(/^title:/);
    expect(validatePlaybook({ ...hotWater, tickets: [{ ...fix, title: "x".repeat(256) }, hotWater.tickets[1]] }).join()).toMatch(/tickets\.0\.title/);
    expect(validatePlaybook({ ...hotWater, tickets: [{ ...fix, slaMinutes: 9e15 }, hotWater.tickets[1]] }).join()).toMatch(/slaMinutes/);
    expect(validatePlaybook({ ...hotWater, staffTips: ["x".repeat(301)] }).join()).toMatch(/staffTips/);
  });

  it("keeps the reserved handover step id out of the templates", () => {
    expect(validatePlaybook({ ...hob, tickets: [{ ...hob.tickets[0]!, id: "guest_asked_for_person" }] }).join()).toMatch(/reserved/);
  });

  it("checks for team names in the questions and steps the concierge says too", () => {
    expect(validatePlaybook({ ...hotWater, intake: [{ key: "x", question: "Shall I call maintenance?", required: false }] }).join()).toMatch(/intake\.x/);
    expect(validatePlaybook({ ...hotWater, selfServe: { ...hotWater.selfServe!, fallbackSteps: ["Wait for the local team."] } }).join()).toMatch(/fallbackSteps\.0/);
  });

  it("refuses a change that drops or renames a ticket template id of the base", () => {
    const renamed = { ...hotWater, tickets: hotWater.tickets.map((t) => (t.id === "fix_boiler" ? { ...t, id: "repair_boiler" } : t)) };
    expect(validatePlaybook(renamed, { base: [hotWater] })).toEqual(['tickets: "fix_boiler" is gone; old cases have tickets with this step, keep its id']);
    expect(validatePlaybook(f28, { base: [hotWater] })).toEqual([]);
    // A base with another id is not this playbook's history.
    expect(validatePlaybook(hob, { base: [hotWater] })).toEqual([]);
  });
});

describe("chapters and changes", () => {
  it("reads a playbook as chapters of lines", () => {
    const ch = playbookChapters(hotWater);
    expect(ch.map((c) => c.chapter)).toEqual(["Fixie asks first", "The guest tries", "People take over when", "Work that opens", "Documents Fixie writes", "Do not miss"]);
    expect(ch[0]!.lines[0]).toBe("Since when is the water cold?");
    expect(ch[3]!.lines).toEqual([
      "Property Management: No hot water at the apartment, within 2 h.",
      "Property Management: Check hot water before next arrival at the apartment, within 1 day, when next guest arrives within 48h.",
    ]);
  });

  it("lists the documents Fixie writes from the playbook itself", () => {
    const docs = (p: Playbook) => playbookChapters(p).find((c) => c.chapter === "Documents Fixie writes")!.lines;
    expect(docs(hotWater)).toEqual([
      "A repair order for Property Management when they take the work.",
      "An incident report for the owner when the case closes.",
      "A warranty claim if the boiler was serviced in the last 6 months.",
    ]);
    expect(docs(codePlaybook("lift_out_of_order")!)).toContain("A notice to every guest in the building.");
    expect(docs(codePlaybook("other")!)).toEqual(["An incident report for the owner when the case closes."]);
    const insured = { ...hob, tickets: [{ ...hob.tickets[0]!, insuranceNotice: { title: "Water damage", why: "Water came through the ceiling." } }] } as Playbook;
    expect(docs(insured)).toContain("An insurance notice.");
    expect(validatePlaybook(insured)).toEqual([]);
    expect(validatePlaybook({ ...insured, tickets: [{ ...hob.tickets[0]!, insuranceNotice: true }] }).join()).toMatch(/insuranceNotice/);
  });

  it("says an escalation rule in its own words when it has them", () => {
    const withLine: Playbook = { ...hotWater, escalateWhen: [...hotWater.escalateWhen, { kind: "guest_says", anyOf: ["F28"], line: "The boiler shows F28. Send a technician straight away." }] };
    expect(playbookChapters(withLine)[2]!.lines.at(-1)).toBe("The boiler shows F28. Send a technician straight away.");
    expect(validatePlaybook(withLine)).toEqual([]);
  });

  it("marks lines added and removed per chapter", () => {
    const changed = { ...f28, staffTips: f28.staffTips.slice(1) };
    expect(diffPlaybooks(hotWater, changed)).toEqual([
      { chapter: "People take over when", added: ["Guest mentioned: F28"], removed: [] },
      { chapter: "Do not miss", added: [], removed: [hotWater.staffTips[0]] },
    ]);
    // A new playbook: every line is new.
    expect(diffPlaybooks(undefined, hob).every((c) => c.removed.length === 0)).toBe(true);
    expect(diffPlaybooks(undefined, hob).find((c) => c.chapter === "Work that opens")!.added).toEqual(["Property Management: Hob at the apartment, within 4 h."]);
  });
});

describe("a revision and the due time before the next arrival", () => {
  it("keeps the code's dueBeforeNextArrivalMinutes when a revision has none", () => {
    const code = codePlaybook("no_hot_water")!;
    const stripped = { ...code, tickets: code.tickets.map(({ dueBeforeNextArrivalMinutes: _drop, ...t }) => t) };
    setLearnedPlaybooks([stripped]);
    expect(getPlaybook("no_hot_water")!.tickets.find((t) => t.id === "precheck_next_arrival")!.dueBeforeNextArrivalMinutes).toBe(120);
    // A revision's own value wins.
    setLearnedPlaybooks([{ ...code, tickets: code.tickets.map((t) => (t.id === "precheck_next_arrival" ? { ...t, dueBeforeNextArrivalMinutes: 60 } : t)) }]);
    expect(getPlaybook("no_hot_water")!.tickets.find((t) => t.id === "precheck_next_arrival")!.dueBeforeNextArrivalMinutes).toBe(60);
  });
});

describe("catalogue-only workflows never enter the engine", () => {
  it("a published revision marked catalogue-only, or taking a catalogue-only id, is left out", () => {
    const gettingIn = catalogueEntry("getting_in")!;
    const marked = { ...codePlaybook("wifi_down")!, id: "wifi_learned", catalogueOnly: true };
    setLearnedPlaybooks([{ ...gettingIn, catalogueOnly: undefined }, marked]);
    try {
      expect(getPlaybook("getting_in")).toBeUndefined();
      expect(getPlaybook("wifi_learned")).toBeUndefined();
      expect(playbooks.some((p) => p.id === "getting_in" || p.catalogueOnly)).toBe(false);
      expect(catalogueOnlyProblem({ id: "getting_in" })).toMatch(/catalogue-only/);
      expect(catalogueOnlyProblem({ id: "x", catalogueOnly: true })).toMatch(/cannot be published/);
      expect(catalogueOnlyProblem({ id: "wifi_down" })).toBeNull();
    } finally {
      resetLearnedPlaybooks();
    }
  });
});

describe("hand-overs", () => {
  const p = (id: string, to: string[]) => ({ id, goesTo: to.map((playbookId) => ({ when: { kind: "self_serve_failed" as const }, playbookId, why: "x" })) });
  it("two hand-overs that meet further on are not a circle; a real one is", () => {
    expect(handoverProblems([p("a", ["b", "c"]), p("b", ["d"]), p("c", ["d"]), p("d", [])])).toEqual([]);
    expect(handoverProblems([p("a", ["b"]), p("b", ["a"])])).toEqual(["a: its hand-overs go round in a circle", "b: its hand-overs go round in a circle"]);
    expect(handoverProblems([p("a", ["zz"])])).toEqual(['a: goesTo "zz" is not a playbook']);
  });
});
