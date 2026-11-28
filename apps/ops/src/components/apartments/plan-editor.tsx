import { findRooms, pointInPolygon, toSegment, type FloorShapes, type PlanFloor, type PlanFurniture, type PlanOpening, type PlanUnderlay, type PlanWall, type Point } from "@stayfix/contracts";
import { Furniture, Opening, S, Symbol as FurnitureSymbol } from "@stayfix/ui/compound/floor-plan";
import { CloseIcon, CursorIcon, ImageIcon, RotateLeftIcon, RotateRightIcon, UndoIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { FOCUS_RING } from "@/components/shell/buttons";
import { ApiError } from "@/lib/api";

import { Btn, FilledBtn } from "./detail-ui";
import { chainWalls, END_SNAP, floorSize, forSaving, insidePoint, newId, OUTER, INNER, outerCentreLine, PALETTE, placeOpening, slideOpening, snap, snapFurniture, snapWallPoint, turn, unnamedAreas, withoutWall, type OpeningType } from "./plan-editor-model";

/**
 * The floor plan's drawing editor (Plan tab → Drawing): a slim tool
 * strip on the plan's left (select; outer and inner walls; door, entrance, opening, window; furniture;
 * the tracing underlay; undo), the drawing itself, popovers for what is chosen, and a footer with the
 * rooms and how the tool works. Walls snap to 10 cm and to each other; doors and windows sit on walls;
 * furniture stands against them. What walls and doors close is a room (`findRooms`, live): a new one
 * asks for its name. Every change saves the whole drawing a moment later (`PUT /floors/:id/shapes`);
 * someone else's save in between answers 409 and nothing is overwritten.
 */

type Tool = "select" | "wall_o" | "wall_i" | OpeningType | "furn";
type Selection = { kind: "wall" | "opening" | "furniture"; id: string } | { kind: "room"; id: string } | null;
type Chain = { kind: "outer" | "inner"; points: Point[]; ids: string[] } | null;
type Drag =
  | { kind: "move"; id: string; dx: number; dy: number; moved?: boolean }
  | { kind: "resize"; id: string; corner: [0 | 1, 0 | 1]; start: PlanFurniture }
  | { kind: "slide"; id: string }
  | null;
type Prompt = { key: string; area: number; label: Point } | null;
type SaveState = { kind: "saved" } | { kind: "saving" } | { kind: "waiting" } | { kind: "failed"; message: string } | { kind: "conflict"; message: string };

export type EditorFloor = PlanFloor & { underlay: PlanUnderlay | null };
export type EditorCommands = {
  /** Answers the floor as stored; throws `ApiError` (409 when someone else saved since `updatedAt`). */
  putShapes: (floorId: string, shapes: FloorShapes, updatedAt: string) => Promise<PlanFloor>;
  putUnderlay: (floorId: string, body: { dataUrl: string; pxPerM: number; offset: Point }) => Promise<PlanUnderlay>;
  deleteUnderlay: (floorId: string) => Promise<void>;
  /** The underlay's image for an `<img>` (it sends no headers). */
  underlayUrl: (floorId: string, attachmentId: string) => string;
  /** Read the floor again (after a 409). */
  reload: () => void;
};

const TOOLS: ({ id: Tool; label: string } | "|")[] = [
  { id: "select", label: "Select and move" },
  "|",
  { id: "wall_o", label: "Outer wall" },
  { id: "wall_i", label: "Inner wall" },
  { id: "door", label: "Door" },
  { id: "entrance", label: "Entrance door" },
  { id: "opening", label: "Opening, no door" },
  { id: "window", label: "Window" },
  "|",
  { id: "furn", label: "Furniture" },
];

const HINT: Record<Tool, ReactNode> = {
  select: "Click a wall, door or piece of furniture to change it · drag furniture to move it · ⌫ deletes",
  wall_o: "Outer wall · click its inside corners, back to the first to close it · double-click ends · ⇧ any angle",
  wall_i: "Inner wall · click to turn, double-click to end · ⇧ any angle · snaps to wall ends, 10 cm",
  door: "Door · click on a wall, on the side it opens to",
  entrance: "Entrance door · click on an outer wall · one per floor",
  opening: "Opening, no door · click on a wall (an open kitchen, an archway)",
  window: "Window · click on an outer wall",
  furn: "Pick a piece, then click where it goes · snaps to the grid and the inside of walls",
};

const m2 = (a: number) => `${a.toFixed(1)} m²`;
const len = (w: PlanWall) => Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
const near = (a: Point, b: Point, d: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) < d;

/** A tool's picture: the design's palette symbols (walls, doors, windows), furniture from the plan's own symbols. */
function ToolGlyph({ tool }: { tool: Tool | "underlay" }) {
  const wall = "var(--color-foreground)";
  if (tool === "select") return <CursorIcon />;
  if (tool === "underlay") return <ImageIcon />;
  if (tool === "furn")
    return (
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden="true">
        <g transform="translate(5 6)">
          <FurnitureSymbol type="bed2" W={22} H={20} />
        </g>
      </svg>
    );
  return (
    <svg viewBox="0 0 32 32" className="size-7" aria-hidden="true">
      {(tool === "wall_o" || tool === "wall_i") && <path d="M5 26V6h20" fill="none" stroke={wall} strokeWidth={tool === "wall_o" ? 5 : 2.5} strokeLinecap="square" />}
      {(tool === "door" || tool === "entrance") && (
        <>
          <line x1="3" y1="27" x2="29" y2="27" stroke={wall} strokeWidth="3" />
          <rect x="8" y="24" width="18" height="6" fill="var(--color-card)" />
          <line x1="8" y1="27" x2="8" y2="9" stroke={wall} strokeWidth={tool === "entrance" ? 2.5 : 1.5} />
          <path d="M8 9 A18 18 0 0 1 26 27" fill="none" stroke="var(--color-muted-foreground)" strokeDasharray="2 2" />
        </>
      )}
      {tool === "opening" && (
        <>
          <line x1="3" y1="20" x2="9" y2="20" stroke={wall} strokeWidth="3" />
          <line x1="23" y1="20" x2="29" y2="20" stroke={wall} strokeWidth="3" />
          <line x1="9" y1="17" x2="9" y2="23" stroke={wall} strokeWidth="2" />
          <line x1="23" y1="17" x2="23" y2="23" stroke={wall} strokeWidth="2" />
        </>
      )}
      {tool === "window" && (
        <>
          <line x1="2" y1="16" x2="30" y2="16" stroke={wall} strokeWidth="6" />
          <rect x="7" y="13" width="18" height="6" fill="var(--color-card)" />
          <line x1="7" y1="14" x2="25" y2="14" stroke={wall} />
          <line x1="7" y1="18" x2="25" y2="18" stroke={wall} />
        </>
      )}
    </svg>
  );
}

/** One of two choices on the muted ground, the chosen one raised (as the Board's Lanes | Map). */
export const SEG = cn("inline-flex h-8 cursor-pointer items-center gap-2 rounded-[10px] border border-transparent px-3 text-sm text-muted-foreground hover:text-foreground aria-selected:border-border aria-selected:bg-background aria-selected:font-semibold aria-selected:text-foreground", FOCUS_RING);
/** A tool of the strip: an outlined square, the pressed one darker (DESIGN.md §3.6: outlined). */
const TOOL_BTN = cn("grid size-10 cursor-pointer place-items-center rounded-lg border border-input bg-card text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 aria-pressed:border-foreground aria-pressed:bg-muted", FOCUS_RING);

export function PlanEditor({ floor, commands }: { floor: EditorFloor; commands: EditorCommands }) {
  const [shapes, setShapes] = useState<FloorShapes>(floor.shapes);
  const [history, setHistory] = useState<FloorShapes[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [placingType, setPlacingType] = useState<(typeof PALETTE)[number] | null>(null);
  const [sel, setSel] = useState<Selection>(null);
  const [chain, setChain] = useState<Chain>(null);
  const [hover, setHover] = useState<Point | null>(null);
  const [drag, setDrag] = useState<Drag>(null);
  const [prompt, setPrompt] = useState<Prompt>(null);
  const [later, setLater] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: "saved" });
  const [underlay, setUnderlay] = useState<PlanUnderlay | null>(floor.underlay);
  const [showUnderlay, setShowUnderlay] = useState(true);
  const [underlayOpen, setUnderlayOpen] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const moved = useRef(false);

  // ---- saving: the whole drawing, a moment after the last change; one request at a time ----
  const latest = useRef(shapes);
  const updatedAt = useRef(floor.updatedAt);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  const again = useRef(false);
  const stopped = useRef(false);
  const flush = useCallback(async () => {
    if (stopped.current) return;
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    setSave({ kind: "saving" });
    try {
      const saved = await commands.putShapes(floor.id, forSaving(latest.current), updatedAt.current);
      updatedAt.current = saved.updatedAt;
      setSave({ kind: "saved" });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        stopped.current = true;
        setSave({ kind: "conflict", message: e.message || "Someone else changed this plan. Reload to see it." });
      } else setSave({ kind: "failed", message: e instanceof Error ? e.message : "The plan did not save." });
    } finally {
      inFlight.current = false;
      if (again.current && !stopped.current) {
        again.current = false;
        void flush();
      }
    }
  }, [commands, floor.id]);
  const scheduleSave = useCallback(() => {
    if (stopped.current) return;
    setSave({ kind: "waiting" });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 900);
  }, [flush]);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const known = useRef(new Set(unnamedAreas(floor.shapes).map((a) => a.key)));
  /** A change: kept for undo, saved a moment later; a newly closed area asks for its name. */
  const commit = (next: FloorShapes, { keepHistory = true }: { keepHistory?: boolean } = {}) => {
    if (keepHistory) setHistory((h) => [...h.slice(-49), shapes]);
    // The floor is as large as its walls say (the drawing's box follows at once, not only after a save).
    next = { ...next, size: floorSize(next.walls, next.size) };
    setShapes(next);
    latest.current = next;
    const areas = unnamedAreas(next);
    const fresh = areas.filter((a) => !known.current.has(a.key) && !later.has(a.key));
    known.current = new Set(areas.map((a) => a.key));
    const last = fresh.at(-1);
    if (last) setPrompt({ key: last.key, area: last.area, label: insidePoint(last.polygon) });
    else if (prompt && !areas.some((a) => a.key === prompt.key)) setPrompt(null);
    scheduleSave();
  };
  const undo = () => {
    const prev = history.at(-1);
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setChain(null);
    setSel(null);
    commit(prev, { keepHistory: false });
  };

  const found = useMemo(() => findRooms(shapes), [shapes]);
  const unnamed = useMemo(() => unnamedAreas(shapes), [shapes]);
  // The drawing's box: never smaller than the floor's canvas when the editor opened (a wall half drawn
  // must not shrink it under the pointer), larger when the drawing reaches further; room for labels.
  const canvas = useRef(floor.shapes.size);
  const box = useMemo(() => {
    const xs = [0, canvas.current[0], shapes.size[0], ...shapes.walls.flatMap((w) => [w.from[0], w.to[0]])];
    const ys = [0, canvas.current[1], shapes.size[1], ...shapes.walls.flatMap((w) => [w.from[1], w.to[1]])];
    const x = Math.min(...xs) - 0.8;
    const y = Math.min(...ys) - 0.8;
    return { x, y, w: Math.max(...xs) + 0.8 - x, h: Math.max(...ys) + 1.2 - y };
  }, [shapes]);
  const at = (p: Point) => ({ left: `${((p[0] - box.x) / box.w) * 100}%`, top: `${((p[1] - box.y) / box.h) * 100}%` });
  const toM = (e: { clientX: number; clientY: number }): Point => {
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const q = pt.matrixTransform(el.getScreenCTM()!.inverse());
    return [q.x / S, q.y / S];
  };

  // ---- walls ----
  const chainShapes = (base: FloorShapes, c: NonNullable<Chain>, closed: boolean): FloorShapes => {
    const others = base.walls.filter((w) => !c.ids.includes(w.id));
    const centre = c.kind === "outer" ? outerCentreLine(c.points, closed, [base.size[0] / 2, base.size[1] / 2]) : c.points;
    const segs = closed ? c.points.length : c.points.length - 1;
    const ids = [...c.ids, ...Array.from({ length: Math.max(0, segs - c.ids.length) }, () => newId("w"))];
    const walls = chainWalls(centre, closed, c.kind, ids);
    const kept = new Set(walls.map((w) => w.id));
    return { ...base, walls: [...others, ...walls], openings: base.openings.filter((o) => !c.ids.includes(o.wall) || kept.has(o.wall)) };
  };
  const wallClick = (raw: Point, free: boolean) => {
    const kind = tool === "wall_o" ? "outer" : "inner";
    const toWalls = kind === "inner";
    const others = chain ? shapes.walls.filter((w) => !chain.ids.includes(w.id)) : shapes.walls;
    const prev = chain?.points.at(-1);
    const p = snapWallPoint(raw, others, { prev, free, toWalls });
    if (!chain) {
      setChain({ kind, points: [p], ids: [] });
      return;
    }
    if (prev && near(p, prev, 0.05)) return;
    const first = chain.points[0]!;
    if (chain.points.length >= 3 && near(p, first, END_SNAP)) {
      commit(chainShapes(shapes, chain, true));
      setChain(null);
      return;
    }
    const next = { ...chain, points: [...chain.points, p] };
    const drawn = chainShapes(shapes, next, false);
    next.ids = drawn.walls.slice(drawn.walls.length - (next.points.length - 1)).map((w) => w.id);
    setChain(next);
    commit(drawn);
  };
  const endChain = () => setChain(null);

  // ---- picking (the select tool) ----
  const pick = (p: Point): Selection => {
    const f = [...shapes.furniture].reverse().find((x) => p[0] >= x.x && p[0] <= x.x + x.w && p[1] >= x.y && p[1] <= x.y + x.h);
    if (f) return { kind: "furniture", id: f.id };
    const walls = new Map(shapes.walls.map((w) => [w.id, w]));
    const o = shapes.openings.find((x) => {
      const w = walls.get(x.wall);
      if (!w) return false;
      const L = len(w) || 1;
      const a: Point = [w.from[0] + ((w.to[0] - w.from[0]) * x.at) / L, w.from[1] + ((w.to[1] - w.from[1]) * x.at) / L];
      const b: Point = [w.from[0] + ((w.to[0] - w.from[0]) * (x.at + x.len)) / L, w.from[1] + ((w.to[1] - w.from[1]) * (x.at + x.len)) / L];
      return toSegment(p, a, b).d < Math.max(0.2, w.thick);
    });
    if (o) return { kind: "opening", id: o.id };
    const w = shapes.walls.map((x) => ({ x, d: toSegment(p, x.from, x.to).d })).filter((x) => x.d < x.x.thick / 2 + 0.08).sort((a, b) => a.d - b.d)[0];
    if (w) return { kind: "wall", id: w.x.id };
    return null;
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || save.kind === "conflict") return;
    const p = toM(e);
    setNotice(null);
    if (tool === "wall_o" || tool === "wall_i") return wallClick(p, e.shiftKey);
    if (tool === "door" || tool === "entrance" || tool === "opening" || tool === "window") {
      const r = placeOpening(shapes, p, tool);
      if ("error" in r) return setNotice(r.error);
      commit({ ...shapes, openings: [...shapes.openings, r.opening] });
      setSel({ kind: "opening", id: r.opening.id });
      return;
    }
    if (tool === "furn") {
      if (!placingType) return setNotice("Pick a piece of furniture first.");
      const f = snapFurniture({ id: newId("f"), type: placingType.type, name: placingType.name, x: p[0] - placingType.w / 2, y: p[1] - placingType.h / 2, w: placingType.w, h: placingType.h, rot: 0 as const }, shapes.walls);
      commit({ ...shapes, furniture: [...shapes.furniture, f] });
      setPlacingType(null);
      setTool("select");
      setSel({ kind: "furniture", id: f.id });
      return;
    }
    const hit = pick(p);
    setSel(hit);
    if (hit?.kind === "furniture") {
      const f = shapes.furniture.find((x) => x.id === hit.id)!;
      setHistory((h) => [...h.slice(-49), shapes]);
      moved.current = false;
      setDrag({ kind: "move", id: f.id, dx: p[0] - f.x, dy: p[1] - f.y });
      e.currentTarget.setPointerCapture(e.pointerId);
    } else if (hit?.kind === "opening") {
      setHistory((h) => [...h.slice(-49), shapes]);
      moved.current = false;
      setDrag({ kind: "slide", id: hit.id });
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };
  const startResize = (e: ReactPointerEvent, f: PlanFurniture, corner: [0 | 1, 0 | 1]) => {
    e.stopPropagation();
    setHistory((h) => [...h.slice(-49), shapes]);
    moved.current = false;
    setDrag({ kind: "resize", id: f.id, corner, start: f });
    svg.current?.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = toM(e);
    setHover(p);
    if (!drag) return;
    moved.current = true;
    if (drag.kind === "move")
      setShapes((s) => ({ ...s, furniture: s.furniture.map((f) => (f.id === drag.id ? { ...f, x: p[0] - drag.dx, y: p[1] - drag.dy } : f)) }));
    else if (drag.kind === "slide") setShapes((s) => ({ ...s, openings: s.openings.map((o) => (o.id === drag.id ? slideOpening(o, s.walls, p) : o)) }));
    else {
      const f = drag.start;
      const [cx, cy] = drag.corner;
      const x0 = cx ? f.x : snap(Math.min(p[0], f.x + f.w - 0.2));
      const x1 = cx ? snap(Math.max(p[0], f.x + 0.2)) : f.x + f.w;
      const y0 = cy ? f.y : snap(Math.min(p[1], f.y + f.h - 0.2));
      const y1 = cy ? snap(Math.max(p[1], f.y + 0.2)) : f.y + f.h;
      setShapes((s) => ({ ...s, furniture: s.furniture.map((x) => (x.id === drag.id ? { ...x, x: x0, y: y0, w: +(x1 - x0).toFixed(2), h: +(y1 - y0).toFixed(2) } : x)) }));
    }
  };
  const onPointerUp = () => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    // A click that picked something but moved nothing: no change, nothing to save or undo.
    if (!moved.current) {
      setHistory((h) => h.slice(0, -1));
      return;
    }
    setShapes((s) => {
      const next = d.kind === "move" ? { ...s, furniture: s.furniture.map((f) => (f.id === d.id ? snapFurniture(f, s.walls) : f)) } : s;
      latest.current = next;
      return next;
    });
    scheduleSave();
  };

  // ---- changes to what is chosen ----
  const chosen = {
    wall: sel?.kind === "wall" ? shapes.walls.find((w) => w.id === sel.id) : undefined,
    opening: sel?.kind === "opening" ? shapes.openings.find((o) => o.id === sel.id) : undefined,
    furniture: sel?.kind === "furniture" ? shapes.furniture.find((f) => f.id === sel.id) : undefined,
    room: sel?.kind === "room" ? shapes.rooms.find((r) => r.id === sel.id) : undefined,
  };
  const updateFurniture = (id: string, fn: (f: PlanFurniture) => PlanFurniture) => commit({ ...shapes, furniture: shapes.furniture.map((f) => (f.id === id ? fn(f) : f)) });
  const updateOpening = (id: string, patch: Partial<PlanOpening>) => commit({ ...shapes, openings: shapes.openings.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  const remove = () => {
    if (!sel) return;
    if (sel.kind === "wall") commit(withoutWall(shapes, sel.id));
    else if (sel.kind === "opening") commit({ ...shapes, openings: shapes.openings.filter((o) => o.id !== sel.id) });
    else if (sel.kind === "furniture") commit({ ...shapes, furniture: shapes.furniture.filter((f) => f.id !== sel.id) });
    else commit({ ...shapes, rooms: shapes.rooms.filter((r) => r.id !== sel.id) });
    setSel(null);
  };
  const nameArea = (label: Point, name: string) => {
    const room = { id: newId("r"), name: name.trim(), label };
    commit({ ...shapes, rooms: [...shapes.rooms, room] });
    setPrompt(null);
  };

  // ---- keys ----
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !typing) {
      e.preventDefault();
      undo();
    } else if (e.key === "Escape") {
      if (chain) endChain();
      else if (placingType) setPlacingType(null);
      else if (prompt) {
        setLater(new Set([...later, prompt.key]));
        setPrompt(null);
      } else setSel(null);
    } else if (typing) return;
    else if ((e.key === "Backspace" || e.key === "Delete") && sel) {
      e.preventDefault();
      remove();
    } else if (e.key.toLowerCase() === "r" && chosen.furniture) updateFurniture(chosen.furniture.id, (f) => turn(f, e.shiftKey ? -1 : 1));
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const chooseTool = (t: Tool) => {
    setChain(null);
    setNotice(null);
    setPlacingType(null);
    setSel(null);
    setTool(t);
  };

  // ---- drawing ----
  const walls = new Map(shapes.walls.map((w) => [w.id, w]));
  const preview = (() => {
    if (!chain || !hover || (tool !== "wall_o" && tool !== "wall_i")) return null;
    const prev = chain.points.at(-1)!;
    const others = shapes.walls.filter((w) => !chain.ids.includes(w.id));
    const p = snapWallPoint(hover, others, { prev, toWalls: tool === "wall_i" });
    return { a: prev, b: p, length: Math.hypot(p[0] - prev[0], p[1] - prev[1]) };
  })();
  const sh = chosen.furniture;
  const canUndo = history.length > 0;
  const named = found.rooms.filter((r) => r.area !== undefined);

  return (
    <div className="grid">
      <div className="relative p-4 pl-[76px]">
        <div role="toolbar" aria-label="Drawing tools" aria-orientation="vertical" className="absolute top-4 left-4 z-10 flex flex-col gap-1 rounded-xl border border-border bg-card p-1 shadow-md">
          {TOOLS.map((t, i) =>
            t === "|" ? (
              <hr key={i} className="mx-1 my-1 border-border" />
            ) : (
              <button key={t.id} type="button" aria-label={t.label} title={t.label} aria-pressed={tool === t.id} className={TOOL_BTN} onClick={() => chooseTool(t.id)}>
                <ToolGlyph tool={t.id} />
              </button>
            ),
          )}
          <hr className="mx-1 my-1 border-border" />
          <button type="button" aria-label="Tracing underlay" title={underlay ? "Tracing underlay" : "Trace from an image"} aria-pressed={underlayOpen} aria-expanded={underlayOpen} className={TOOL_BTN} onClick={() => setUnderlayOpen(!underlayOpen)}>
            <ToolGlyph tool="underlay" />
          </button>
          <button type="button" aria-label="Undo" title="Undo (⌘Z)" disabled={!canUndo} className={TOOL_BTN} onClick={undo}>
            <UndoIcon />
          </button>
        </div>
        {tool === "furn" && (
          <div className="absolute top-[300px] left-[72px] z-20 grid w-[420px] gap-1 rounded-2xl border border-border bg-card p-2 shadow-md">
            <div role="listbox" aria-label="Furniture" className="grid grid-cols-3 gap-1">
            {PALETTE.map((p) => (
              <button
                key={p.type}
                type="button"
                role="option"
                aria-selected={placingType?.type === p.type}
                onClick={() => setPlacingType(placingType?.type === p.type ? null : p)}
                className={cn("flex cursor-pointer items-center gap-2 rounded-lg border border-transparent p-1 text-left text-sm hover:bg-muted aria-selected:border-foreground aria-selected:bg-muted aria-selected:font-semibold", FOCUS_RING)}
              >
                <svg viewBox="0 0 32 32" className="size-8 shrink-0 rounded-lg border border-border bg-background" aria-hidden="true">
                  {(() => {
                    const k = 26 / Math.max(p.w, p.h);
                    return (
                      <g transform={`translate(${16 - (p.w * k) / 2} ${16 - (p.h * k) / 2})`}>
                        <FurnitureSymbol type={p.type} W={p.w * k} H={p.h * k} />
                      </g>
                    );
                  })()}
                </svg>
                {p.name}
              </button>
            ))}
            </div>
            <span className="px-2 pt-1 text-muted-foreground">{placingType ? `Click on the plan where the ${placingType.name.toLowerCase()} goes.` : "Pick a piece, then click on the plan. It snaps to the grid and the inside of walls."}</span>
          </div>
        )}
        {underlayOpen && (
          <UnderlayCard
            floor={floor}
            underlay={underlay}
            shown={showUnderlay}
            onShown={setShowUnderlay}
            onUpload={async (body) => {
              const u = await commands.putUnderlay(floor.id, body);
              setUnderlay(u);
              setShowUnderlay(true);
            }}
            onDone={async () => {
              await commands.deleteUnderlay(floor.id);
              setUnderlay(null);
              setUnderlayOpen(false);
            }}
            onClose={() => setUnderlayOpen(false)}
          />
        )}
        <div className={cn("relative w-full overflow-hidden bg-background select-none", tool === "select" ? "cursor-default" : "cursor-crosshair")} style={{ aspectRatio: `${box.w} / ${box.h}` }}>
          <svg
            ref={svg}
            viewBox={`${box.x * S} ${box.y * S} ${box.w * S} ${box.h * S}`}
            className="absolute inset-0 size-full touch-none text-foreground dark:text-muted-foreground"
            role="application"
            aria-label={`Drawing of ${floor.name}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => setHover(null)}
            onDoubleClick={() => chain && endChain()}
          >
            {/* The grid: 50 cm lines, 10 cm faint. */}
            {Array.from({ length: Math.floor(box.w * 2) + 2 }, (_, i) => {
              const x = (Math.ceil(box.x * 2) + i) * 50;
              return <line key={`x${i}`} x1={x} y1={box.y * S} x2={x} y2={(box.y + box.h) * S} stroke="var(--color-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />;
            })}
            {Array.from({ length: Math.floor(box.h * 2) + 2 }, (_, i) => {
              const y = (Math.ceil(box.y * 2) + i) * 50;
              return <line key={`y${i}`} x1={box.x * S} y1={y} x2={(box.x + box.w) * S} y2={y} stroke="var(--color-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />;
            })}
            {underlay && showUnderlay && <UnderlayImage href={commands.underlayUrl(floor.id, underlay.attachmentId)} u={underlay} />}
            {/* Rooms: named ones faint; the one chosen, or closed just now, in the accent. */}
            {named.map((r) => r.polygon && <polygon key={r.id} points={r.polygon.map((p) => `${p[0] * S},${p[1] * S}`).join(" ")} fill="var(--color-tint)" opacity={sel?.kind === "room" && sel.id === r.id ? 1 : 0.5} />)}
            {unnamed.map((a) => (
              <polygon key={a.key} points={a.polygon.map((p) => `${p[0] * S},${p[1] * S}`).join(" ")} fill="var(--color-primary)" opacity={prompt?.key === a.key ? 0.16 : 0.06} />
            ))}
            {shapes.furniture.map((f) => (
              <Furniture key={f.id} f={f} />
            ))}
            {shapes.walls.map((w) => (
              <line key={w.id} x1={w.from[0] * S} y1={w.from[1] * S} x2={w.to[0] * S} y2={w.to[1] * S} stroke="currentColor" strokeWidth={w.thick * S} strokeLinecap="square" />
            ))}
            {shapes.openings.map((o) => walls.get(o.wall) && <Opening key={o.id} o={o} w={walls.get(o.wall)!} />)}
            {/* What is chosen. */}
            {chosen.wall && <line x1={chosen.wall.from[0] * S} y1={chosen.wall.from[1] * S} x2={chosen.wall.to[0] * S} y2={chosen.wall.to[1] * S} stroke="var(--color-primary)" strokeWidth={chosen.wall.thick * S + 8} opacity={0.5} strokeLinecap="square" />}
            {chosen.opening && walls.get(chosen.opening.wall) && <OpeningMark o={chosen.opening} w={walls.get(chosen.opening.wall)!} />}
            {sh && (
              <g>
                <rect x={sh.x * S - 3} y={sh.y * S - 3} width={sh.w * S + 6} height={sh.h * S + 6} fill="none" stroke="var(--color-primary)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                {([[0, 0], [1, 0], [0, 1], [1, 1]] as [0 | 1, 0 | 1][]).map(([cx, cy]) => (
                  <rect
                    key={`${cx}${cy}`}
                    x={(sh.x + cx * sh.w) * S - 6}
                    y={(sh.y + cy * sh.h) * S - 6}
                    width={12}
                    height={12}
                    fill="var(--color-background)"
                    stroke="var(--color-primary)"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                    className={cx === cy ? "cursor-nwse-resize" : "cursor-nesw-resize"}
                    onPointerDown={(e) => startResize(e, sh, [cx === 0 ? 1 : 0, cy === 0 ? 1 : 0])}
                  />
                ))}
              </g>
            )}
            {/* The wall being drawn, and where a gap is left. */}
            {chain && chain.points.map((p, i) => <circle key={i} cx={p[0] * S} cy={p[1] * S} r={5} fill="var(--color-primary)" vectorEffect="non-scaling-stroke" />)}
            {preview && <line x1={preview.a[0] * S} y1={preview.a[1] * S} x2={preview.b[0] * S} y2={preview.b[1] * S} stroke="var(--color-primary)" strokeWidth={(tool === "wall_o" ? OUTER : INNER) * S} opacity={0.5} strokeLinecap="square" />}
            {found.gaps.map((g, i) => (
              <circle key={i} cx={g[0] * S} cy={g[1] * S} r={9} fill="var(--color-background)" stroke="var(--color-primary)" strokeWidth={2} vectorEffect="non-scaling-stroke">
                <title>Not closed here</title>
              </circle>
            ))}
          </svg>
          {/* Names a person reads, in HTML so type keeps its size. */}
          {named.map((r) => (
            <span key={r.id} className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-center text-sm whitespace-nowrap text-muted-foreground" style={at(r.label)}>
              {tool === "select" ? (
                <button type="button" onClick={() => setSel({ kind: "room", id: r.id })} className={cn("pointer-events-auto cursor-pointer rounded-md border border-input bg-background px-2 text-sm text-foreground hover:bg-muted", FOCUS_RING)}>
                  {r.name} · {m2(r.area!)}
                </button>
              ) : (
                <>
                  {r.name} · {m2(r.area!)}
                </>
              )}
            </span>
          ))}
          {unnamed
            .filter((a) => a.key !== prompt?.key)
            .map((a) => {
              const p = insidePoint(a.polygon);
              return (
                <button
                  key={a.key}
                  type="button"
                  onClick={() => setPrompt({ key: a.key, area: a.area, label: p })}
                  className={cn("absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-md border border-input bg-background px-2 text-sm whitespace-nowrap hover:bg-muted", FOCUS_RING)}
                  style={at(p)}
                >
                  Name this room · {m2(a.area)}
                </button>
              );
            })}
          {preview && preview.length > 0.05 && (
            <span className="pointer-events-none absolute -translate-x-1/2 -translate-y-[calc(100%+8px)] rounded-md bg-primary px-2 text-sm font-semibold whitespace-nowrap text-primary-foreground" style={at([(preview.a[0] + preview.b[0]) / 2, (preview.a[1] + preview.b[1]) / 2])}>
              {preview.length.toFixed(2)} m
            </span>
          )}
          {prompt && <RoomPrompt key={prompt.key} at={at(prompt.label)} area={prompt.area} onName={(n) => nameArea(prompt.label, n)} onLater={() => { setLater(new Set([...later, prompt.key])); setPrompt(null); }} />}
          {chosen.furniture && !drag && <FurniturePop key={chosen.furniture.id} f={chosen.furniture} room={found.rooms.find((r) => r.polygon && pointInPolygon([chosen.furniture!.x + chosen.furniture!.w / 2, chosen.furniture!.y + chosen.furniture!.h / 2], r.polygon))?.name} at={at([chosen.furniture.x, chosen.furniture.y + chosen.furniture.h / 2])} onChange={(fn) => updateFurniture(chosen.furniture!.id, fn)} onDelete={remove} onClose={() => setSel(null)} />}
          {chosen.opening && !drag && walls.get(chosen.opening.wall) && <OpeningPop key={chosen.opening.id} o={chosen.opening} wall={walls.get(chosen.opening.wall)!} hasEntrance={shapes.openings.some((x) => x.entrance && x.id !== chosen.opening!.id)} at={at(chosen.opening && openingMid(chosen.opening, walls.get(chosen.opening.wall)!))} onChange={(patch) => updateOpening(chosen.opening!.id, patch)} onDelete={remove} onClose={() => setSel(null)} />}
          {chosen.wall && <WallPop key={chosen.wall.id} w={chosen.wall} at={at([(chosen.wall.from[0] + chosen.wall.to[0]) / 2, (chosen.wall.from[1] + chosen.wall.to[1]) / 2])} onThick={(outer) => commit({ ...shapes, walls: shapes.walls.map((w) => (w.id === chosen.wall!.id ? { ...w, thick: outer ? OUTER : INNER, ...(outer ? { outer: true } : { outer: undefined }) } : w)) })} onDelete={remove} onClose={() => setSel(null)} />}
          {chosen.room && <RoomPop key={chosen.room.id} name={chosen.room.name} at={at(chosen.room.label)} onSave={(n) => commit({ ...shapes, rooms: shapes.rooms.map((r) => (r.id === chosen.room!.id ? { ...r, name: n.trim() } : r)) })} onDelete={remove} onClose={() => setSel(null)} />}
          {(notice || save.kind === "conflict") && (
            <div role="alert" className="absolute top-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-lg bg-foreground px-3 py-2 font-medium whitespace-nowrap text-background">
              {save.kind === "conflict" ? save.message : notice}
              {save.kind === "conflict" ? (
                <button type="button" onClick={commands.reload} className={cn("cursor-pointer rounded-md border border-background px-2 hover:bg-background/20", FOCUS_RING)}>
                  Reload
                </button>
              ) : (
                <button type="button" aria-label="Close" onClick={() => setNotice(null)} className={cn("grid size-6 cursor-pointer place-items-center rounded-md border border-background hover:bg-background/20", FOCUS_RING)}>
                  <CloseIcon />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4 border-t border-border px-4 py-3 text-muted-foreground">
        <span>
          <b className="font-medium text-foreground">Rooms</b>{" "}
          {named.length ? named.map((r) => `${r.name} ${m2(r.area!)}`).join(" · ") : "None closed yet"}
          {unnamed.length > 0 && ` · ${unnamed.length} not named`}
          {found.gaps.length > 0 && ` · ${found.gaps.length} open ${found.gaps.length === 1 ? "end" : "ends"}`}
        </span>
        <span className="flex-1" />
        <span>{HINT[tool]}</span>
        <span aria-live="polite" className={cn(save.kind === "failed" && "text-destructive")}>
          {save.kind === "saving" ? "Saving…" : save.kind === "waiting" ? "Changed" : save.kind === "failed" ? `Not saved: ${save.message}` : save.kind === "conflict" ? "Not saved" : "Saved"}
        </span>
      </div>
    </div>
  );
}

function openingMid(o: PlanOpening, w: PlanWall): Point {
  const L = len(w) || 1;
  const s = o.at + o.len / 2;
  return [w.from[0] + ((w.to[0] - w.from[0]) * s) / L, w.from[1] + ((w.to[1] - w.from[1]) * s) / L];
}

function OpeningMark({ o, w }: { o: PlanOpening; w: PlanWall }) {
  const L = len(w) || 1;
  const p = (s: number): Point => [w.from[0] + ((w.to[0] - w.from[0]) * s) / L, w.from[1] + ((w.to[1] - w.from[1]) * s) / L];
  const a = p(o.at);
  const b = p(o.at + o.len);
  return <line x1={a[0] * S} y1={a[1] * S} x2={b[0] * S} y2={b[1] * S} stroke="var(--color-primary)" strokeWidth={w.thick * S + 10} opacity={0.45} />;
}

function UnderlayImage({ href, u }: { href: string; u: PlanUnderlay }) {
  const [size, setSize] = useState<[number, number] | null>(null);
  useEffect(() => {
    const img = new Image();
    img.onload = () => setSize([img.naturalWidth, img.naturalHeight]);
    img.src = href;
  }, [href]);
  if (!size) return null;
  return <image href={href} x={u.offset[0] * S} y={u.offset[1] * S} width={(size[0] / u.pxPerM) * S} height={(size[1] / u.pxPerM) * S} opacity={0.4} preserveAspectRatio="none" style={{ pointerEvents: "none" }} />;
}

/** A popover on the plan, beside a point: left of it when the point is on the right half. */
function Pop({ at, width = 270, label, children }: { at: { left: string; top: string }; width?: number; label: string; children: ReactNode }) {
  const left = parseFloat(at.left);
  return (
    <div
      role="dialog"
      aria-label={label}
      className="absolute z-20 grid gap-2 rounded-2xl border border-border bg-card p-4 text-sm shadow-md"
      style={{ ...at, width, transform: `translate(${left > 55 ? "calc(-100% - 16px)" : "16px"}, -50%)` }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}

const FIELD = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-foreground";

function RoomPrompt({ at, area, onName, onLater }: { at: { left: string; top: string }; area: number; onName: (name: string) => void; onLater: () => void }) {
  const [name, setName] = useState("");
  return (
    <div role="dialog" aria-label="Name this room" className="absolute z-20 grid w-[240px] -translate-x-1/2 -translate-y-1/2 gap-2 rounded-2xl border border-border bg-card p-4 text-sm shadow-md" style={at} onPointerDown={(e) => e.stopPropagation()}>
      <span className="text-muted-foreground">Room closed · {m2(area)}</span>
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && onName(name)} placeholder="Bedroom 2" aria-label="Room name" className={FIELD} />
      <div className="flex justify-end gap-2">
        <Btn size="xs" onClick={onLater}>
          Later
        </Btn>
        <FilledBtn size="xs" disabled={!name.trim()} onClick={() => onName(name)}>
          Name it
        </FilledBtn>
      </div>
    </div>
  );
}

function RoomPop({ name, at, onSave, onDelete, onClose }: { name: string; at: { left: string; top: string }; onSave: (name: string) => void; onDelete: () => void; onClose: () => void }) {
  const [v, setV] = useState(name);
  return (
    <Pop at={at} width={260} label={`Room ${name}`}>
      <div className="flex items-center gap-2">
        <b className="flex-1 font-semibold">Room</b>
        <Btn size="xs" icon className="w-7" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </Btn>
      </div>
      <input value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && v.trim() && onSave(v)} aria-label="Room name" className={FIELD} />
      <div className="flex gap-2">
        <Btn size="xs" disabled={!v.trim() || v === name} onClick={() => onSave(v)}>
          Rename
        </Btn>
        <Btn size="xs" onClick={onDelete}>
          Remove the name
        </Btn>
      </div>
    </Pop>
  );
}

function FurniturePop({ f, room, at, onChange, onDelete, onClose }: { f: PlanFurniture; room?: string; at: { left: string; top: string }; onChange: (fn: (f: PlanFurniture) => PlanFurniture) => void; onDelete: () => void; onClose: () => void }) {
  const [name, setName] = useState(f.name);
  const [more, setMore] = useState(false);
  const commitName = () => name.trim() && name.trim() !== f.name && onChange((x) => ({ ...x, name: name.trim() }));
  return (
    <Pop at={at} width={310} label={f.name}>
      <div className="flex items-center gap-2">
        <svg viewBox="0 0 32 32" className="size-8 shrink-0 rounded-lg border border-border bg-background" aria-hidden="true">
          {(() => {
            const turned = f.rot % 180 !== 0;
            const w = turned ? f.h : f.w;
            const h = turned ? f.w : f.h;
            const k = 26 / Math.max(w, h);
            return (
              <g transform={`translate(${16 - (w * k) / 2} ${16 - (h * k) / 2})`}>
                <FurnitureSymbol type={f.type} W={w * k} H={h * k} />
              </g>
            );
          })()}
        </svg>
        <b className="flex-1 truncate font-semibold">{f.name}</b>
        <span className="text-muted-foreground">{room ?? "In no room"}</span>
        <Btn size="xs" icon className="w-7" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </Btn>
      </div>
      <input value={name} onChange={(e) => setName(e.target.value)} onBlur={commitName} onKeyDown={(e) => e.key === "Enter" && commitName()} aria-label="Name guests and Fixie use" className={FIELD} />
      <div className="flex items-center gap-2">
        <span className="flex-1 whitespace-nowrap text-muted-foreground">
          {f.w.toFixed(1)} × {f.h.toFixed(1)} m
        </span>
        <Btn size="xs" icon className="w-7" aria-label="Turn 90° left" onClick={() => onChange((x) => turn(x, -1))}>
          <RotateLeftIcon />
        </Btn>
        <Btn size="xs" icon className="w-7" aria-label="Turn 90° right" onClick={() => onChange((x) => turn(x, 1))}>
          <RotateRightIcon />
        </Btn>
        <Btn size="xs" aria-expanded={more} onClick={() => setMore(!more)}>
          More
        </Btn>
        <Btn size="xs" onClick={onDelete}>
          Delete
        </Btn>
      </div>
      {more && (
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1">
            <span className="text-muted-foreground">Width, m</span>
            <input type="number" step={0.1} min={0.1} defaultValue={f.w} onBlur={(e) => +e.target.value > 0 && onChange((x) => ({ ...x, w: +(+e.target.value).toFixed(2) }))} className={FIELD} />
          </label>
          <label className="grid gap-1">
            <span className="text-muted-foreground">Depth, m</span>
            <input type="number" step={0.1} min={0.1} defaultValue={f.h} onBlur={(e) => +e.target.value > 0 && onChange((x) => ({ ...x, h: +(+e.target.value).toFixed(2) }))} className={FIELD} />
          </label>
          <label className="col-span-2 grid gap-1">
            <span className="text-muted-foreground">Kind</span>
            <select value={f.type} onChange={(e) => onChange((x) => ({ ...x, type: e.target.value as PlanFurniture["type"] }))} className={FIELD}>
              {PALETTE.map((p) => (
                <option key={p.type} value={p.type}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </Pop>
  );
}

const OPENING_NAME: Record<PlanOpening["type"], string> = { door: "Door", opening: "Opening", window: "Window" };

function OpeningPop({ o, wall, hasEntrance, at, onChange, onDelete, onClose }: { o: PlanOpening; wall: PlanWall; hasEntrance: boolean; at: { left: string; top: string }; onChange: (patch: Partial<PlanOpening>) => void; onDelete: () => void; onClose: () => void }) {
  const [name, setName] = useState(o.name ?? "");
  const L = len(wall);
  const commitName = () => (name.trim() || undefined) !== o.name && onChange({ name: name.trim() || undefined });
  return (
    <Pop at={at} label={o.entrance ? "Entrance door" : OPENING_NAME[o.type]}>
      <div className="flex items-center gap-2">
        <b className="flex-1 font-semibold">{o.entrance ? "Entrance door" : OPENING_NAME[o.type]}</b>
        <span className="text-muted-foreground">{wall.outer ? "Outer wall" : "Inner wall"}</span>
        <Btn size="xs" icon className="w-7" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </Btn>
      </div>
      <label className="grid gap-1">
        <span className="text-muted-foreground">Width, m</span>
        <input type="number" step={0.05} min={0.3} max={L} defaultValue={o.len} onBlur={(e) => +e.target.value >= 0.3 && onChange({ len: Math.min(+(+e.target.value).toFixed(2), L - o.at) })} className={FIELD} />
      </label>
      {o.type === "door" && (
        <>
          <div className="flex flex-wrap gap-2">
            <Btn size="xs" onClick={() => onChange({ hinge: o.hinge === "end" ? "start" : "end" })}>
              Hinge to the other end
            </Btn>
            <Btn size="xs" onClick={() => onChange({ opens: o.opens === "right" ? "left" : "right" })}>
              Opens to the other side
            </Btn>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={!!o.entrance} disabled={!o.entrance && hasEntrance} onChange={(e) => onChange(e.target.checked ? { entrance: true, name: o.name ?? "Front door" } : { entrance: undefined })} className="size-4 accent-primary" />
            The way in{!o.entrance && hasEntrance ? " (this floor has one)" : ""}
          </label>
        </>
      )}
      {(o.entrance || o.type === "door") && <input value={name} onChange={(e) => setName(e.target.value)} onBlur={commitName} onKeyDown={(e) => e.key === "Enter" && commitName()} placeholder={o.entrance ? "Front door" : "Name, if guests use one"} aria-label="Name" className={FIELD} />}
      <div className="flex">
        <Btn size="xs" onClick={onDelete}>
          Delete
        </Btn>
      </div>
    </Pop>
  );
}

function WallPop({ w, at, onThick, onDelete, onClose }: { w: PlanWall; at: { left: string; top: string }; onThick: (outer: boolean) => void; onDelete: () => void; onClose: () => void }) {
  return (
    <Pop at={at} width={250} label={w.outer ? "Outer wall" : "Inner wall"}>
      <div className="flex items-center gap-2">
        <b className="flex-1 font-semibold">{w.outer ? "Outer wall" : "Inner wall"}</b>
        <span className="text-muted-foreground">{len(w).toFixed(2)} m</span>
        <Btn size="xs" icon className="w-7" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </Btn>
      </div>
      <div role="tablist" aria-label="Thickness" className="inline-flex h-9 w-fit gap-[2px] rounded-xl bg-muted p-[2px]">
        {([true, false] as const).map((outer) => (
          <button key={String(outer)} type="button" role="tab" aria-selected={!!w.outer === outer} onClick={() => onThick(outer)} className={SEG}>
            {outer ? "Outer · 24 cm" : "Inner · 10 cm"}
          </button>
        ))}
      </div>
      <div className="flex">
        <Btn size="xs" onClick={onDelete}>
          Delete, with its doors and windows
        </Btn>
      </div>
    </Pop>
  );
}

/** Tracing from an image: upload it at a width in metres; "Done tracing" removes it (only the editor ever shows it). */
function UnderlayCard({ floor, underlay, shown, onShown, onUpload, onDone, onClose }: { floor: EditorFloor; underlay: PlanUnderlay | null; shown: boolean; onShown: (v: boolean) => void; onUpload: (body: { dataUrl: string; pxPerM: number; offset: Point }) => Promise<void>; onDone: () => Promise<void>; onClose: () => void }) {
  const [metres, setMetres] = useState(String(floor.shapes.size[0]));
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async (file: File) => {
    setError(null);
    const width = Number(metres);
    if (!(width > 0)) return setError("Say how wide the drawing is, in metres.");
    setBusy(true);
    try {
      const dataUrl = await new Promise<string>((ok, fail) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result));
        r.onerror = () => fail(r.error);
        r.readAsDataURL(file);
      });
      const px = await new Promise<number>((ok, fail) => {
        const img = new Image();
        img.onload = () => ok(img.naturalWidth);
        img.onerror = () => fail(new Error("That image did not open."));
        img.src = dataUrl;
      });
      await onUpload({ dataUrl, pxPerM: px / width, offset: [0, 0] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The image did not upload.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="dialog" aria-label="Tracing underlay" className="absolute top-4 left-[72px] z-20 grid w-[320px] gap-3 rounded-2xl border border-border bg-card p-4 text-sm shadow-md">
      <div className="flex items-center gap-2">
        <b className="flex-1 font-semibold">{underlay ? "Tracing" : "Trace from an image"}</b>
        <Btn size="xs" icon className="w-7" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </Btn>
      </div>
      {underlay ? (
        <>
          <span className="text-muted-foreground">Draw the walls, doors and furniture over it. Only what you draw is the plan: guests, the owner and the team panel never see the image.</span>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={shown} onChange={(e) => onShown(e.target.checked)} className="size-4 accent-primary" />
            Show the underlay
          </label>
          <div className="flex">
            <Btn
              size="sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onDone();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "It was not removed.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Done tracing
            </Btn>
          </div>
        </>
      ) : (
        <>
          <span className="text-muted-foreground">An image of the plan (PNG or JPEG; a PDF page saved as an image) lies faintly under the drawing, only here. Done tracing removes it.</span>
          <label className="grid gap-1">
            <span className="text-muted-foreground">How wide the drawing is, in metres</span>
            <input type="number" step={0.1} min={1} value={metres} onChange={(e) => setMetres(e.target.value)} className={FIELD} />
          </label>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" tabIndex={-1} onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
          <Btn size="sm" className="w-fit" disabled={busy} onClick={() => file.current?.click()}>
            {busy ? "Uploading…" : "Choose an image"}
          </Btn>
        </>
      )}
      {error && (
        <p role="alert" className="m-0 text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
