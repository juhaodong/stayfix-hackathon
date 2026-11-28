import { layers, namedFlavor } from "@protomaps/basemaps";
import type { StyleSpecification } from "maplibre-gl";

import type { TileIndex } from "./street-index";

/** The street map's style, apart from MapLibre itself so it can be tested anywhere. */

export const OSM_ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>';

/** The style: one vector source from `/tiles/<city>/`, the local glyphs and sprite, Protomaps' grey (or dark) layers in English. */
export function streetStyle(origin: string, key: string, index: TileIndex, dark: boolean): StyleSpecification {
  const flavor = dark ? "dark" : "grayscale";
  const box = index.cities[key]!;
  return {
    version: 8,
    glyphs: `${origin}/tiles/fonts/{fontstack}/{range}.pbf`,
    sprite: `${origin}/tiles/sprites/v4/${flavor}`,
    sources: {
      protomaps: {
        type: "vector",
        tiles: [`${origin}/tiles/${key}/{z}/{x}/{y}.mvt`],
        minzoom: index.minZoom,
        maxzoom: index.maxZoom,
        bounds: [box.west, box.south, box.east, box.north],
        attribution: OSM_ATTRIBUTION,
      },
    },
    layers: layers("protomaps", namedFlavor(flavor), { lang: "en" }),
  };
}

