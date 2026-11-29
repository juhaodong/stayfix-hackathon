/** The demo apartments' plans: a marker's note never names a room other than the one it is drawn in. */
import { findRooms, FloorShapes, placeOf } from "@stayfix/contracts";
import { expect, it } from "vitest";
import { readFloorPlans } from "../src/seed/pack.js";

const ROOM_WORDS = ["kitchen", "bathroom", "bedroom", "living room", "hallway", "gallery", "balcony", "cellar", "utility room"];

it("every marker's note names only its own room", () => {
  const wrong: string[] = [];
  for (const f of readFloorPlans() as { id: string; name: string; shapes: unknown; markers: { id: string; name: string; note: string; x: number; y: number; anchor: null }[] }[]) {
    const parsed = FloorShapes.parse(f.shapes);
    const shapes = { ...parsed, rooms: findRooms(parsed).rooms };
    for (const m of f.markers) {
      const room = placeOf(m, shapes, f.name).room?.toLowerCase();
      // Outside any room (the entrance area) the note is the only place given; "for the living room" is a use, not a place.
      if (!room) continue;
      const named = ROOM_WORDS.filter((w) => new RegExp(`(?<!for the )\\b${w}\\b`, "i").test(m.note));
      const elsewhere = named.filter((w) => !room.includes(w));
      if (elsewhere.length) wrong.push(`${f.id} ${m.id} ${m.name}: in "${room}", note "${m.note}"`);
    }
  }
  expect(wrong).toEqual([]);
});
