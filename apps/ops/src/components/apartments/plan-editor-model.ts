import { findRooms, pointInPolygon, toSegment, type FloorShapes, type FurnitureType, type PlanFurniture, type PlanOpening, type PlanWall, type Point } from "@stayfix/contracts";

/**
 * The drawing editor's geometry, pure: snapping, outer walls drawn by their inside face, doors
 * and windows placed on walls, furniture against the walls. The editor (`plan-editor.tsx`) only turns
 * pointer events into these calls; `findRooms` from the contracts says which areas are rooms.
 */

export const GRID = 0.1;
export const OUTER = 0.24;
export const INNER = 0.1;
/** How near a click must be to a wall end (or a wall's line) to join it. */
export const END_SNAP = 0.15;
/** How near a door or window must be dropped to a wall to sit on it. */
export const WALL_SNAP = 0.3;
const EPS = 1e-6;

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
export const snap = (v: number, step = GRID) => round(Math.round(v / step) * step);
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const wallLength = (w: PlanWall) => dist(w.from, w.to);

let counter = 0;
/** A fresh id for something drawn now ("w_k3x9_1"). */
export const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${(counter++).toString(36)}`;

/**
 * Where a click of the wall tools lands: on the 10 cm grid, square to the last point unless `free`
 * (Shift), and pulled onto an existing wall: its end within `END_SNAP`, else its centre line (an inner
 * wall that meets another must end on that wall's centre line for the rooms to close).
 */
export function snapWallPoint(raw: Point, walls: readonly PlanWall[], opts: { prev?: Point; free?: boolean; toWalls: boolean }): Point {
  let p: Point = [snap(raw[0]), snap(raw[1])];
  if (opts.prev && !opts.free) p = Math.abs(raw[0] - opts.prev[0]) >= Math.abs(raw[1] - opts.prev[1]) ? [p[0], opts.prev[1]] : [opts.prev[0], p[1]];
  if (!opts.toWalls) return p;
  const ends = walls.flatMap((w) => [w.from, w.to]).filter((e) => dist(e, raw) < END_SNAP);
  if (ends.length) return [...ends].sort((a, b) => dist(a, raw) - dist(b, raw))[0]!;
  const lines = walls.map((w) => ({ w, s: toSegment(p, w.from, w.to) })).filter((x) => x.s.d < x.w.thick / 2 + END_SNAP);
  if (!lines.length) return p;
  const best = lines.sort((a, b) => a.s.d - b.s.d)[0]!;
  // Keep the square line: slide along it to the wall when the wall crosses it, else take the foot.
  if (opts.prev && !opts.free) {
    const w = best.w;
    if (Math.abs(w.from[1] - w.to[1]) < EPS && p[0] === opts.prev[0]) return [p[0], w.from[1]];
    if (Math.abs(w.from[0] - w.to[0]) < EPS && p[1] === opts.prev[1]) return [w.from[0], p[1]];
  }
  return [round(best.s.foot[0]), round(best.s.foot[1])];
}

/**
 * Outer walls are drawn along their inside face (the clicked points, on the grid); the stored centre
 * line sits half a wall outwards, the corners mitred. Outwards is away from the inside: for a closed
 * chain the side its turning says, for an open one the side away from `inside` (the floor's middle).
 */
export function outerCentreLine(points: readonly Point[], closed: boolean, inside: Point, thick = OUTER): Point[] {
  const n = points.length;
  if (n < 2) return [...points];
  const segs = closed ? n : n - 1;
  let turn = 0;
  if (closed) for (let i = 0; i < n; i++) turn += points[i]![0] * points[(i + 1) % n]![1] - points[(i + 1) % n]![0] * points[i]![1];
  const half = thick / 2;
  const lines = Array.from({ length: segs }, (_, i) => {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    const L = dist(a, b) || 1;
    // The left normal, looking from a to b (y down).
    let nx = (b[1] - a[1]) / L;
    let ny = -(b[0] - a[0]) / L;
    const outwards = closed ? (turn > 0 ? 1 : -1) : (inside[0] - (a[0] + b[0]) / 2) * nx + (inside[1] - (a[1] + b[1]) / 2) * ny > 0 ? -1 : 1;
    nx *= outwards;
    ny *= outwards;
    return { a: [a[0] + nx * half, a[1] + ny * half] as Point, b: [b[0] + nx * half, b[1] + ny * half] as Point };
  });
  const meet = (l: { a: Point; b: Point }, m: { a: Point; b: Point }): Point => {
    const r: Point = [l.b[0] - l.a[0], l.b[1] - l.a[1]];
    const q: Point = [m.b[0] - m.a[0], m.b[1] - m.a[1]];
    const den = r[0] * q[1] - r[1] * q[0];
    if (Math.abs(den) < EPS) return l.b;
    const t = ((m.a[0] - l.a[0]) * q[1] - (m.a[1] - l.a[1]) * q[0]) / den;
    return [round(l.a[0] + r[0] * t), round(l.a[1] + r[1] * t)];
  };
  if (closed) return lines.map((l, i) => meet(lines[(i - 1 + segs) % segs]!, l));
  // An open chain: its two ends are the plain offsets, its corners mitred.
  return [lines[0]!.a, ...lines.slice(1).map((l, i) => meet(lines[i]!, l)), lines[segs - 1]!.b].map((p) => [round(p[0]), round(p[1])] as Point);
}

/** The walls of a chain of points (consecutive pairs; closed: back to the first). */
export function chainWalls(points: readonly Point[], closed: boolean, kind: "outer" | "inner", ids: readonly string[]): PlanWall[] {
  const n = points.length;
  const segs = closed ? n : n - 1;
  return Array.from({ length: Math.max(0, segs) }, (_, i) => ({
    id: ids[i] ?? newId("w"),
    from: points[i]!,
    to: points[(i + 1) % n]!,
    thick: kind === "outer" ? OUTER : INNER,
    ...(kind === "outer" ? { outer: true } : {}),
  }));
}

/** The floor's size: the box of the inside (outer walls count by their inside face); at least 1 m. */
export function floorSize(walls: readonly PlanWall[], fallback: [number, number]): [number, number] {
  if (!walls.length) return fallback;
  let x = 0;
  let y = 0;
  // With outer walls, they are the floor's edge (inner walls end on their centre lines).
  const edge = walls.some((w) => w.outer) ? walls.filter((w) => w.outer) : walls;
  for (const w of edge) {
    const cut = w.outer ? w.thick / 2 : 0;
    for (const p of [w.from, w.to]) {
      x = Math.max(x, p[0] - cut);
      y = Math.max(y, p[1] - cut);
    }
  }
  return [Math.max(1, round(x, 2)), Math.max(1, round(y, 2))];
}

export type OpeningType = "door" | "entrance" | "opening" | "window";
export const OPENING_WIDTH: Record<OpeningType, number> = { door: 0.8, entrance: 0.9, opening: 1, window: 1.2 };

/**
 * A door, an entrance, an opening or a window dropped at `p`: onto the nearest wall within
 * `WALL_SNAP`, centred where it was dropped, kept inside the wall and clear of the wall's other
 * openings. A door swings to the side it was dropped on; the entrance swings into the floor.
 * A sentence when it cannot go there.
 */
export function placeOpening(shapes: FloorShapes, p: Point, type: OpeningType): { opening: PlanOpening } | { error: string } {
  const near = shapes.walls.map((w) => ({ w, s: toSegment(p, w.from, w.to) })).filter((x) => x.s.d <= WALL_SNAP + x.w.thick / 2);
  if (!near.length) return { error: "Drop it on a wall." };
  const candidates = type === "window" ? near.filter((x) => x.w.outer) : near;
  if (!candidates.length) return { error: "Windows go on outer walls only." };
  if (type === "entrance" && shapes.openings.some((o) => o.entrance)) return { error: "This floor has its entrance already. Remove it first to put it somewhere else." };
  const { w, s } = candidates.sort((a, b) => a.s.d - b.s.d)[0]!;
  const L = wallLength(w);
  const len = Math.min(OPENING_WIDTH[type], L);
  const at = snap(Math.max(0, Math.min(L - len, s.t * L - len / 2)), 0.05);
  const clash = shapes.openings.some((o) => o.wall === w.id && at < o.at + o.len - EPS && o.at < at + len - EPS);
  if (clash) return { error: "Something is in that spot on the wall already." };
  const base = { id: newId(type === "window" ? "win" : "d"), wall: w.id, at, len };
  if (type === "window") return { opening: { ...base, type: "window" } };
  if (type === "opening") return { opening: { ...base, type: "opening" } };
  // The wall's left, looking from `from` to `to` (y down); the side the door opens to.
  const nx = (w.to[1] - w.from[1]) / (L || 1);
  const ny = -(w.to[0] - w.from[0]) / (L || 1);
  const towards: Point = type === "entrance" ? [shapes.size[0] / 2, shapes.size[1] / 2] : p;
  const side = (towards[0] - s.foot[0]) * nx + (towards[1] - s.foot[1]) * ny >= 0 ? "left" : "right";
  return { opening: { ...base, type: "door", hinge: "start", opens: side, ...(type === "entrance" ? { entrance: true, name: "Front door" } : {}) } };
}

/** Moves an opening along its wall, kept inside it (no clash check: the save refuses an overlap). */
export function slideOpening(o: PlanOpening, walls: readonly PlanWall[], p: Point): PlanOpening {
  const w = walls.find((x) => x.id === o.wall);
  if (!w) return o;
  const L = wallLength(w);
  const s = toSegment(p, w.from, w.to);
  return { ...o, at: snap(Math.max(0, Math.min(L - o.len, s.t * L - o.len / 2)), 0.05) };
}

export const PALETTE: { type: FurnitureType; name: string; w: number; h: number }[] = [
  { type: "bed2", name: "Double bed", w: 1.6, h: 2 },
  { type: "bed1", name: "Single bed", w: 0.9, h: 2 },
  { type: "sofa", name: "Sofa", w: 2, h: 0.9 },
  { type: "table", name: "Table and chairs", w: 1.6, h: 1.4 },
  { type: "wardrobe", name: "Wardrobe", w: 1.8, h: 0.6 },
  { type: "counter", name: "Kitchen counter", w: 1.8, h: 0.6 },
  { type: "sink", name: "Sink", w: 0.66, h: 0.5 },
  { type: "hob", name: "Hob", w: 0.6, h: 0.5 },
  { type: "fridge", name: "Fridge", w: 0.6, h: 0.65 },
  { type: "cupboard", name: "Tall cupboard", w: 0.6, h: 0.6 },
  { type: "bath", name: "Bath", w: 1.75, h: 0.75 },
  { type: "shower", name: "Shower", w: 0.9, h: 0.9 },
  { type: "wc", name: "WC", w: 0.45, h: 0.7 },
  { type: "basin", name: "Washbasin", w: 0.6, h: 0.48 },
  { type: "washer", name: "Washing machine", w: 0.6, h: 0.6 },
  { type: "desk", name: "Desk", w: 1.2, h: 0.95 },
  { type: "cabinet", name: "Cabinet", w: 0.8, h: 0.4 },
  { type: "radiator", name: "Radiator", w: 1.2, h: 0.15 },
];

/**
 * A piece of furniture on the 10 cm grid, its edges pulled against the inside face of a straight wall
 * within `END_SNAP` (beds and counters stand against walls).
 */
export function snapFurniture<F extends Pick<PlanFurniture, "x" | "y" | "w" | "h">>(f: F, walls: readonly PlanWall[]): F {
  let x = snap(f.x);
  let y = snap(f.y);
  for (const w of walls) {
    const half = w.thick / 2;
    if (Math.abs(w.from[0] - w.to[0]) < EPS) {
      // A vertical wall: pull the piece's left or right edge to its face, where they overlap along y.
      const lo = Math.min(w.from[1], w.to[1]);
      const hi = Math.max(w.from[1], w.to[1]);
      if (f.y + f.h <= lo || f.y >= hi) continue;
      const c = w.from[0];
      if (Math.abs(f.x - (c + half)) < END_SNAP) x = round(c + half);
      else if (Math.abs(f.x + f.w - (c - half)) < END_SNAP) x = round(c - half - f.w);
    } else if (Math.abs(w.from[1] - w.to[1]) < EPS) {
      const lo = Math.min(w.from[0], w.to[0]);
      const hi = Math.max(w.from[0], w.to[0]);
      if (f.x + f.w <= lo || f.x >= hi) continue;
      const c = w.from[1];
      if (Math.abs(f.y - (c + half)) < END_SNAP) y = round(c + half);
      else if (Math.abs(f.y + f.h - (c - half)) < END_SNAP) y = round(c - half - f.h);
    }
  }
  return { ...f, x, y };
}

/** A quarter turn round the piece's middle: the box swaps its sides, the symbol turns. */
export function turn(f: PlanFurniture, dir: 1 | -1 = 1): PlanFurniture {
  const cx = f.x + f.w / 2;
  const cy = f.y + f.h / 2;
  return { ...f, w: f.h, h: f.w, x: round(cx - f.h / 2), y: round(cy - f.w / 2), rot: (((f.rot + dir * 90) % 360) + 360) % 360 as PlanFurniture["rot"] };
}

/** A point inside a room's outline for its name: the middle when that is inside, else the inside point nearest to it. */
export function insidePoint(poly: readonly Point[]): Point {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const mid: Point = [round((Math.min(...xs) + Math.max(...xs)) / 2, 2), round((Math.min(...ys) + Math.max(...ys)) / 2, 2)];
  if (pointInPolygon(mid, poly)) return mid;
  let best: Point | null = null;
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.1)
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += 0.1) {
      const p: Point = [round(x, 2), round(y, 2)];
      if (pointInPolygon(p, poly) && (!best || dist(p, mid) < dist(best, mid))) best = p;
    }
  return best ?? mid;
}

/** The same area between two drawings: its outline, as a key (to remember "Later"). */
export const faceKey = (poly: readonly Point[]) => poly.map((p) => `${round(p[0], 2)},${round(p[1], 2)}`).sort().join(";");

/** Areas the walls close that carry no room's name yet, with their m². */
export function unnamedAreas(shapes: Pick<FloorShapes, "walls" | "rooms">): { polygon: Point[]; area: number; key: string }[] {
  const found = findRooms(shapes);
  return found.faces.filter((f) => !shapes.rooms.some((r) => pointInPolygon(r.label, f.polygon))).map((f) => ({ ...f, key: faceKey(f.polygon) }));
}

/** A wall taken out takes its doors and windows with it. */
export function withoutWall(shapes: FloorShapes, id: string): FloorShapes {
  return { ...shapes, walls: shapes.walls.filter((w) => w.id !== id), openings: shapes.openings.filter((o) => o.wall !== id) };
}

/** What the api stores: rooms as a name and a label (their outline and area are worked out on save). */
export const forSaving = (shapes: FloorShapes): FloorShapes => ({ ...shapes, size: floorSize(shapes.walls, shapes.size), rooms: shapes.rooms.map(({ id, name, label }) => ({ id, name, label })) });
