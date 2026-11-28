import type { ApartmentRow } from "@stayfix/contracts";
import { ChevronRightIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { lazy, Suspense } from "react";

import { FOCUS_RING, LINK, QuietButton } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";
import { ICON_16 } from "@/components/case-group/ui";
import { CITY_MAPS, fallbackMap, frameOf, type LngLat } from "@/components/jobs/city-maps";
import { useStreetMap } from "@/components/jobs/street-index";

const StreetMap = lazy(() => import("@/components/jobs/street-map"));

import { NightBars } from "./apartment-list";
import { buildingFacts, buildingUrgent, nightsWord, tonightWord, type BuildingGroup } from "./apartments";

/**
 * The Apartments map: one city's street map, else its drawing (the Board's own,
 * `components/jobs/city-maps.ts`), a marker per building with its apartments' count
 * and their state in words, dark when an urgent case there has nobody; the chosen building's apartments
 * beside it with the same bars as the list.
 */
export function ApartmentCityMap({ city, buildings, chosen, onChoose }: { city: string; buildings: BuildingGroup[]; chosen: string | null; onChoose: (id: string) => void }) {
  const placed = buildings.filter((b): b is BuildingGroup & { lat: number; lng: number } => b.lat !== null && b.lng !== null);
  const map = CITY_MAPS[city] ?? fallbackMap(placed);
  const f = frameOf(map);
  const pts = (line: LngLat[]) => line.map(([lng, lat]) => `${f.x(lng).toFixed(1)},${f.y(lat).toFixed(1)}`).join(" ");
  // A city with street tiles is a street map; the markers follow its view.
  const street = useStreetMap(city);
  const pos = (lat: number, lng: number) => {
    const p = street.project(lat, lng);
    return p ? { left: `${p.x}px`, top: `${p.y}px` } : { left: `${(f.x(lng) / f.width) * 100}%`, top: `${(f.y(lat) / f.height) * 100}%` };
  };
  const streetMap = street.tileKey && street.index;
  return (
    <div className="amap relative min-w-0 flex-1 overflow-hidden rounded-[20px] border border-border bg-muted/40">
      {streetMap && (
        <Suspense fallback={null}>
          <StreetMap key={street.tileKey} tileKey={street.tileKey!} index={street.index!} bounds={map.bounds} onView={street.onView} />
        </Suspense>
      )}
      {!streetMap && <svg viewBox={`0 0 ${f.width} ${f.height}`} preserveAspectRatio="xMidYMid slice" className="base absolute inset-0 size-full" aria-hidden="true">
        {map.parks.map((p, i) => (
          <polygon key={i} points={pts(p)} className="fill-muted" />
        ))}
        {map.water.map((w, i) => (
          <polyline key={i} points={pts(w.line)} fill="none" className="stroke-input" strokeWidth={w.wide ? 14 : 8} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {map.roads.map((r, i) => (
          <polyline key={i} points={pts(r)} fill="none" className="stroke-background" strokeWidth={6} strokeLinejoin="round" strokeLinecap="round" />
        ))}
      </svg>}
      {(!streetMap || street.on) && placed.map((b) => {
        const facts = buildingFacts(b);
        const urgent = buildingUrgent(b);
        return (
          <div key={b.id} style={pos(b.lat, b.lng)} className="absolute z-[1] flex -translate-x-1/2 -translate-y-full flex-col items-center">
            <button
              type="button"
              aria-pressed={chosen === b.id}
              onClick={() => onChoose(b.id)}
              className={cn(
                "grid cursor-pointer gap-[2px] rounded-2xl border px-3 py-2 text-left text-sm leading-[1.5] whitespace-nowrap shadow-md",
                urgent ? "border-foreground bg-foreground text-background hover:bg-foreground/85" : "border-input bg-card hover:border-foreground hover:bg-muted",
                chosen === b.id && "outline-2 outline-foreground",
                FOCUS_RING,
              )}
            >
              <b className="font-semibold">{b.name}</b>
              <span className="flex items-baseline gap-[6px]">
                <span className="text-base font-bold tabular-nums">{b.rows.length}</span>
                {b.rows.length === 1 ? "apartment" : "apartments"}
              </span>
              <span className={urgent ? "text-background/80" : "text-muted-foreground"}>{facts.line}</span>
            </button>
            <span aria-hidden="true" className="h-3 w-[2px] bg-foreground" />
            <span aria-hidden="true" className="-mt-[2px] size-3 rounded-full border-2 border-card bg-foreground" />
          </div>
        );
      })}
      {!streetMap && (
        <div className="absolute top-4 right-4 flex flex-col gap-2">
          <QuietButton size="compact" aria-label="Zoom in" className="w-9 border-input px-0">
            +
          </QuietButton>
          <QuietButton size="compact" aria-label="Zoom out" className="w-9 border-input px-0">
            −
          </QuietButton>
          <QuietButton size="compact" className="border-input">
            Fit city
          </QuietButton>
        </div>
      )}
      <div className="absolute bottom-4 left-4 z-[2] flex items-center gap-4 rounded-2xl border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
        <span>Number: apartments in the building</span>
        <span className="inline-flex items-center gap-[6px]">
          <span aria-hidden="true" className="h-3 w-5 rounded-[4px] bg-foreground" />
          Urgent case, nobody has taken it
        </span>
      </div>
      {/* The street map says its own credit (MapLibre's attribution: © OpenStreetMap contributors). */}
      {!streetMap && <span className="absolute right-3 bottom-2 text-sm text-muted-foreground">© OpenStreetMap · OpenFreeMap</span>}
    </div>
  );
}

/** The chosen building's apartments: its address, owner and manager, its facts, each apartment with its bars. */
export function BuildingApartments({ building, city, onClose, onOpen, onShowInList }: { building: BuildingGroup; city: string; onClose: () => void; onOpen?: (r: ApartmentRow) => void; onShowInList?: () => void }) {
  const facts = buildingFacts(building);
  return (
    <aside aria-label={building.name} className="flex w-[384px] shrink-0 flex-col gap-3 overflow-hidden rounded-[20px] border border-border p-4 text-sm leading-[1.5]">
      <div className="flex items-start gap-3">
        <div className="grid flex-1 gap-[2px]">
          <b className="text-base font-semibold">{building.name}</b>
          <span className="text-muted-foreground">
            {building.postcode} {city} · {building.owners.join(", ")} · Managed by {building.managers.join(", ")}
          </span>
        </div>
        <QuietButton size="compact" aria-label="Close" onClick={onClose} className="w-9 border-input px-0">
          ×
        </QuietButton>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {facts.staying > 0 && (
          <Status tone="open" size="compact">
            {facts.staying} staying
          </Status>
        )}
        {facts.urgent > 0 && (
          <Status tone="attention" size="compact">
            {facts.urgent} urgent, nobody yet
          </Status>
        )}
        <span className="text-muted-foreground">
          {building.rows.length} {building.rows.length === 1 ? "apartment" : "apartments"}
        </span>
      </div>
      <div className="h-px bg-border" />
      <div>
        <div className="flex justify-between gap-3 border-b border-border px-3 py-1 text-muted-foreground">Next 7 nights</div>
        {building.rows.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={onOpen ? () => onOpen(r) : undefined}
            className={cn("flex w-full cursor-pointer justify-between gap-3 rounded-lg border-b border-border p-3 text-left last:border-b-0 hover:bg-muted", FOCUS_RING)}
          >
            <span className="grid min-w-0 gap-[2px]">
              <b className="font-medium">{r.code}</b>
              <span className="text-muted-foreground">
                {tonightWord(r)}
                {r.maintenance.count > 0 && ` · ${r.maintenance.count} maintenance`}
              </span>
              {r.openCase && !r.openCase.wholeBuilding && (
                <span>
                  <Status tone={r.openCase.status.tone} size="compact">
                    {r.openCase.key} · {r.openCase.waitingFor ?? r.openCase.status.word}
                  </Status>
                </span>
              )}
            </span>
            <span className="flex items-center gap-2">
              <NightBars nights={r.nights} word={nightsWord(r)} />
              <ChevronRightIcon aria-hidden="true" data-row-chevron="" style={ICON_16} className="text-muted-foreground" />
            </span>
          </button>
        ))}
      </div>
      <div className="mt-auto">
        <button type="button" onClick={onShowInList} className={LINK}>
          Show these in the list
        </button>
      </div>
    </aside>
  );
}
