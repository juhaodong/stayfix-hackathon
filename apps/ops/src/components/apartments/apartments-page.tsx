import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import type { ApartmentRow } from "@stayfix/contracts";

import { ApartmentsHeader, ApartmentTable, NightsLegend, type ApartmentsView } from "./apartment-list";
import { ApartmentCityMap, BuildingApartments } from "./apartment-map";
import { buildingsOf, buildingUrgent, citySummary, filtered, searched, stateCounts, type StateKey } from "./apartments";
import { apartmentCitiesQuery, apartmentRowsQuery } from "./queries";

/**
 * The Apartments page: a list or a map of one city's apartments,
 * the viewer's own city first. Drawn as one panel.
 * `start` sets what the design's frames show (the open city menu).
 */
export function ApartmentsPanel({ start, onOpen }: { start?: { view?: ApartmentsView; cityMenu?: boolean }; onOpen?: (code: string) => void }) {
  const cities = useQuery(apartmentCitiesQuery()).data;
  const [chosenCity, setCity] = useState<string | null>(null);
  const city = chosenCity ?? cities?.find((c) => c.mine)?.city ?? cities?.[0]?.city ?? null;
  const rows = useQuery({ ...apartmentRowsQuery(city ?? ""), enabled: !!city }).data;
  const [view, setView] = useState<ApartmentsView>(start?.view ?? "list");
  const [cityMenu, setCityMenu] = useState(start?.cityMenu ?? false);
  const [states, setStates] = useState<StateKey[]>([]);
  const [building, setBuilding] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  if (!cities || !rows || !city) return null;
  const shown = searched(filtered(rows, states), search);
  const buildings = buildingsOf(shown);
  const chosen = buildings.find((b) => b.id === building) ?? buildings.find(buildingUrgent) ?? buildings[0] ?? null;
  return (
    <>
      <ApartmentsHeader
        city={city}
        summary={citySummary(city, rows)}
        view={view}
        onView={setView}
        cities={cities}
        onCity={setCity}
        cityMenu={cityMenu}
        onCityMenu={setCityMenu}
        counts={stateCounts(rows)}
        states={states}
        onState={(k) => setStates((on) => (on.includes(k) ? on.filter((x) => x !== k) : [...on, k]))}
        search={search}
        onSearch={setSearch}
      />
      {view === "list" ? (
        <>
          <NightsLegend />
          <ApartmentTable rows={shown} onOpen={onOpen ? (r: ApartmentRow) => onOpen(r.code) : undefined} />
        </>
      ) : (
        <div className="flex h-[640px] gap-3">
          <ApartmentCityMap city={city} buildings={buildings} chosen={chosen?.id ?? null} onChoose={setBuilding} />
          {chosen && <BuildingApartments building={chosen} city={city} onClose={() => setBuilding(null)} onOpen={onOpen ? (r) => onOpen(r.code) : undefined} onShowInList={() => setView("list")} />}
        </div>
      )}
    </>
  );
}
