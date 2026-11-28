import "maplibre-gl/dist/maplibre-gl.css";

import { MinusIcon, PlusIcon } from "@stayfix/ui/compound/icon";
import { useTheme } from "@stayfix/ui/compound/theme-provider";
import { Map as MapLibre, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef } from "react";

import { IB } from "@/components/case-group/ui";

import type { CityMap } from "./city-maps";
import type { TileIndex } from "./street-index";
import { streetStyle } from "./street-style";

/**
 * The street map: OpenStreetMap vector tiles for the cities that have them, served
 * from this console's own `/tiles/` (`scripts/map-tiles.mjs` puts them there; never a tile service, a
 * key or the network at run time), drawn in Protomaps' grey style. A city without tiles keeps the drawn
 * map (`city-maps.ts`). The buildings and technicians stay the console's own markers, placed on top.
 */

// MapLibre draws in a worker of its own module; Vite serves it as a file (and does not pre-bundle maplibre-gl).
setWorkerUrl(workerUrl);

/**
 * The map itself, filling its container. It opens on the city as the drawn map frames it (`bounds`),
 * can be moved within the city's tiles, and tells its owner when the view changes so the markers follow.
 */
export function StreetMap({ tileKey, index, bounds, onView }: { tileKey: string; index: TileIndex; bounds: CityMap["bounds"]; onView: (map: MapLibre) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const view = useRef(onView);
  view.current = onView;

  useEffect(() => {
    if (!box.current) return;
    const tiles = index.cities[tileKey]!;
    const m = new MapLibre({
      container: box.current,
      style: streetStyle(window.location.origin, tileKey, index, dark),
      bounds: [bounds.west, bounds.south, bounds.east, bounds.north],
      maxBounds: [tiles.west, tiles.south, tiles.east, tiles.north],
      minZoom: index.minZoom,
      maxZoom: index.maxZoom + 2,
      attributionControl: { compact: false },
      dragRotate: false,
      pitchWithRotate: false,
    });
    m.touchZoomRotate.disableRotation();
    const tell = () => view.current(m);
    m.on("move", tell);
    m.on("resize", tell);
    m.once("load", tell);
    map.current = m;
    tell();
    // MapLibre follows the window, not its container: the panel grows after the first paint (and is dragged).
    // The first real size frames the city again.
    let framed = false;
    const ro = new ResizeObserver(() => {
      m.resize();
      const { clientWidth: w, clientHeight: h } = m.getContainer();
      if (!framed && w > 0 && h > 0) {
        framed = true;
        m.fitBounds([bounds.west, bounds.south, bounds.east, bounds.north], { duration: 0 });
      }
    });
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      map.current = null;
      m.remove();
    };
    // The map is made once per city; the theme swaps its style below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tileKey, index]);

  useEffect(() => {
    map.current?.setStyle(streetStyle(window.location.origin, tileKey, index, dark));
  }, [dark, tileKey, index]);

  return (
    <>
      {/* MapLibre makes its container `position: relative`: the container fills a wrapper that is placed. */}
      {/* The OpenStreetMap credit is a link as the console draws links: underlined. */}
      <div className="absolute inset-0 [&_.maplibregl-ctrl-attrib_a]:!underline [&_.maplibregl-ctrl-attrib_a]:underline-offset-[3px]">
        <div ref={box} className="size-full" data-street-map={tileKey} />
      </div>
      <div className="absolute top-4 right-4 z-10 flex flex-col gap-2">
        <button type="button" aria-label="Zoom in" title="Zoom in" className={IB + " bg-background"} onClick={() => map.current?.zoomIn()}>
          <PlusIcon />
        </button>
        <button type="button" aria-label="Zoom out" title="Zoom out" className={IB + " bg-background"} onClick={() => map.current?.zoomOut()}>
          <MinusIcon />
        </button>
      </div>
    </>
  );
}

/** Loaded only when a street map is shown (`lazy` in its pages): MapLibre stays out of the console's first load. */
export default StreetMap;
