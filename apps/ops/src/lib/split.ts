/**
 * How the two panels share the room between them: the left panel's share, 0 to 1. Pure, so
 * the limits can be tested without a browser.
 *
 * Two layouts, chosen by the page (`PanelCard`'s `split`):
 * - `even`: two equal panels until the person drags the separator (a page beside a case);
 * - `list`: the left panel is a list at a messenger's width until dragged, the right takes the rest
 *   (a list of groups beside the open group);
 * - `board`: two equal panels, each at least 520px, remembered apart from `even` (the Board's columns beside a case).
 */
export type SplitLayout = "even" | "list" | "board";

export const SPLIT_LAYOUTS: Record<
  SplitLayout,
  {
    /** What each panel keeps at least, in px; in a narrow window `MIN_SHARE_OF_WINDOW` of the window each. */
    minLeft: number;
    minRight: number;
    /** The panels' `flex` before anyone dragged: the default, in CSS, so the first paint has it. */
    left: string;
    right: string;
  }
> = {
  even: { minLeft: 440, minRight: 480, left: "1 1 0px", right: "1 1 0px" },
  list: { minLeft: 320, minRight: 480, left: "0 0 clamp(360px, 28vw, 460px)", right: "1 1 0px" },
  board: { minLeft: 520, minRight: 520, left: "1 1 0px", right: "1 1 0px" },
};

/** In a window too narrow for both minimums, each panel keeps this share of the window, so both stay usable. */
export const MIN_SHARE_OF_WINDOW = 0.38;

/** A step of the arrow keys, as a share. */
export const KEY_STEP = 0.02;

/**
 * The lowest and highest share the left panel may take when the two panels have `room` px between
 * them in a window `windowWidth` px wide. The same limits the panels' CSS minimum widths give
 * (`min(<minLeft>px, 38vw)` and `min(<minRight>px, 38vw)`), so a stored split never draws differently
 * from what the separator says.
 */
export function splitLimits(room: number, windowWidth: number, layout: SplitLayout = "even"): { min: number; max: number } {
  if (!(room > 0)) return { min: 0.5, max: 0.5 };
  const left = Math.min(SPLIT_LAYOUTS[layout].minLeft, windowWidth * MIN_SHARE_OF_WINDOW);
  const right = Math.min(SPLIT_LAYOUTS[layout].minRight, windowWidth * MIN_SHARE_OF_WINDOW);
  // Too little room for both minimums: one point, in the middle of what is left.
  if (left + right >= room) {
    const only = left / (left + right);
    return { min: only, max: only };
  }
  return { min: left / room, max: (room - right) / room };
}

export function clampSplit(share: number, limits: { min: number; max: number }): number {
  return Math.min(limits.max, Math.max(limits.min, share));
}

/** What a stored value is worth: a share strictly between 0 and 1, else nothing. */
export function parseSplit(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0.05 && n < 0.95 ? n : null;
}

/** Where a key moves the separator, or null when the key is not one of its keys. */
export function splitAfterKey(key: string, share: number, limits: { min: number; max: number }): number | null {
  if (key === "ArrowLeft") return clampSplit(share - KEY_STEP, limits);
  if (key === "ArrowRight") return clampSplit(share + KEY_STEP, limits);
  if (key === "Home") return limits.min;
  if (key === "End") return limits.max;
  return null;
}

/**
 * A panel's `flex` while both are shown: its share once the person set one, else the layout's own
 * default. Its least width comes from CSS (`SPLIT_MIN` in `components/shell/split.tsx`).
 */
export function splitFlex(name: "left" | "right", share: number | null, layout: SplitLayout = "even"): string {
  if (share === null) return SPLIT_LAYOUTS[layout][name];
  return `${name === "left" ? share : 1 - share} 1 0px`;
}
