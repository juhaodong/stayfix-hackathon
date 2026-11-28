import { describe, expect, it } from "vitest";

import { tileKeyOf, type TileIndex } from "./street-index";
import { OSM_ATTRIBUTION, streetStyle } from "./street-style";

const index: TileIndex = { build: "20261127", minZoom: 10, maxZoom: 16, cities: { berlin: { west: 13.3, east: 13.5, north: 52.575, south: 52.45 } } };

describe("the street map", () => {
  it("only a city with tiles is a street map; the others keep the drawing", () => {
    expect(tileKeyOf(index, "Berlin")).toBe("berlin");
    expect(tileKeyOf(index, "Hamburg")).toBeNull();
    expect(tileKeyOf(null, "Berlin")).toBeNull();
  });

  it("reads everything from this console's /tiles/, keeps the OpenStreetMap credit, grey by day and dark by night", () => {
    const light = streetStyle("http://localhost:5174", "berlin", index, false);
    const source = light.sources.protomaps as { tiles: string[]; attribution: string; minzoom: number; maxzoom: number; bounds: number[] };
    expect(source.tiles).toEqual(["http://localhost:5174/tiles/berlin/{z}/{x}/{y}.mvt"]);
    expect([source.minzoom, source.maxzoom]).toEqual([10, 16]);
    expect(source.bounds).toEqual([13.3, 52.45, 13.5, 52.575]);
    expect(source.attribution).toBe(OSM_ATTRIBUTION);
    expect(OSM_ATTRIBUTION).toContain("© OpenStreetMap contributors");
    expect(light.glyphs).toBe("http://localhost:5174/tiles/fonts/{fontstack}/{range}.pbf");
    expect(light.sprite).toBe("http://localhost:5174/tiles/sprites/v4/grayscale");
    expect(light.layers.length).toBeGreaterThan(20);
    expect(streetStyle("http://localhost:5174", "berlin", index, true).sprite).toBe("http://localhost:5174/tiles/sprites/v4/dark");
    // Nothing reaches out of the console: no other host in the style.
    expect(JSON.stringify(light).match(/https?:\/\/[^"/]+/g)?.filter((h) => !h.startsWith("http://localhost:5174") && !h.includes("openstreetmap.org"))).toEqual([]);
  });
});
