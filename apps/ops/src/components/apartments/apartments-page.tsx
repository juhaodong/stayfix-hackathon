import { useQuery } from "@tanstack/react-query";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";

import type { ApartmentRow } from "@stayfix/contracts";

import { ApartmentsHeader, ApartmentTable, type ApartmentsView } from "./apartment-list";
import { ApartmentCityMap, BuildingApartments } from "./apartment-map";
import { OpenCasesTab, ScheduledWorkTab } from "./apartment-work";
import { buildingsOf, buildingUrgent, citySummary, filtered, searched, stateCounts, type StateKey } from "./apartments";
import { FOCUS_RING } from "@/components/shell/buttons";
import { useNow } from "@/lib/use-now";
import { apartmentCitiesQuery, apartmentRowsQuery } from "./queries";

type Tab = "apartments" | "cases" | "work";
const TABS: { id: Tab; label: string }[] = [
  { id: "apartments", label: "Apartments" },
  { id: "cases", label: "Open cases" },
  { id: "work", label: "Scheduled maintenance" },
];

/**
 * The Apartments page: one city's apartments, the viewer's own city first, in three tabs: the
 * apartments (a list or a map), their open cases, and their scheduled maintenance. The city, the search
 * and the state filters choose the apartments for every tab. `start` sets what the design's frames show.
 */
export function ApartmentsPanel({ start, onOpen, onOpenCase }: { start?: { view?: ApartmentsView; cityMenu?: boolean }; onOpen?: (code: string) => void; onOpenCase?: (caseId: string) => void }) {
  const [tab, setTab] = useState<Tab>("apartments");
  const now = new Date(useNow(60_000));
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
        view={tab === "apartments" ? view : undefined}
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
      <div role="tablist" aria-label="Show" className="-mb-2 flex gap-6 border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn("-mb-px cursor-pointer border-b-2 border-transparent pt-2 pb-3 text-base font-medium text-muted-foreground hover:text-foreground aria-selected:border-foreground aria-selected:font-semibold aria-selected:text-foreground", FOCUS_RING)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "cases" ? (
        <OpenCasesTab rows={shown} now={now} onOpenCase={(id) => onOpenCase?.(id)} />
      ) : tab === "work" ? (
        <ScheduledWorkTab rows={shown} now={now} onOpenCase={(id) => onOpenCase?.(id)} />
      ) : view === "list" ? (
        <ApartmentTable rows={shown} onOpen={onOpen ? (r: ApartmentRow) => onOpen(r.code) : undefined} />
      ) : (
        <div className="flex h-[640px] gap-3">
          <ApartmentCityMap city={city} buildings={buildings} chosen={chosen?.id ?? null} onChoose={setBuilding} />
          {chosen && <BuildingApartments building={chosen} city={city} onClose={() => setBuilding(null)} onOpen={onOpen ? (r) => onOpen(r.code) : undefined} onShowInList={() => setView("list")} />}
        </div>
      )}
    </>
  );
}
