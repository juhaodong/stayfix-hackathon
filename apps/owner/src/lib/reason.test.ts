import { describe, expect, it } from "vitest";

import { reasonSentence } from "./api";

describe("a refusal's reason", () => {
  it("Invalid input is one fixed sentence; every reason ends with a full stop", () => {
    expect(reasonSentence("Invalid input")).toBe("Check what you entered.");
    expect(reasonSentence("You already approved this")).toBe("You already approved this.");
    expect(reasonSentence("Not yours.")).toBe("Not yours.");
  });
});
