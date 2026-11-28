import { describe, expect, it } from "vitest";

import { clampSplit, KEY_STEP, parseSplit, splitAfterKey, splitFlex, splitLimits } from "./split";

/** The two panels' split: its limits, its keys, its defaults, what a stored value is worth. */
describe("the split between the two panels", () => {
  it("keeps 440px for the left panel and 480px for the right in a wide window", () => {
    // 1440px window: the two panels have 1216px between them.
    const l = splitLimits(1216, 1440);
    expect(Math.round(l.min * 1216)).toBe(440);
    expect(Math.round((1 - l.max) * 1216)).toBe(480);
    expect(clampSplit(0.1, l)).toBe(l.min);
    expect(clampSplit(0.99, l)).toBe(l.max);
    expect(clampSplit(0.5, l)).toBe(0.5);
  });

  it("in a narrow window keeps 38% of the window for each, so both stay usable, with the even default inside", () => {
    // 1100px window: 876px for the two panels; 440 + 480 would not fit.
    const l = splitLimits(876, 1100);
    expect(Math.round(l.min * 876)).toBe(418);
    expect(Math.round((1 - l.max) * 876)).toBe(418);
    expect(l.min).toBeLessThan(0.5);
    expect(l.max).toBeGreaterThan(0.5);
  });

  it("is one point when there is no room for both minimums, and the middle before anything is measured", () => {
    const l = splitLimits(700, 1000);
    expect(l.min).toBe(l.max);
    expect(l.min).toBeCloseTo(0.5);
    expect(splitLimits(0, 1440)).toEqual({ min: 0.5, max: 0.5 });
  });

  it("a list beside a group may be as narrow as 320px", () => {
    const l = splitLimits(1216, 1440, "list");
    expect(Math.round(l.min * 1216)).toBe(320);
    expect(Math.round((1 - l.max) * 1216)).toBe(480);
  });

  it("gives each layout its own default until the person sets a share", () => {
    // Nobody dragged: two equal panels, or a list at a messenger's width beside the rest.
    expect([splitFlex("left", null), splitFlex("right", null)]).toEqual(["1 1 0px", "1 1 0px"]);
    expect([splitFlex("left", null, "list"), splitFlex("right", null, "list")]).toEqual(["0 0 clamp(360px, 28vw, 460px)", "1 1 0px"]);
    // Dragged: the share, in either layout.
    expect([splitFlex("left", 0.3, "list"), splitFlex("right", 0.3, "list")]).toEqual(["0.3 1 0px", "0.7 1 0px"]);
    expect(splitFlex("left", 0.62)).toBe("0.62 1 0px");
  });

  it("moves with the arrow keys, and to the limits with Home and End", () => {
    const l = splitLimits(1216, 1440);
    expect(splitAfterKey("ArrowLeft", 0.5, l)).toBeCloseTo(0.5 - KEY_STEP);
    expect(splitAfterKey("ArrowRight", 0.5, l)).toBeCloseTo(0.5 + KEY_STEP);
    expect(splitAfterKey("ArrowLeft", l.min, l)).toBe(l.min);
    expect(splitAfterKey("ArrowRight", l.max, l)).toBe(l.max);
    expect(splitAfterKey("Home", 0.5, l)).toBe(l.min);
    expect(splitAfterKey("End", 0.5, l)).toBe(l.max);
    expect(splitAfterKey("Enter", 0.5, l)).toBeNull();
    expect(splitAfterKey("ArrowUp", 0.5, l)).toBeNull();
  });

  it("reads a stored share and refuses anything else", () => {
    expect(parseSplit("0.6200")).toBe(0.62);
    for (const bad of [null, "", "abc", "0", "1", "1.4", "-0.2", "NaN"]) expect(parseSplit(bad)).toBeNull();
  });
});
