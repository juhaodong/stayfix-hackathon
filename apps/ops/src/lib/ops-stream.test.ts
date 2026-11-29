import { describe, expect, it } from "vitest";
import { staleStream } from "./ops-stream";

describe("staleStream", () => {
  it("the stream's process is not the one the api answers from: stale", () => {
    expect(staleStream("boot-old", "boot-new")).toBe(true);
  });
  it("the same process, or either one not known yet: not stale", () => {
    expect(staleStream("boot-a", "boot-a")).toBe(false);
    expect(staleStream(null, "boot-a")).toBe(false);
    expect(staleStream("boot-a", null)).toBe(false);
  });
});
