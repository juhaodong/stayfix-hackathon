import { describe, expect, it } from "vitest";

import { actKey, endAct } from "@/components/ticket/commands";
import { reasonSentence } from "./api";

/** a refusal's reason is one sentence, and an act keeps its key until it is answered. */
describe("a refusal's reason", () => {
  it("Invalid input is one fixed sentence; every reason ends with a full stop", () => {
    expect(reasonSentence("Invalid input")).toBe("Check what you entered.");
    expect(reasonSentence("Invalid input: expected number, received string")).toBe("Check what you entered.");
    expect(reasonSentence("This case is already closed")).toBe("This case is already closed.");
    expect(reasonSentence("You already approved this.")).toBe("You already approved this.");
    expect(reasonSentence("  ")).toBe("Check what you entered.");
  });
});

describe("the key of a command", () => {
  const add = { kind: "create", body: { title: "Fix the lamp", team: "property_management", scope: "case", caseId: "c1" } } as never;
  it("is the same for the same act until it is answered, another act has another", () => {
    const a = actKey(add);
    expect(actKey(add)).toBe(a);
    expect(actKey({ ...(add as object), body: { ...(add as { body: object }).body, title: "Other" } } as never)).not.toBe(a);
    endAct(add);
    expect(actKey(add)).not.toBe(a);
    endAct(add);
  });
});
