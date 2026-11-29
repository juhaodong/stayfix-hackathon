import type { ApartmentRow, CityOption } from "@stayfix/contracts";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, ExpandIcon, MapPinIcon, SearchIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@stayfix/ui/core/components/ui/tooltip";
import { cn } from "@stayfix/ui/lib/utils";
import { useState, type ReactNode } from "react";

import { FOCUS_RING, QuietButton } from "@/components/shell/buttons";
import { ICON_16 } from "@/components/case-group/ui";

import { addressLine, cityLists, limitLine, nightsWord, nightTitle, sizeLine, STATE_FILTERS, type StateKey } from "./apartments";

/**
 * The Apartments page's pieces: its header with the
 * city picker and the state filters, the table of apartments, and the 7 nights as bars. The design's
 * own sizes: 14px lines at 1.5, 36px controls with 8px between an icon and its word.
 */

/** A 36px outlined control as the design draws them: 12px sides, 8px gaps, the input's border. */
const CONTROL = "h-9 gap-2 rounded-lg border-input px-3 text-sm font-medium leading-[1.5]";

export type ApartmentsView = "list" | "map";

export function ApartmentsHeader({
  city,
  summary,
  view,
  onView,
  cities,
  onCity,
  cityMenu,
  onCityMenu,
  counts,
  states,
  onState,
  search,
  onSearch,
}: {
  city: string;
  summary: string;
  view: ApartmentsView;
  onView: (v: ApartmentsView) => void;
  cities: CityOption[];
  onCity: (city: string) => void;
  cityMenu: boolean;
  onCityMenu: (open: boolean) => void;
  counts: Record<StateKey, number>;
  states: StateKey[];
  onState: (key: StateKey) => void;
  search: string;
  onSearch: (q: string) => void;
}) {
  return (
    <>
      <div className="flex items-center gap-4">
        <h1 className="flex min-w-0 flex-1 items-center gap-2 text-lg leading-[1.5] font-bold">
          Apartments <span className="text-base leading-[1.5] font-normal text-muted-foreground">{summary}</span>
        </h1>
        <div className="flex items-center gap-2">
          <div role="tablist" aria-label="View" className="inline-flex h-9 overflow-hidden rounded-lg border border-input">
            {(["list", "map"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => onView(v)}
                className={cn("cursor-pointer px-3 text-sm font-medium hover:bg-muted aria-selected:bg-muted aria-selected:font-semibold", FOCUS_RING)}
              >
                {v === "list" ? "List" : "Map"}
              </button>
            ))}
          </div>
          <QuietButton size="compact" aria-label="Expand" className={cn(CONTROL, "w-9 px-0")}>
            <ExpandIcon style={ICON_16} />
          </QuietButton>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <CityPicker city={city} options={cities} onCity={onCity} open={cityMenu} onOpen={onCityMenu} />
        <input
          aria-label="Search an apartment or a guest"
          placeholder="Search an apartment or a guest"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          className="h-9 w-[256px] rounded-lg border border-input bg-transparent pr-3 pl-5 text-sm leading-[1.5] font-medium text-foreground outline-none placeholder:text-muted-foreground focus:border-foreground"
        />
        <span className="flex-1" />
        <StateFilters counts={counts} on={states} onToggle={onState} />
      </div>
    </>
  );
}

/**
 * The city picker: a searchable menu (there can be many cities). The button names the city and its
 * apartments; the menu has a search, the viewer's own city, then every city by name, each with its count.
 */
export function CityPicker({ city, options, onCity, open, onOpen }: { city: string; options: CityOption[]; onCity: (city: string) => void; open: boolean; onOpen: (open: boolean) => void }) {
  const [q, setQ] = useState("");
  const { mine, all, partnersOf } = cityLists(options);
  const current = options.find((c) => c.city === city);
  const shown = (c: CityOption) => !q || c.city.toLowerCase().includes(q.toLowerCase());
  // One city only (a partner's person): nothing to choose.
  const single = options.length <= 1;
  const row = (c: CityOption) => (
    <button
      key={c.city}
      type="button"
      role="option"
      aria-selected={c.city === city}
      onClick={() => {
        onCity(c.city);
        onOpen(false);
      }}
      className={cn("grid h-10 cursor-pointer grid-cols-[1fr_auto_16px] items-center gap-3 rounded-lg px-3 text-left text-sm leading-[1.5] hover:bg-muted aria-selected:bg-muted aria-selected:font-semibold", FOCUS_RING)}
    >
      <span>
        {c.city}
        {partnersOf(c).length > 0 && <span className="font-normal text-muted-foreground"> · {partnersOf(c).join(", ")}</span>}
      </span>
      <span className="font-normal text-muted-foreground tabular-nums">{c.apartments}</span>
      {c.city === city ? <CheckIcon aria-hidden="true" style={ICON_16} /> : <span />}
    </button>
  );
  return (
    <div className="relative">
      <QuietButton size="compact" aria-haspopup="listbox" aria-expanded={open} disabled={single} onClick={() => onOpen(!open)} className={cn(CONTROL, "aria-expanded:bg-background aria-expanded:hover:bg-muted disabled:text-foreground")}>
        <MapPinIcon aria-hidden="true" style={ICON_16} />
        {city} <span className="font-medium text-muted-foreground tabular-nums">{current?.apartments ?? ""}</span>
        {!single && <ChevronDownIcon aria-hidden="true" style={ICON_16} />}
      </QuietButton>
      {open && (
        <div role="listbox" aria-label="City" className="absolute top-11 left-0 z-10 grid w-[300px] gap-[2px] rounded-2xl border border-border bg-card p-2 text-sm leading-[1.5] shadow-md">
          <label className="relative mb-1 flex text-muted-foreground">
            <SearchIcon aria-hidden="true" style={ICON_16} className="pointer-events-none absolute top-3 left-3" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a city" aria-label="Find a city" className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-transparent pr-3 pl-9 text-foreground outline-none placeholder:text-muted-foreground focus:border-foreground" />
          </label>
          {mine.filter(shown).length > 0 && <span className="px-3 pt-2 pb-1 text-muted-foreground">Your city</span>}
          {mine.filter(shown).map(row)}
          <span className="px-3 pt-2 pb-1 text-muted-foreground">All cities · {options.length}</span>
          {all.filter(shown).map(row)}
        </div>
      )}
    </div>
  );
}

/** The four state filters with their counts, and the rest of the filters (manager, owner) behind Filter. */
export function StateFilters({ counts, on, onToggle }: { counts: Record<StateKey, number>; on: StateKey[]; onToggle: (key: StateKey) => void }) {
  return (
    <>
      {STATE_FILTERS.map(({ key, label }) => (
        <QuietButton key={key} size="compact" aria-pressed={on.includes(key)} onClick={() => onToggle(key)} className={cn(CONTROL, "aria-pressed:border-foreground aria-pressed:bg-muted")}>
          {label} <span className="text-muted-foreground tabular-nums">{counts[key]}</span>
        </QuietButton>
      ))}
      <QuietButton size="compact" className={CONTROL}>
        Filter
      </QuietButton>
    </>
  );
}

/** One night's bar: solid when booked, an outline when free, dense stripes when the apartment cannot be used. */
const BAR = {
  booked: "bg-foreground",
  free: "bg-background shadow-[inset_0_0_0_1px_var(--color-muted-foreground)]",
  out: "[background:repeating-linear-gradient(135deg,var(--color-muted-foreground)_0_2px,transparent_2px_4px)]",
};

/** The next 7 nights as thin bars, then how many are free. Each bar says its night on hover or focus. */
export function NightBars({ nights, word }: { nights: ApartmentRow["nights"]; word?: string }) {
  return (
    <span className="inline-flex items-center gap-3">
      <span className="inline-flex items-end gap-1" role="img" aria-label={nights.map(nightTitle).join(", ")}>
        {nights.map((n) => (
          <Tooltip key={n.date}>
            <TooltipTrigger
              render={<span tabIndex={0} aria-label={nightTitle(n)} className={cn("inline-block h-6 w-2 rounded-[4px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50", BAR[n.state])} />}
            />
            <TooltipContent>{nightTitle(n)}</TooltipContent>
          </Tooltip>
        ))}
      </span>
      {word !== undefined && <span className="min-w-[52px] text-muted-foreground tabular-nums">{word}</span>}
    </span>
  );
}

const TH = "border-b border-border px-3 py-2 text-left align-bottom font-normal whitespace-nowrap text-muted-foreground";
const TD = "border-b border-border p-3 align-middle";

/** The open case: its key as a status mark, then who it waits for (a whole building's says so). */
/**
 * The apartments as one flat table, as the api sorts them (by address): Apartment · Address · Owner ·
 * Managed by · Next 7 nights · Work · 7d (maintenance in the next 7 days) · Open cases. A row opens
 * the apartment; a count opens it on that tab.
 */
export function ApartmentTable({ rows, onOpen }: { rows: ApartmentRow[]; onOpen?: (r: ApartmentRow, section?: "work" | "cases") => void }) {
  const cell = (children: ReactNode, className?: string) => <td className={cn(TD, className)}>{children}</td>;
  return (
    <table className="w-full table-fixed border-collapse text-sm leading-[1.5]">
      <colgroup>
        <col className="w-[156px]" />
        <col />
        <col className="w-[200px]" />
        <col className="w-[132px]" />
        <col className="w-[168px]" />
        <col className="w-[112px]" />
        <col className="w-[88px]" />
        <col className="w-[36px]" />
      </colgroup>
      <thead>
        <tr>
          <th className={TH}>Apartment</th>
          <th className={TH}>Address ↑</th>
          <th className={TH}>Owner</th>
          <th className={TH}>Managed by</th>
          <th className={TH}>Next 7 nights</th>
          <th className={TH} title="Maintenance jobs in the next 7 days">
            Work · 7d
          </th>
          <th className={TH}>Open cases</th>
          <th className={TH} aria-label="Open" />
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.id}
            role="button"
            tabIndex={0}
            aria-label={`${r.code}, ${r.address.street}`}
            onClick={onOpen ? () => onOpen(r) : undefined}
            onKeyDown={onOpen ? (e) => (e.key === "Enter" || e.key === " ") && onOpen(r) : undefined}
            className={cn("cursor-pointer hover:bg-muted focus-visible:bg-muted [&:last-child>td]:border-b-0", FOCUS_RING)}
          >
            {cell(<>
                <b className="font-semibold">{r.code}</b>
                <div className="text-muted-foreground">{sizeLine(r)}</div>
              </>,
            )}
            {cell(<>
                {r.address.street}
                <div className="text-muted-foreground">{addressLine(r.address)}</div>
              </>,
            )}
            {cell(<>
                {r.owner.name}
                <div className="text-muted-foreground">{limitLine(r.owner.approvalLimitEur)}</div>
              </>,
            )}
            {cell(<span className="grid gap-1">
                {r.managedBy.name}
                <span className="flex" title={`On duty now: ${r.managedBy.onDuty.map((p) => p.name).join(", ")}`}>
                  {r.managedBy.onDuty.map((p, i) => (
                    <PersonAvatar key={p.id} name={p.name} avatarUrl={p.avatarUrl} className={cn("size-6 ring-2 ring-background", i > 0 && "-ml-[6px]")} />
                  ))}
                </span>
              </span>,
            )}
            {cell(<NightBars nights={r.nights} word={nightsWord(r)} />)}
            {cell(r.maintenance.count ? <CountChip what="planned" lines={r.maintenance.titles} onOpen={onOpen ? () => onOpen(r, "work") : undefined} /> : null)}
            {cell(openCasesOf(r).length ? <CountChip what="open" lines={openCasesOf(r).map((c) => `${c.key} · ${c.title}`)} onOpen={onOpen ? () => onOpen(r, "cases") : undefined} /> : null)}
            {cell(<ChevronRightIcon aria-hidden="true" data-row-chevron="" style={ICON_16} className="text-muted-foreground" />)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The row's open cases; from an older api, the one it names. */
const openCasesOf = (r: ApartmentRow) => r.openCases ?? (r.openCase ? [{ key: r.openCase.key, title: r.openCase.title }] : []);

/** A count (maintenance planned, open cases): hover or focus lists them, a click opens the apartment on that tab. */
function CountChip({ what, lines, onOpen }: { what: string; lines: string[]; onOpen?: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={`${lines.length} ${what}: ${lines.join(", ")}`}
            onClick={(e) => {
              e.stopPropagation();
              onOpen?.();
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className={cn("inline-flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-lg border border-input bg-background px-2 text-sm font-medium tabular-nums hover:bg-muted", FOCUS_RING)}
          />
        }
      >
        {lines.length}
      </TooltipTrigger>
      <TooltipContent className="flex-col items-start gap-1">
        {lines.map((t) => (
          <span key={t}>{t}</span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
