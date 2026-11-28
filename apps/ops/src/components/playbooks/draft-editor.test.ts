import { getPlaybook, mergePatch, validatePlaybook, type Playbook } from "@stayfix/playbook";
import { describe, expect, it } from "vitest";

import { addJob, addRule } from "./draft-editor";

/** the steps a lead adds to a draft are merge patches the api's checks accept. */
describe("adding a step to a draft", () => {
  const wifi = getPlaybook("wifi_down")!;

  it("a rule: a 'the guest says' rule after the others, chosen by its key on the flow", () => {
    const x = addRule(wifi);
    const next = mergePatch(wifi, x.patch) as Playbook;
    expect(next.escalateWhen.length).toBe(wifi.escalateWhen.length + 1);
    expect(next.escalateWhen.at(-1)).toMatchObject({ kind: "guest_says" });
    const rules = wifi.escalateWhen.filter((c) => c.kind === "guest_says").length;
    expect(x.key).toBe(rules === 0 ? "rules" : `rules:${rules}`);
    expect(validatePlaybook(next)).toEqual([]);
  });

  it("a job: the playbook's team and scope, a new id, valid as it is", () => {
    const x = addJob(wifi);
    const next = mergePatch(wifi, x.patch) as Playbook;
    expect(next.tickets.map((t) => t.id)).toContain(x.key);
    expect(validatePlaybook(next)).toEqual([]);
  });

  it("an array is sent whole and replaces; a removed key goes as null", () => {
    const next = mergePatch(wifi, { staffTips: ["Only this"], selfServe: { summary: null } }) as Playbook;
    expect(next.staffTips).toEqual(["Only this"]);
    expect(next.selfServe && "summary" in next.selfServe).toBe(false);
  });
});
