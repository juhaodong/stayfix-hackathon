/**
 * The floor plan's geometry, pure. Rooms are what walls (with their doors) enclose; a marker's
 * place in words; the words guests use for each kind; no code on the plan.
 */
import { readFileSync } from "node:fs";
import { codeFree, FloorShapes, findRooms, kindsIn, placeOf, placeSentence } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

const floors = JSON.parse(readFileSync(new URL("../../../data/stayfix/floor_plans.json", import.meta.url), "utf8")) as { id: string; name: string; shapes: unknown; markers: { id: string; x: number; y: number; anchor: { furnitureId: string; rel: "above" } | null }[] }[];
const apt = floors.find((f) => f.id === "fpl-a80ad1790001")!;
const shapes = FloorShapes.parse(apt.shapes);
const withRooms = { ...shapes, rooms: findRooms(shapes).rooms };

describe("findRooms", () => {
  it("the seed's apartment: five rooms with their floor areas, nothing open", () => {
    const r = findRooms(shapes);
    expect(r.rooms.map((x) => [x.name, x.area])).toEqual([
      ["Living room with kitchen", 15.4],
      ["Bedroom", 15.4],
      ["Bathroom", 7.2],
      ["Hallway", 5.9],
      ["Gallery", 8.5],
    ]);
    expect(r.gaps).toEqual([]);
  });

  it("a wall taken out merges two rooms; a wall cut short leaves a gap, and the two rooms are one area", () => {
    const merged = findRooms({ ...shapes, walls: shapes.walls.filter((w) => w.id !== "w4") });
    expect(merged.faces.length).toBe(4);
    expect(merged.rooms.find((x) => x.name === "Hallway")!.area).toBeGreaterThan(14);
    const short = findRooms({ ...shapes, walls: shapes.walls.map((w) => (w.id === "w4" ? { ...w, to: [5.5, 5.4] as [number, number] } : w)) });
    expect(short.gaps).toEqual([[5.5, 5.4]]);
    expect(short.rooms.find((x) => x.name === "Gallery")!.area).toBe(short.rooms.find((x) => x.name === "Hallway")!.area);
  });

  it("an L-shaped room is one room", () => {
    const L = findRooms({
      walls: [
        { id: "a", from: [0, 0], to: [4, 0], thick: 0.1 },
        { id: "b", from: [4, 0], to: [4, 2], thick: 0.1 },
        { id: "c", from: [4, 2], to: [2, 2], thick: 0.1 },
        { id: "d", from: [2, 2], to: [2, 4], thick: 0.1 },
        { id: "e", from: [2, 4], to: [0, 4], thick: 0.1 },
        { id: "f", from: [0, 4], to: [0, 0], thick: 0.1 },
      ],
      rooms: [{ id: "r", name: "Living", label: [1, 3] }],
    });
    expect(L.faces.length).toBe(1);
    expect(L.rooms[0]!.polygon!.length).toBe(6);
  });
});

describe("placeOf", () => {
  const at = (id: string) => placeOf(apt.markers.find((m) => m.id === id)!, withRooms, apt.name);
  it("the fuse box: the hallway, above the shoe cabinet, right of the front door (as the guest walks in)", () => {
    expect(at("pmk-a80ad1790000")).toEqual({ floor: "Apartment · 3rd floor", room: "Hallway", anchor: { name: "Shoe cabinet", rel: "above" }, landmark: { name: "Front door", side: "right of" } });
    // The router on the cabinet on the other side of the door: left of it, walking in.
    expect(at("pmk-a80ad1790001").landmark).toEqual({ name: "Front door", side: "left of" });
    // The door's own swing says which side is in, not the floor's middle: a floor whose middle lies
    // outside the hallway (an L, a recessed entrance) reads the same.
    const odd = { ...withRooms, size: [9, 20] as [number, number] };
    expect(placeOf(apt.markers.find((m) => m.id === "pmk-a80ad1790000")!, odd, apt.name).landmark).toEqual({ name: "Front door", side: "right of" });
  });
  it("the boiler: in the bathroom next to the washbasin, left of the WC", () => {
    expect(at("pmk-a80ad1790004")).toMatchObject({ room: "Bathroom", anchor: { name: "Washbasin", rel: "next to" }, landmark: { name: "WC", side: "left of" } });
  });
  it("says the place as one sentence, leaving out what is not known", () => {
    expect(placeSentence(at("pmk-a80ad1790000"))).toBe("In the hallway, above the shoe cabinet, right of the front door.");
    expect(placeSentence({ floor: "x", room: null, anchor: null, landmark: null })).toBe("");
    expect(placeSentence({ floor: "x", room: "Bathroom", anchor: null, landmark: null })).toBe("In the bathroom.");
  });
  it("a marker on a piece of furniture never names that piece as its own landmark", () => {
    const fridge = withRooms.furniture.find((f) => f.id === "f_fridge")!;
    const onIt = { x: fridge.x + fridge.w / 2, y: fridge.y + fridge.h / 2, anchor: null };
    const place = placeOf(onIt, withRooms, apt.name);
    expect(place.landmark).not.toBeNull();
    expect(place.landmark!.name).not.toBe(fridge.name);
  });
});

describe("words", () => {
  it("names the kind in German, English, French; the longest phrase wins", () => {
    expect(kindsIn("Wo ist der Sicherungskasten?")).toEqual(["fuse_box"]);
    expect(kindsIn("Where is the main water valve?")[0]).toBe("water_main");
    expect(kindsIn("Où est le tableau électrique ?")).toEqual(["fuse_box"]);
    expect(kindsIn("Is there an iron?")).toEqual(["iron"]);
    expect(kindsIn("Where can I buy bread?")).toEqual([]);
  });
});

describe("codeFree", () => {
  it("refuses 4–8 digits and any of the apartment's codes, keeps everything else", () => {
    expect(codeFree("Switches up = on.", ["482915"])).toBe(true);
    expect(codeFree("Floor 1, door 3", [])).toBe(true);
    expect(codeFree("Try 4821", [])).toBe(false);
    expect(codeFree("12-34-56", [])).toBe(false);
    expect(codeFree("12 34 56", [])).toBe(false);
    expect(codeFree("Box 4 82 9", [])).toBe(false);
    expect(codeFree("the wifi is Kreuz2024!", ["Kreuz2024!"])).toBe(false);
  });
});
