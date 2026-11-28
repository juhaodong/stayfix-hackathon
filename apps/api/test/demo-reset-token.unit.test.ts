import { describe, expect, it } from "vitest";
import { resetAllowed } from "../src/seed/demo.controller.js";

describe("demo reset header", () => {
  it("accepts 1 only while no token is set", () => {
    expect(resetAllowed("1", undefined)).toBe(true);
    expect(resetAllowed(undefined, undefined)).toBe(false);
    expect(resetAllowed("yes", undefined)).toBe(false);
  });

  it("needs the exact token once one is set", () => {
    const token = "4f1c9a7e2b";
    expect(resetAllowed(token, token)).toBe(true);
    expect(resetAllowed("1", token)).toBe(false);
    expect(resetAllowed(undefined, token)).toBe(false);
    expect(resetAllowed(`${token}x`, token)).toBe(false);
    expect(resetAllowed(token.slice(1), token)).toBe(false);
  });

  it("a colleague signed in to the console needs no token; an owner or a call without a person still does", () => {
    const token = "4f1c9a7e2b";
    expect(resetAllowed(undefined, token, { type: "staff", staffId: "lena", name: "Lena" })).toBe(true);
    expect(resetAllowed(undefined, token, { type: "owner", ownerId: "o1", name: "Owner" })).toBe(false);
    expect(resetAllowed(undefined, token, { type: "system" })).toBe(false);
    expect(resetAllowed(token, token, { type: "system" })).toBe(true);
  });
});
