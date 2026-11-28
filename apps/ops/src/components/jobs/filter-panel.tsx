import type { JobCard as Job, Priority } from "@stayfix/contracts";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";

import { FOCUS_RING } from "@/components/shell/buttons";
import { RowChevron } from "@/components/shell/rows";

import { StateIcon } from "./job-card";
import { countsBy, NOBODY, type Filters } from "./jobs";

const TABS = [
  { id: "people", label: "People" },
  { id: "teams", label: "Teams" },
  { id: "priorities", label: "Priority" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** A row of the panel: the whole line is the choice; chosen, it stays filled. */
const ROW = cn("flex h-10 w-full cursor-pointer items-center gap-3 rounded-xl px-2 text-left text-sm hover:bg-muted/60 aria-pressed:bg-muted aria-pressed:font-medium aria-selected:bg-muted aria-selected:font-medium", FOCUS_RING);

/**
 * The Board's side panel: how many jobs each person,
 * team or priority has. Choosing a row shows only those jobs (again to show all); the filter bar
 * says so too, where it can be cleared. "Done today" brings the day's finished jobs in as a last column.
 */
export function FilterPanel({ jobs, filters, onFilters, doneToday, showDone, onShowDone }: { jobs: Job[]; filters: Filters; onFilters: (f: Filters) => void; doneToday: number; showDone: boolean; onShowDone: (on: boolean) => void }) {
  const [tab, setTab] = useState<Tab>("people");
  const chosen: string[] = filters[tab];
  const rows = countsBy(jobs, tab);
  const choose = (value: string) => {
    const next = chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value];
    onFilters({ ...filters, [tab]: tab === "priorities" ? (next as Priority[]) : next });
  };
  return (
    <aside aria-label="Jobs by person, team and priority" className="flex w-[248px] shrink-0 flex-col gap-3 rounded-[20px] border border-border bg-band p-3 text-sm max-[1279px]:hidden">
      <div role="tablist" aria-label="Count by" className="flex flex-wrap gap-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn("h-8 cursor-pointer rounded-xl border border-transparent px-2 text-muted-foreground hover:text-foreground aria-selected:border-input aria-selected:bg-muted aria-selected:font-medium aria-selected:text-foreground", FOCUS_RING)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {/* A filter list: any number of rows chosen at once (DESIGN.md §3.6: a list's options). */}
      <div role="listbox" aria-multiselectable="true" aria-label={`Show only these ${TABS.find((t) => t.id === tab)!.label.toLowerCase()}`} className="flex flex-col">
        {rows.map((r) => (
          <button key={r.value} type="button" role="option" aria-selected={chosen.includes(r.value)} onClick={() => choose(r.value)} className={ROW}>
            {tab === "people" &&
              (r.value === NOBODY ? <span aria-hidden="true" className="size-6 shrink-0 rounded-full border border-dashed border-input" /> : <PersonAvatar name={jobs.find((j) => (j.person?.id ?? null) === r.value)?.person?.name ?? r.label} className="size-6" />)}
            <span className="min-w-0 flex-1 truncate">{r.label}</span>
            <span className="text-muted-foreground">{r.count}</span>
          </button>
        ))}
        {rows.length === 0 && <p className="px-2 py-2 text-muted-foreground">No open jobs.</p>}
      </div>
      <p className="text-muted-foreground">Choose a row to show only its jobs.</p>
      <hr className="border-border" />
      <button type="button" aria-pressed={showDone} onClick={() => onShowDone(!showDone)} className={ROW}>
        <StateIcon status="done" />
        <span className="flex-1">Done today</span>
        <span className="text-muted-foreground">{doneToday}</span>
        <RowChevron className="mr-0" />
      </button>
    </aside>
  );
}
