import { findRooms, FloorShapes, type PlanWall, type Point } from "@stayfix/contracts";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { chainWalls, floorSize, forSaving, insidePoint, outerCentreLine, placeOpening, snapFurniture, snapWallPoint, turn, unnamedAreas, withoutWall } from "./plan-editor-model";

const seed = (JSON.parse(readFileSync(new URL("../../../../../data/stayfix/floor_plans.json", import.meta.url), "utf8")) as { id: string; shapes: unknown }[]).find((f) => f.id === "fpl-a80ad1790001")!;
const seeded = FloorShapes.parse(seed.shapes);

/** Clicks of the inner-wall tool, as the editor turns them into a wall. */
function innerWall(walls: PlanWall[], a: Point, b: Point): PlanWall {
  const from = snapWallPoint(a, walls, { toWalls: true });
  const to = snapWallPoint(b, walls, { prev: from, toWalls: true });
  return chainWalls([from, to], false, "inner", [`i${walls.length}`])[0]!;
}

describe("redrawing the seed's apartment floor from empty", () => {
  it("the inside corners and four inner walls give the seed's walls and its five rooms", () => {
    // The outer wall drawn along its inside face: 0/9 × 0/6, closed.
    const corners: Point[] = [[0, 0], [9, 0], [9, 6], [0, 6]].map((p, i, all) => snapWallPoint(p as Point, [], { prev: i ? (all[i - 1] as Point) : undefined, toWalls: false }));
    const centre = outerCentreLine(corners, true, [4.5, 3]);
    const walls: PlanWall[] = chainWalls(centre, true, "outer", ["n", "e", "s", "w"]);
    expect(walls.map((w) => [w.from, w.to])).toEqual([
      [[-0.12, -0.12], [9.12, -0.12]],
      [[9.12, -0.12], [9.12, 6.12]],
      [[9.12, 6.12], [-0.12, 6.12]],
      [[-0.12, 6.12], [-0.12, -0.12]],
    ]);
    // The inner walls, clicked roughly: each end lands on the wall it meets.
    walls.push(innerWall(walls, [0.05, 3.52], [8.97, 3.49]));
    walls.push(innerWall(walls, [4.51, 0.04], [4.5, 3.46]));
    walls.push(innerWall(walls, [3.02, 3.5], [3, 5.96]));
    walls.push(innerWall(walls, [5.5, 3.55], [5.52, 6.03]));
    expect(walls.slice(4).map((w) => [w.from, w.to])).toEqual([
      [[-0.12, 3.5], [9.12, 3.5]],
      [[4.5, -0.12], [4.5, 3.5]],
      [[3, 3.5], [3, 6.12]],
      [[5.5, 3.5], [5.5, 6.12]],
    ]);
    expect(floorSize(walls, [10, 8])).toEqual([9, 6]);
    // Every area is closed and unnamed until it is named.
    expect(unnamedAreas({ walls, rooms: [] }).map((a) => a.area).sort((a, b) => a - b)).toEqual([5.9, 7.2, 8.5, 15.4, 15.4]);
    const rooms = seeded.rooms.map((r) => ({ id: r.id, name: r.name, label: r.label }));
    const found = findRooms({ walls, rooms });
    expect(found.rooms.map((r) => [r.name, r.area])).toEqual([
      ["Living room with kitchen", 15.4],
      ["Bedroom", 15.4],
      ["Bathroom", 7.2],
      ["Hallway", 5.9],
      ["Gallery", 8.5],
    ]);
    expect(found.gaps).toEqual([]);
    // What the editor saves passes the stored shape.
    expect(() => FloorShapes.parse(forSaving({ size: [10, 8], walls, openings: [], rooms, furniture: [] }))).not.toThrow();
  });

  it("an open outer chain is offset away from the floor's middle; a wall cut short leaves a gap", () => {
    expect(outerCentreLine([[0, 0], [4, 0]], false, [2, 2])).toEqual([[0, -0.12], [4, -0.12]]);
    const walls = chainWalls(outerCentreLine([[0, 0], [4, 0], [4, 3]], false, [2, 2]), false, "outer", ["a", "b"]);
    expect(findRooms({ walls, rooms: [] }).gaps.length).toBe(2);
  });

  it("a click squares to the last point unless Shift is held", () => {
    expect(snapWallPoint([3.04, 1.13], [], { prev: [0, 1], toWalls: false })).toEqual([3, 1]);
    expect(snapWallPoint([3.04, 1.33], [], { prev: [0, 1], free: true, toWalls: false })).toEqual([3, 1.3]);
  });
});

describe("doors, windows and furniture", () => {
  const shapes = FloorShapes.parse({ ...seeded, openings: [], furniture: [] });

  it("a door sits on the nearest wall, centred where dropped, and opens to that side; the entrance opens inwards", () => {
    const r = placeOpening(shapes, [3.8, 3.4], "door");
    expect(r).toMatchObject({ opening: { type: "door", wall: "w2", len: 0.8, hinge: "start" } });
    if (!("opening" in r)) throw new Error();
    // 3.92 m from the wall's start (-0.12), less half the door, on 5 cm.
    expect(r.opening.at).toBe(3.5);
    // w2 runs west to east: its left (y down) is north, where the door was dropped.
    expect(r.opening.opens).toBe("left");
    expect(placeOpening(shapes, [3.8, 3.6], "door")).toMatchObject({ opening: { opens: "right" } });
    // The south wall runs west to east: the floor's middle is on its left, as the seed's own front door opens.
    expect(placeOpening(shapes, [4, 6.2], "entrance")).toMatchObject({ opening: { entrance: true, wall: "w_s", opens: "left" } });
  });

  it("refuses a window on an inner wall, a second entrance, a spot taken, and a drop far from any wall", () => {
    expect(placeOpening(shapes, [2, 3.5], "window")).toMatchObject({ error: "Windows go on outer walls only." });
    expect(placeOpening(seeded, [6, 6.1], "entrance")).toMatchObject({ error: expect.stringContaining("has its entrance already") });
    expect(placeOpening(seeded, [3.75 + 0.12 + 0.45, 6.12], "door")).toMatchObject({ error: "Something is in that spot on the wall already." });
    expect(placeOpening(shapes, [2, 2], "door")).toMatchObject({ error: "Drop it on a wall." });
  });

  it("furniture snaps to the grid and against a wall's inside face; a quarter turn swaps its sides round its middle", () => {
    // A bed dropped 8 cm from the inside of the west wall (x = 0) goes against it.
    expect(snapFurniture({ x: 0.08, y: 1.03, w: 1.6, h: 2 }, shapes.walls)).toEqual({ x: 0, y: 1, w: 1.6, h: 2 });
    // Against the east side of the inner wall at x = 4.5 (face 4.55).
    expect(snapFurniture({ x: 4.62, y: 0.5, w: 0.6, h: 1.8 }, shapes.walls)).toMatchObject({ x: 4.55 });
    expect(turn({ id: "f", type: "bed2", name: "Bed", x: 1, y: 1, w: 1.6, h: 2, rot: 0 })).toEqual({ id: "f", type: "bed2", name: "Bed", x: 0.8, y: 1.2, w: 2, h: 1.6, rot: 90 });
    expect(turn({ id: "f", type: "bed2", name: "Bed", x: 1, y: 1, w: 1.6, h: 2, rot: 0 }, -1).rot).toBe(270);
  });

  it("a wall taken out takes its doors with it; an L-shaped room's name goes inside it", () => {
    expect(withoutWall(seeded, "w3").openings.some((o) => o.wall === "w3")).toBe(false);
    const L: Point[] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];
    const p = insidePoint(L);
    expect(p[0] < 1 || p[1] < 1).toBe(true);
  });
});
