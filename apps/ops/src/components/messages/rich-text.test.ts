import { describe, expect, it } from "vitest";

import { blocksOf } from "./rich-text";

describe("a room's text", () => {
  it("makes a list of lines that begin with a dash, and keeps the words around it", () => {
    expect(blocksOf("Two things are open:\n- SF-101 waits for Tom\n- the part is ordered\nAsk me for more.")).toEqual([
      { kind: "text", text: "Two things are open:" },
      { kind: "list", ordered: false, items: ["SF-101 waits for Tom", "the part is ordered"] },
      { kind: "text", text: "Ask me for more." },
    ]);
  });

  it("takes the blank lines around a list as the list's own spacing", () => {
    expect(blocksOf("Open:\n\n* one\n* two\n\nThat is all.")).toEqual([
      { kind: "text", text: "Open:" },
      { kind: "list", ordered: false, items: ["one", "two"] },
      { kind: "text", text: "That is all." },
    ]);
  });

  it("numbers a numbered list and does not mix it with a dashed one", () => {
    expect(blocksOf("1. Unplug the router\n2. Wait 10 seconds\n- then tell me\n- or call")).toEqual([
      { kind: "list", ordered: true, items: ["Unplug the router", "Wait 10 seconds"] },
      { kind: "list", ordered: false, items: ["then tell me", "or call"] },
    ]);
  });

  it("leaves a single dashed line, a minus and plain text as they are", () => {
    expect(blocksOf("- only one")).toEqual([{ kind: "text", text: "- only one" }]);
    expect(blocksOf("It is -3 °C outside\nand 5 - 2 is 3")).toEqual([{ kind: "text", text: "It is -3 °C outside\nand 5 - 2 is 3" }]);
    expect(blocksOf("Hello\n\nWorld")).toEqual([{ kind: "text", text: "Hello\n\nWorld" }]);
    expect(blocksOf("")).toEqual([{ kind: "text", text: "" }]);
  });
});
