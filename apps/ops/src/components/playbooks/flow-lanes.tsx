import type { Lane, LaneCell, LaneWire, PlaybookLanes } from "@stayfix/playbook";
import { cn } from "@stayfix/ui/lib/utils";
import { useLayoutEffect, useRef, useState } from "react";

import { FOCUS_RING } from "@/components/shell/buttons";

/**
 * Flow B: the playbook in three lanes, Guest, Fixie and Team, time from left
 * to right. Measurements and type are the design's, off the grid where it is:
 * 12px uppercase mono kickers, 14px titles, 12px lines and wire words. The geometry too (lanes 150px tall, cells 156 × 80 in 184px columns, ends in
 * a 110px column on the right) at the design's width, and narrows with the page; below 1100px the page
 * shows flow A instead. Wires are drawn from the cells' places: down or up within a column, straight
 * along a lane, through the gap between lanes to a later column, and round the lane's outer edge when
 * cells stand in the way. Choosing a cell chooses its step (the same keys as flow A).
 */
const LABEL_W = 88;
const LANE_H = 150;
const CELL_H = 80;
const END_W = 110;
const END_GAP = 14;
const COL_GAP = 28;
const END_PITCH = 60;
const LANES: Lane[] = ["guest", "fixie", "team"];

type Box = { x: number; y: number; w: number; h: number; cx: number; cy: number };

export function FlowLanes({
  lanes,
  selected,
  onSelect,
  marks,
  changed,
}: {
  lanes: PlaybookLanes;
  selected: string | null;
  onSelect: (key: string) => void;
  marks?: Record<string, unknown>;
  changed?: Set<string>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200 + LABEL_W);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    setWidth(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);

  const canvas = Math.max(600, width - LABEL_W);
  const step = (canvas - END_W - END_GAP + COL_GAP) / lanes.columns;
  const cellW = step - COL_GAP;
  // A lane holds its ends one under another; one with more than two grows.
  const endsIn = (lane: Lane) => lanes.cells.filter((c) => c.end && c.lane === lane).length;
  const laneH = LANES.map((l) => Math.max(LANE_H, endsIn(l) * END_PITCH + 24));
  const laneTop = LANES.map((_, i) => laneH.slice(0, i).reduce((a, b) => a + b, 0));
  const height = laneTop[2]! + laneH[2]!;
  const li = (l: Lane) => LANES.indexOf(l);

  const box = (c: LaneCell): Box => {
    const top = laneTop[li(c.lane)]!;
    const mid = top + LANE_H / 2 + (laneH[li(c.lane)]! - LANE_H) / 2;
    if (c.end) {
      const n = c.slot?.n ?? 1;
      const cy = mid + ((c.slot?.i ?? 0) - (n - 1) / 2) * END_PITCH;
      const x = canvas - END_W;
      return { x, y: cy - 24, w: END_W, h: 48, cx: x + END_W / 2, cy };
    }
    const x = c.col * step;
    return { x, y: mid - CELL_H / 2, w: cellW, h: CELL_H, cx: x + cellW / 2, cy: mid };
  };
  const byId = new Map(lanes.cells.map((c) => [c.id, c]));
  const paths = route(lanes.wires, byId, box, laneTop, laneH);

  return (
    <div ref={ref} className="min-w-0">
      <div className="relative grid" style={{ gridTemplateColumns: `${LABEL_W}px ${canvas}px`, height }}>
        <div className="flex flex-col">
          {lanes.lanes.map((l, i) => (
            <div key={l.lane} className="flex items-center border-t border-border" style={{ height: laneH[i] }}>
              <span className="flex flex-col text-base font-semibold">
                {l.title}
                <span className="text-sm font-normal text-muted-foreground">{l.sub}</span>
              </span>
            </div>
          ))}
        </div>
        <div className="relative" style={{ width: canvas, height }}>
          {LANES.map((l, i) => (
            <div key={l} aria-hidden="true" className={cn("absolute inset-x-0 border-t border-border", l === "fixie" && "bg-muted/70")} style={{ top: laneTop[i], height: laneH[i] }} />
          ))}
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible" width={canvas} height={height} viewBox={`0 0 ${canvas} ${height}`}>
            <defs>
              <marker id="lane-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto">
                <path d="M0 0 L8 4 L0 8 z" className="fill-foreground/24" />
              </marker>
            </defs>
            {paths.map((p, i) => (
              <path key={i} d={p.d} fill="none" strokeWidth={1.5} className="stroke-foreground/24" strokeDasharray={p.dashed ? "3 3" : undefined} markerEnd="url(#lane-arrow)" />
            ))}
            {paths.map((p, i) =>
              p.label ? (
                <text key={`t${i}`} x={p.lx} y={p.ly} textAnchor={p.anchor} className="fill-muted-foreground stroke-background text-[12px] [paint-order:stroke]" strokeWidth={5} strokeLinejoin="round">
                  {p.label}
                </text>
              ) : null,
            )}
          </svg>
          {lanes.cells.map((c) => {
            const b = box(c);
            const isSel = selected === c.key && (c.end || primaryOf(lanes, c.key) === c.id);
            const mark = !c.end && !!marks?.[c.key] && primaryOf(lanes, c.key) === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelect(c.key)}
                aria-current={isSel ? "true" : undefined}
                className={cn(
                  "absolute flex cursor-pointer flex-col overflow-hidden border border-border bg-background text-left hover:bg-muted",
                  c.end ? "items-center justify-center rounded-full px-3 text-center text-sm !leading-[1.3] font-semibold" : "gap-[2px] rounded-xl px-3 py-2",
                  isSel && "border-foreground bg-muted",
                  changed?.has(c.key) && "border-tint-rim bg-tint",
                  FOCUS_RING,
                )}
                style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
              >
                {c.end ? (
                  c.title
                ) : (
                  <>
                    <span className="font-mono text-[12px] tracking-[.04em] text-muted-foreground uppercase">{mark ? `${c.kicker.split(" · ")[0]} · 1 suggestion` : c.kicker}</span>
                    <span className="text-sm !leading-[1.3] font-semibold">{c.title}</span>
                    {c.line && <span className="text-[12px] leading-[1.3] text-muted-foreground">{c.line}</span>}
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** The cell that stands for a step (its own id, else its first cell): the one shown chosen. */
function primaryOf(lanes: PlaybookLanes, key: string): string | undefined {
  const mine = lanes.cells.filter((c) => c.key === key && !c.end);
  return (mine.find((c) => c.id === key) ?? mine.find((c) => c.lane !== "guest") ?? mine[0])?.id;
}

type Drawn = { d: string; label: string | null; lx: number; ly: number; anchor: "start" | "middle" | "end"; dashed?: boolean };

function route(wires: LaneWire[], byId: Map<string, LaneCell>, box: (c: LaneCell) => Box, laneTop: number[], laneH: number[]): Drawn[] {
  const li = (l: Lane) => LANES.indexOf(l);
  // Wires that leave a cell's right side share it: each its own height.
  const rightOf = new Map<string, LaneWire[]>();
  const kind = (w: LaneWire) => {
    const a = byId.get(w.from)!;
    const b = byId.get(w.to)!;
    if (a.col === b.col && !b.end) return "column";
    if (a.lane === b.lane) {
      const between = [...byId.values()].some((c) => !c.end && c.lane === a.lane && c.col > a.col && c.col < (b.end ? Infinity : b.col));
      return between ? "around" : "along";
    }
    return "gap";
  };
  for (const w of wires) if (kind(w) === "along" || kind(w) === "gap") rightOf.set(w.from, [...(rightOf.get(w.from) ?? []), w]);
  const exitY = (w: LaneWire, a: Box) => {
    const all = rightOf.get(w.from) ?? [w];
    if (all.length < 2) return a.cy;
    const offsets = all.length === 2 ? [-15, 20] : all.map((_, i) => -20 + (40 * i) / (all.length - 1));
    return a.cy + offsets[all.indexOf(w)]!;
  };

  return wires.flatMap((w): Drawn[] => {
    const ca = byId.get(w.from);
    const cb = byId.get(w.to);
    if (!ca || !cb) return [];
    const a = box(ca);
    const b = box(cb);
    const k = kind(w);
    const base = { label: w.label, dashed: w.dashed };
    if (k === "column") {
      const down = li(cb.lane) > li(ca.lane);
      const y1 = down ? a.y + a.h : a.y;
      const y2 = down ? b.y - 1 : b.y + b.h + 1;
      // Across a whole lane the words stand near where the wire arrives, clear of the lane between.
      const long = Math.abs(li(cb.lane) - li(ca.lane)) > 1;
      const ly = !long ? (y1 + y2) / 2 + 5 : down ? y2 - 12 : y2 + 24;
      return [{ ...base, d: `M${a.cx} ${y1} V${y2}`, lx: a.cx + 6, ly, anchor: "start" }];
    }
    if (k === "around") {
      // Round the lane's outer edge: over the guest lane, under the others.
      const lane = li(ca.lane);
      if (lane === 0) {
        const y = laneTop[0]! + 14;
        return [{ ...base, d: `M${a.cx} ${a.y} V${y} H${b.cx} V${b.y - 1}`, lx: (a.cx + b.cx) / 2, ly: y + 5, anchor: "middle" }];
      }
      const y = laneTop[lane]! + laneH[lane]! - 10;
      // Into an end from below when it is the lowest of its lane; else from the left, past the ends above it.
      const lowest = !cb.end || (cb.slot?.i ?? 0) === (cb.slot?.n ?? 1) - 1;
      const d = lowest ? `M${a.cx} ${a.y + a.h} V${y} H${b.cx} V${b.y + b.h + 1}` : `M${a.cx} ${a.y + a.h} V${y} H${b.x - END_GAP} V${b.cy} H${b.x - 1}`;
      return [{ ...base, d, lx: (a.cx + (lowest ? b.cx : b.x - END_GAP)) / 2, ly: y - 4, anchor: "middle" }];
    }
    const y0 = exitY(w, a);
    if (k === "along" && y0 > b.y + 8 && y0 < b.y + b.h - 8) {
      // Between two cells side by side the words do not fit on the wire: above the cells, or below for a condition.
      const near = b.x - (a.x + a.w) < 60;
      const ly = !near ? y0 - 7 : w.dashed ? a.y + a.h + 18 : a.y - 6;
      return [{ ...base, d: `M${a.x + a.w} ${y0} H${b.x - 1}`, lx: (a.x + a.w + b.x) / 2, ly, anchor: "middle" }];
    }
    if (k === "gap" && w.label && ca.lane === "guest" && cb.lane === "fixie" && cb.col === ca.col + 1) {
      // A labelled wire from the guest down to Fixie's next step drops into the gap between the lanes and runs along it.
      const sx = a.x + a.w * 0.85;
      const gy = laneTop[li(cb.lane)]! - 10;
      return [{ ...base, d: `M${sx} ${a.y + a.h} V${gy} H${b.cx} V${b.y - 1}`, lx: sx + 20, ly: gy - 4, anchor: "start" }];
    }
    // Through the gap before the target: right, then up or down, then right into it.
    const gx = b.x - END_GAP;
    return [{ ...base, d: `M${a.x + a.w} ${y0} H${gx} V${b.cy} H${b.x - 1}`, lx: gx - 6, ly: (y0 + b.cy) / 2 + 5, anchor: "end" }];
  });
}
