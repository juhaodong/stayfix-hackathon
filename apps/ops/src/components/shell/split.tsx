import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";

import { ME } from "@/lib/api";
import { clampSplit, parseSplit, splitAfterKey, splitFlex, splitLimits, type SplitLayout } from "@/lib/split";

/**
 * The split between the two panels: the left panel's share of the room they have together,
 * per layout (`lib/split.ts`: `even`, `list`), or nothing while nobody has dragged it (the layout's
 * own default then). Kept outside the components, so both panels and the separator between them read
 * one value; read from the browser's storage on first use, before the first render, so nothing
 * jumps. Per person in this browser: a convenience, never needed for the console to work. `ME` is
 * the person for the page's whole life: switching persona reloads the page (`switchPersona`).
 */
const key = (layout: SplitLayout) => `stayfix-ops-split:${ME.id}${layout === "even" ? "" : `:${layout}`}`;

const shares = new Map<SplitLayout, number | null>();
const listeners = new Set<() => void>();

function read(layout: SplitLayout): number | null {
  if (!shares.has(layout)) {
    let stored: number | null = null;
    try {
      stored = parseSplit(localStorage.getItem(key(layout)));
    } catch {
      // blocked: the default
    }
    shares.set(layout, stored);
  }
  return shares.get(layout) ?? null;
}
function setShare(layout: SplitLayout, next: number | null) {
  if (read(layout) === next) return;
  shares.set(layout, next);
  listeners.forEach((l) => l());
}
/** The split is set for good: kept for the next visit (`null`: back to the default, and forgotten). */
function commit(layout: SplitLayout, next: number | null) {
  setShare(layout, next);
  try {
    if (next === null) localStorage.removeItem(key(layout));
    else localStorage.setItem(key(layout), next.toFixed(4));
  } catch {
    // blocked or full: the split still works for this visit
  }
}

/** The share the person set for this layout, or null: nobody dragged it, the layout's default stands. */
export function useSplitShare(layout: SplitLayout = "even"): number | null {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => read(layout),
  );
}

/** The id of the panel the separator sizes (the left one), for its `aria-controls`. */
export const SPLIT_PANEL_ID = "panel-left";

/** A panel's size while both are shown: its share of the room, or the layout's default. */
export const splitStyle = (name: "left" | "right", share: number | null, layout: SplitLayout = "even"): CSSProperties => ({ flex: splitFlex(name, share, layout) });

/**
 * The panels' least widths, in CSS, so a stored split is right on the first paint (`lib/split.ts` has
 * the same numbers, for the separator's limits).
 */
export const SPLIT_MIN: Record<SplitLayout, { left: string; right: string }> = {
  even: { left: "min-w-[min(440px,38vw)]", right: "min-w-[min(480px,38vw)]" },
  list: { left: "min-w-[min(320px,38vw)]", right: "min-w-[min(480px,38vw)]" },
  board: { left: "min-w-[min(520px,38vw)]", right: "min-w-[min(520px,38vw)]" },
};

/**
 * The separator between the two panels: the 12px gap itself (it stands in the gap through its
 * negative margins, between the left panel before it and the right panel after it). It is dragged,
 * moved with the arrow keys (Home and End go to the limits) and put back with a double click. A thin
 * line shows on hover, while it is dragged and when it has focus.
 */
export function SplitHandle({ layout = "even" }: { layout?: SplitLayout }) {
  const share = useSplitShare(layout);
  const ref = useRef<HTMLDivElement>(null);
  // The room the two panels have, the left one's part of it and the window's width: what the limits
  // and the value on screen are made of.
  const [box, setBox] = useState({ room: 0, left: 0, window: typeof window === "undefined" ? 0 : window.innerWidth });
  const [dragging, setDragging] = useState(false);

  const measure = useCallback(() => {
    const left = ref.current?.previousElementSibling;
    const right = ref.current?.nextElementSibling;
    if (!left || !right) return null;
    const l = left.getBoundingClientRect();
    const r = right.getBoundingClientRect();
    const next = { room: l.width + r.width, left: l.width, window: window.innerWidth, leftEdge: l.left };
    setBox((old) => (old.room === next.room && old.left === next.left && old.window === next.window ? old : { room: next.room, left: next.left, window: next.window }));
    return next;
  }, []);
  // Measured when it appears, when the window changes and whenever the split does.
  useLayoutEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure, share, layout]);

  const limits = splitLimits(box.room, box.window, layout);
  // What is on screen: the panels' real widths (the default is CSS; a stored share is held inside the limits by the least widths).
  const shown = box.room ? box.left / box.room : (share ?? 0.5);

  // Where the pointer took the handle, from the left panel's right edge.
  const grab = useRef<{ offset: number; leftEdge: number; room: number; limits: { min: number; max: number } } | null>(null);
  const latest = useRef(shown);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const m = measure();
    if (!m) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { offset: e.clientX - (m.leftEdge + m.left), leftEdge: m.leftEdge, room: m.room, limits: splitLimits(m.room, m.window, layout) };
    latest.current = m.left / m.room;
    setDragging(true);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (!g) return;
    latest.current = clampSplit((e.clientX - g.offset - g.leftEdge) / g.room, g.limits);
    setShare(layout, latest.current);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!grab.current) return;
    grab.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    commit(layout, latest.current);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = splitAfterKey(e.key, clampSplit(shown, limits), limits);
    if (next === null) return;
    e.preventDefault();
    commit(layout, next);
  };

  // While it is dragged the whole window shows the resize cursor and selects nothing.
  useLayoutEffect(() => {
    if (!dragging) return;
    const { cursor, userSelect } = document.body.style;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = cursor;
      document.body.style.userSelect = userSelect;
    };
  }, [dragging]);

  const pct = (n: number) => Math.round(n * 100);
  return (
    <div
      ref={ref}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-controls={SPLIT_PANEL_ID}
      aria-label="Resize the two panels"
      aria-valuenow={pct(shown)}
      aria-valuemin={pct(limits.min)}
      aria-valuemax={pct(limits.max)}
      aria-valuetext={`The left panel takes ${pct(shown)}%`}
      title="Drag to resize. Double-click to reset."
      data-dragging={dragging || undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={() => commit(layout, null)}
      onKeyDown={onKey}
      className="group relative z-10 -mx-3 w-3 shrink-0 cursor-col-resize touch-none outline-none"
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-6 left-1/2 w-[2px] -translate-x-1/2 rounded-full bg-transparent transition-colors group-hover:bg-foreground/25 group-focus-visible:bg-primary group-data-[dragging]:bg-primary motion-reduce:transition-none"
      />
    </div>
  );
}
