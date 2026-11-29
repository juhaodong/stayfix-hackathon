import type { FloorShapes, MarkerAnchor, MarkerPlace, PlanFurniture, PlanOpening, PlanRoom, PlanWall, Point } from "./floor-plan.js";

/**
 * The floor plan's geometry, pure and shared by the api and the editor: which areas the walls
 * enclose (rooms), where a marker is in words, and whether a text carries a code.
 */

const EPS = 0.02;
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Shoelace area, signed (screen coordinates, y down). */
function signedArea(poly: Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]!;
    const [x2, y2] = poly[(i + 1) % poly.length]!;
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

export function pointInPolygon(p: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from `p` to the segment a–b, and the foot of the perpendicular. */
export function toSegment(p: Point, a: Point, b: Point): { d: number; foot: Point; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const foot: Point = [a[0] + t * dx, a[1] + t * dy];
  return { d: dist(p, foot), foot, t };
}

/** Where two segments cross (parameters on each), or null. */
function crossing(a: Point, b: Point, c: Point, d: Point): { t: number; u: number } | null {
  const r: Point = [b[0] - a[0], b[1] - a[1]];
  const s: Point = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t > -1e-6 && t < 1 + 1e-6 && u > -1e-6 && u < 1 + 1e-6 ? { t, u } : null;
}

export type Face = { polygon: Point[]; area: number };
export type FoundRooms = {
  /** Every area the walls enclose, smallest first. */
  faces: Face[];
  /** The rooms as stored: their names and labels, with the polygon and area of the face around each label. */
  rooms: PlanRoom[];
  /** Wall ends that touch nothing: where a room is not closed yet. */
  gaps: Point[];
};

/**
 * Which areas the walls enclose. Walls are centre lines; they are split where they meet or cross, the
 * faces of that drawing are walked, and the outside is dropped. Doors, openings and windows sit on walls,
 * so they never break a boundary: what walls and doors enclose is a room. Each face takes the name of the
 * room whose label is inside it. Pure.
 */
export function findRooms(shapes: Pick<FloorShapes, "walls" | "rooms">): FoundRooms {
  // 1. Points on each wall where it is split: its ends, other walls' ends on it, crossings.
  const cuts = shapes.walls.map(() => [0, 1] as number[]);
  shapes.walls.forEach((w, i) => {
    shapes.walls.forEach((v, j) => {
      if (j <= i) return;
      const x = crossing(w.from, w.to, v.from, v.to);
      if (x) {
        cuts[i]!.push(x.t);
        cuts[j]!.push(x.u);
        return;
      }
      // Touching without crossing (collinear or a near miss within EPS): an end on the other wall.
      for (const [p, k, seg] of [
        [v.from, i, w],
        [v.to, i, w],
        [w.from, j, v],
        [w.to, j, v],
      ] as [Point, number, PlanWall][]) {
        const s = toSegment(p, seg.from, seg.to);
        if (s.d < EPS) cuts[k]!.push(s.t);
      }
    });
  });
  // 2. Nodes (merged within EPS) and edges between consecutive cuts.
  const nodes: Point[] = [];
  const nodeOf = (p: Point): number => {
    const i = nodes.findIndex((n) => dist(n, p) < EPS);
    if (i >= 0) return i;
    nodes.push([round(p[0], 3), round(p[1], 3)]);
    return nodes.length - 1;
  };
  const edges = new Set<string>();
  const adj = new Map<number, Set<number>>();
  const link = (a: number, b: number) => {
    if (a === b) return;
    edges.add(a < b ? `${a}:${b}` : `${b}:${a}`);
    (adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b);
    (adj.get(b) ?? adj.set(b, new Set()).get(b)!).add(a);
  };
  shapes.walls.forEach((w, i) => {
    const ts = [...new Set(cuts[i]!.map((t) => Math.round(Math.max(0, Math.min(1, t)) * 1e6) / 1e6))].sort((a, b) => a - b);
    const at = (t: number): Point => [w.from[0] + (w.to[0] - w.from[0]) * t, w.from[1] + (w.to[1] - w.from[1]) * t];
    for (let k = 1; k < ts.length; k++) link(nodeOf(at(ts[k - 1]!)), nodeOf(at(ts[k]!)));
  });
  // 3. Around each node, its neighbours by angle; walk every directed edge once.
  const angle = (a: number, b: number) => Math.atan2(nodes[b]![1] - nodes[a]![1], nodes[b]![0] - nodes[a]![0]);
  const around = new Map<number, number[]>();
  for (const [n, set] of adj) around.set(n, [...set].sort((x, y) => angle(n, x) - angle(n, y)));
  const used = new Set<string>();
  const faces: Face[] = [];
  const signed: number[] = [];
  for (const [a, list] of around)
    for (const b of list) {
      if (used.has(`${a}>${b}`)) continue;
      const poly: number[] = [];
      let [u, v] = [a, b];
      for (let guard = 0; guard < 4 * edges.size + 4 && !used.has(`${u}>${v}`); guard++) {
        used.add(`${u}>${v}`);
        poly.push(u);
        const ring = around.get(v)!;
        const back = ring.indexOf(u);
        // The next edge turns as far as it can the same way every time: one face at a time.
        const w = ring[(back - 1 + ring.length) % ring.length]!;
        [u, v] = [v, w];
      }
      const pts = poly.map((i) => nodes[i]!);
      faces.push({ polygon: pts, area: Math.abs(signedArea(pts)) });
      signed.push(signedArea(pts));
    }
  // 4. The outside of each drawing turns the other way round: the largest face's sign is the outside's.
  let outer = 0;
  signed.forEach((s, i) => (Math.abs(s) > Math.abs(signed[outer]!) ? (outer = i) : null));
  const outsideSign = Math.sign(signed[outer] ?? 1);
  const inner = faces
    .map((f, i) => ({ ...f, s: signed[i]! }))
    .filter((f) => Math.sign(f.s) !== outsideSign && f.area > 0.05)
    .map((f) => {
      // The floor area is inside the walls' faces, not their centre lines: each edge moves in by half its wall.
      const floor = insetByWalls(f.polygon, shapes.walls, Math.sign(f.s));
      return { polygon: f.polygon, area: round(Math.abs(signedArea(floor)), 1) };
    })
    .sort((x, y) => x.area - y.area);
  const rooms = shapes.rooms.map(({ polygon: _p, area: _a, ...r }) => {
    const face = inner.find((f) => pointInPolygon(r.label, f.polygon));
    return face ? { ...r, polygon: face.polygon, area: face.area } : r;
  });
  const gaps = [...adj].filter(([, set]) => set.size === 1).map(([n]) => nodes[n]!);
  return { faces: inner, rooms, gaps };
}

/** Drops corners where the outline goes straight on (a wall split by a T-junction). */
function simplify(poly: Point[]): Point[] {
  return poly.filter((p, i) => {
    const a = poly[(i - 1 + poly.length) % poly.length]!;
    const b = poly[(i + 1) % poly.length]!;
    return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-6;
  });
}

/** The outline moved inwards by half of each edge's wall thickness (`sign`: the face's turning sign). */
function insetByWalls(polygon: Point[], walls: readonly PlanWall[], sign: number): Point[] {
  const poly = simplify(polygon);
  const n = poly.length;
  if (n < 3) return polygon;
  // Each edge as a line moved inwards: the inside is to the left when the face turns positive (y down).
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n]!;
    const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const wall = walls.map((w) => ({ w, d: toSegment(mid, w.from, w.to).d })).sort((x, y) => x.d - y.d)[0];
    const half = wall && wall.d < EPS * 2 ? wall.w.thick / 2 : 0;
    const len = dist(a, b) || 1;
    const nx = ((b[1] - a[1]) / len) * -sign;
    const ny = ((a[0] - b[0]) / len) * -sign;
    return { a: [a[0] + nx * half, a[1] + ny * half] as Point, b: [b[0] + nx * half, b[1] + ny * half] as Point };
  });
  return lines.map((l, i) => {
    const prev = lines[(i - 1 + n) % n]!;
    const r: Point = [prev.b[0] - prev.a[0], prev.b[1] - prev.a[1]];
    const q: Point = [l.b[0] - l.a[0], l.b[1] - l.a[1]];
    const den = r[0] * q[1] - r[1] * q[0];
    if (Math.abs(den) < 1e-9) return l.a;
    const t = ((l.a[0] - prev.a[0]) * q[1] - (l.a[1] - prev.a[1]) * q[0]) / den;
    return [prev.a[0] + r[0] * t, prev.a[1] + r[1] * t] as Point;
  });
}

/** Where an opening is, on its wall: its two edges and its middle. */
export function openingEnds(o: PlanOpening, walls: readonly PlanWall[]): { a: Point; b: Point; mid: Point } | null {
  const w = walls.find((x) => x.id === o.wall);
  if (!w) return null;
  const L = dist(w.from, w.to) || 1;
  const p = (s: number): Point => [w.from[0] + ((w.to[0] - w.from[0]) * s) / L, w.from[1] + ((w.to[1] - w.from[1]) * s) / L];
  const a = p(o.at);
  const b = p(o.at + o.len);
  return { a, b, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
}

const centre = (f: PlanFurniture): Point => [f.x + f.w / 2, f.y + f.h / 2];
const roomAt = (shapes: Pick<FloorShapes, "rooms">, p: Point) => shapes.rooms.find((r) => r.polygon && pointInPolygon(p, r.polygon));

/**
 * Where a marker is, in words the guest reads: its room, the furniture it hangs on, and the
 * nearest door or named piece of furniture within 1.5 m with which side of it the marker is on (doors
 * first: a guest who comes in sees them). Beside the entrance, left and right are as the guest walks in;
 * beside anything else, as seen facing the wall nearest to it from inside the room.
 * Rooms must carry their polygons (`findRooms` on save). Pure.
 */
export function placeOf(marker: { x: number; y: number; anchor: MarkerAnchor | null }, shapes: FloorShapes, floor: string): MarkerPlace {
  const p: Point = [marker.x, marker.y];
  const room = roomAt(shapes, p) ?? null;
  const anchorF = marker.anchor ? shapes.furniture.find((f) => f.id === marker.anchor!.furnitureId) : undefined;
  const anchor = anchorF && marker.anchor ? { name: anchorF.name, rel: marker.anchor.rel } : null;
  const near = (q: Point) => dist(p, q) <= 1.5;
  const sameRoom = (q: Point) => !room || roomAt(shapes, q)?.id === room.id;
  const doors = shapes.openings
    .filter((o) => o.type === "door" && (o.name || o.entrance))
    .flatMap((o) => {
      const e = openingEnds(o, shapes.walls);
      if (!e || !near(e.mid)) return [];
      // The way in: the side the entrance door swings to is inside (`opens`, looking along its wall); an
      // entrance without a swing (an archway) looks towards the floor's middle.
      const w = shapes.walls.find((x) => x.id === o.wall)!;
      const L = dist(w.from, w.to) || 1;
      const n: Point = [(w.to[1] - w.from[1]) / L, -(w.to[0] - w.from[0]) / L];
      const mid: Point = [shapes.size[0] / 2, shapes.size[1] / 2];
      const sign = o.opens ? (o.opens === "left" ? 1 : -1) : (mid[0] - e.mid[0]) * n[0] + (mid[1] - e.mid[1]) * n[1] >= 0 ? 1 : -1;
      return [{ name: o.name ?? "front door", at: e.mid, inward: o.entrance ? ([n[0] * sign, n[1] * sign] as Point) : undefined }];
    });
  // Not the piece it hangs on, nor one it stands on or is (a washing machine's marker on the machine).
  const under = (f: PlanFurniture) => p[0] >= f.x - 0.15 && p[0] <= f.x + f.w + 0.15 && p[1] >= f.y - 0.15 && p[1] <= f.y + f.h + 0.15;
  const pieces = shapes.furniture.filter((f) => f.id !== anchorF?.id && !under(f) && near(centre(f)) && sameRoom(centre(f))).map((f) => ({ name: f.name, at: centre(f) }));
  const byDistance = (x: { at: Point }, y: { at: Point }) => dist(p, x.at) - dist(p, y.at);
  const mark: { name: string; at: Point; inward?: Point } | undefined = [...doors].sort(byDistance)[0] ?? [...pieces].sort(byDistance)[0];
  let landmark: MarkerPlace["landmark"] = null;
  if (mark?.inward) {
    // The entrance: left and right as the guest walks in through it (facing into the floor).
    const right: Point = [-mark.inward[1], mark.inward[0]];
    const along = (p[0] - mark.at[0]) * right[0] + (p[1] - mark.at[1]) * right[1];
    landmark = { name: mark.name, side: along > 0.15 ? "right of" : along < -0.15 ? "left of" : "next to" };
  } else if (mark) {
    // The wall the marker (or the furniture it hangs on) is against, faced from inside the room.
    const ref = anchorF ? centre(anchorF) : p;
    const wall = shapes.walls
      .map((w) => ({ w, s: toSegment(ref, w.from, w.to) }))
      .sort((a, b) => a.s.d - b.s.d)[0];
    let side: "left of" | "right of" | "next to" = "next to";
    if (wall && wall.s.d <= 1) {
      const face: Point = [wall.s.foot[0] - ref[0], wall.s.foot[1] - ref[1]];
      const right: Point = [-face[1], face[0]]; // screen coordinates (y down): facing north, right is east
      const n = Math.hypot(...right) || 1;
      const along = ((p[0] - mark.at[0]) * right[0] + (p[1] - mark.at[1]) * right[1]) / n;
      side = along > 0.15 ? "right of" : along < -0.15 ? "left of" : "next to";
    }
    landmark = { name: mark.name, side };
  }
  return { floor, room: room?.name ?? null, anchor, landmark };
}

/** Letters and digits only, lower-case: "12.34/56" → "123456", "Kreuz 2024!" → "kreuz2024". */
export const alphanumericOnly = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

/**
 * Whether a text a person reads on the plan is free of codes (no code is ever written on the
 * plan): no run of 4–8 digits (also split by spaces, dashes, dots, slashes or any other separator) and
 * none of the apartment's codes, the current ones or any it had, compared on letters and digits only. Pure.
 */
export function codeFree(text: string, codes: readonly string[]): boolean {
  if (/(^|\D)\d{4,8}(\D|$)/.test(text.replace(/(\d)[^\p{L}\p{N}]+(?=\d)/gu, "$1"))) return false;
  const flat = alphanumericOnly(text);
  return !codes.some((c) => {
    const code = alphanumericOnly(c);
    return code.length >= 3 && flat.includes(code);
  });
}

/** "Shoe cabinet" → "shoe cabinet"; an abbreviation stays as it is ("WC"). */
const lower = (s: string) => (s.length > 1 && s === s.toUpperCase() ? s : s.charAt(0).toLowerCase() + s.slice(1));

/**
 * A marker's place as one sentence, in English (the console says it; Fixie says it in the guest's
 * language from the same parts): "In the hallway, above the shoe cabinet, left of the front door." Pure.
 */
export function placeSentence(p: MarkerPlace): string {
  const parts = [p.room ? `in the ${lower(p.room)}` : null, p.anchor ? `${p.anchor.rel} the ${lower(p.anchor.name)}` : null, p.landmark ? `${p.landmark.side} the ${lower(p.landmark.name)}` : null].filter(Boolean) as string[];
  if (!parts.length) return "";
  const s = parts.join(", ");
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;
}
