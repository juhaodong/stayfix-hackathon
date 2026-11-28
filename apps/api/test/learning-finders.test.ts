import { codePlaybook, codePlaybooks, type Playbook } from "@stayfix/playbook";
import { describe, expect, it } from "vitest";
import { draftChange, draftNew } from "../src/learning/drafts.js";
import { findChanges, findNewPatterns, type ClosedCase } from "../src/learning/finders.js";
import { privacyProblems, redact } from "../src/domain/privacy.js";

/** The finders on data that is not the seed. */
let n = 0;
const at = new Date("2026-11-20T18:00:00Z");
const kase = (c: Partial<ClosedCase>): ClosedCase => ({
  id: `c${++n}`,
  playbookId: "other",
  summary: "",
  openedAt: at,
  closedAt: new Date(at.getTime() + 30 * 60_000),
  guestText: "",
  staffText: "",
  guestNames: [],
  teams: ["guest_communication"],
  selfServeFailed: false,
  escalatedAt: null,
  ...c,
});
const many = (k: number, c: Partial<ClosedCase>) => Array.from({ length: k }, () => kase(c));

describe("finder 1: new playbooks", () => {
  it("four unrelated cases that share only one word are no pattern", () => {
    const cases = ["Bathroom light broken", "Window handle broken", "Chair broken", "TV remote broken"].map((summary) => kase({ summary }));
    expect(findNewPatterns(cases, codePlaybooks)).toEqual([]);
  });

  it("the hob template only when the cases show its fix; else a draft from the shared words", () => {
    const scratched = many(4, { summary: "Hob is scratched", staffText: "Sorry, we'll note it for the owner." });
    const [p] = findNewPatterns(scratched, codePlaybooks);
    expect(p).toMatchObject({ keyword: "hob", shared: ["scratched"] });
    const d = draftNew(p!);
    expect(d.playbookId).not.toBe("hob_wont_turn_on");
    expect(d.draft.title).toBe("Hob, scratched");
    expect(d.finding).toBe("In 4 of 4 cases it was solved in the chat.");

    const locked = many(4, { summary: "Hob will not turn on", staffText: "The child lock is on: hold the key symbol for 4 seconds." });
    expect(draftNew(findNewPatterns(locked, codePlaybooks)[0]!).playbookId).toBe("hob_wont_turn_on");
  });

  it("leaves out cases an existing playbook would catch now", () => {
    const known: Playbook[] = [...codePlaybooks, { ...codePlaybook("other")!, id: "hob_wont_turn_on", signals: ["hob"] }];
    expect(findNewPatterns(many(5, { summary: "Hob will not turn on" }), known)).toEqual([]);
  });
});

describe("finder 2: changes", () => {
  const hot = (c: Partial<ClosedCase>) => kase({ playbookId: "no_hot_water", ...c });

  it("a plain word needs a control group", () => {
    const failing = many(5, { playbookId: "no_hot_water", guestText: "Rattling!", selfServeFailed: true });
    expect(findChanges(failing, codePlaybooks)).toEqual([]);
    const control = Array.from({ length: 3 }, () => hot({ guestText: "It is cold", selfServeFailed: false }));
    expect(findChanges([...failing, ...control], codePlaybooks)).toMatchObject([{ playbookId: "no_hot_water", fact: "rattling", isCode: false, caseIds: failing.map((c) => c.id) }]);
  });

  it("a display code counts on its own; h2o and a12 written in lower case are words", () => {
    const code = many(4, { playbookId: "no_hot_water", guestText: "Boiler says F28", selfServeFailed: true });
    expect(findChanges(code, codePlaybooks)).toMatchObject([{ fact: "F28", isCode: true }]);
    expect(findChanges(many(4, { playbookId: "no_hot_water", guestText: "no h2o, flat a12", selfServeFailed: true }), codePlaybooks)).toEqual([]);
  });

  it("the steps not failing is no finding", () => {
    expect(findChanges(many(6, { playbookId: "no_hot_water", guestText: "Boiler says F28", selfServeFailed: false }), codePlaybooks)).toEqual([]);
  });

  it("the change names the role and the appliance from the playbook, and asks for a code only when nothing does", () => {
    const pattern = { playbookId: "wifi_down", fact: "E3", isCode: true, caseIds: ["a", "b", "c", "d"], failed: ["a", "b", "c", "d"], minutesLost: 8 };
    const wifi = codePlaybook("wifi_down")!;
    const d = draftChange(wifi, pattern);
    const role = wifi.tickets.find((t) => !t.when && t.guestFacing) ?? wifi.tickets.find((t) => !t.when)!;
    expect(d.finding).toMatch(role.team === "property_management" ? /for a technician\.$/ : /for (a colleague|someone from the local team|a cleaner)\.$/);
    const thing = wifi.selfServe?.appliance ? `the ${wifi.selfServe.appliance.replace(/_/g, " ")}` : "the display";
    expect(d.summary).toContain(`when ${thing} shows E3`);
    expect(d.draft.escalateWhen.at(-1)).toMatchObject({ kind: "guest_says", anyOf: ["E3"] });
    // Written again on a version that already has the rule, nothing is added twice.
    expect(draftChange(d.draft, pattern).draft.escalateWhen).toHaveLength(d.draft.escalateWhen.length);
  });
});

describe("privacy", () => {
  it("finds guests' names, phone numbers and emails", () => {
    expect(privacyProblems(["Call Anna on 0151 2345678", "mail anna@example.com"], ["Anna Test"])).toEqual(['a guest\'s name ("Anna")', "a phone number", "an email address"]);
    expect(privacyProblems(["Hold the key symbol for 4 seconds. Within 2 h. Code F28."], ["Anna Test"])).toEqual([]);
  });

  it("redacts what a model reads", () => {
    expect(redact("Hi, I'm Anna Test, call 0151 2345678 or anna@example.com", ["Anna Test"])).toBe("Hi, I'm the guest, call [phone] or [email]");
    // One rule with the owner portal: each part of the name, "Ms" before it, any script.
    expect(redact("Ms Tanaka said Chloé will call", ["Chloé Tanaka"])).toBe("the guest said the guest will call");
  });
});
