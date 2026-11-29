import type { JobCard as Job, JobsQuery, BoardScope, Priority, TicketStatus } from "@stayfix/contracts";
import { CheckIcon, LanesIcon, ListIcon, FilterIcon, MapIcon, SearchIcon, SidebarIcon, SlidersIcon } from "@stayfix/ui/compound/icon";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@stayfix/ui/core/components/ui/dropdown-menu";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { BoardError, BoardLoading } from "@/components/board/states";
import { JobHoldDialog } from "@/components/jobs/hold-dialog";
import { MySharingBar } from "@/components/jobs/location-sharing";
import { UndoToast } from "@/components/jobs/undo-toast";
import { FilterPanel } from "@/components/jobs/filter-panel";
import { applyFilters, boardJobsQuery, citiesOf, filterCount, NO_FILTERS, personName, PRIORITY_LABEL, teamKey, type Filters, type GroupBy } from "@/components/jobs/jobs";
import { Lanes } from "@/components/jobs/lanes";
import { JobList, type CaseInfo, type CaseRef, type SubJobsShown } from "@/components/jobs/job-list";
import { MapView } from "@/components/jobs/map-view";
import { ICON_16, IB, QB } from "@/components/case-group/ui";
import { FOCUS_RING, QuietButton } from "@/components/shell/buttons";
import { EmptyState } from "@/components/shell/empty-state";
import { PanelTitle } from "@/components/shell/panel";
import { CantReach, StaleNote, useShellLine } from "@/components/shell/unreachable";
import { useCaseCommand } from "@/components/ticket/commands";
import { boardQueryFor, inRoomNow, ME, reasonSentence, send } from "@/lib/api";
import { firstName } from "@/lib/format";
import { boardCasesQuery } from "@/lib/queries";
import { usePanel } from "@/lib/panel";
import { useReadFailure } from "@/lib/reach";
import { useNow } from "@/lib/use-now";

/**
 * Board: every job of the cases, made like a work board. Three modes in its top bar: List (each case
 * with its jobs nested under it), Lanes (the job states as columns; not grouped by default, or grouped
 * by team or case under Display) and Map
 * (the same jobs on a drawing of one city, with the technicians who share where they are). A card
 * opens its case in the right panel, the same panel Cases uses; the right side is a rail until then.
 * A `/board` link with a ticket or one team's cases lands on Cases.
 */
type Mode = "list" | "lanes" | "map";
/** `group`: a link to the lanes grouped by team or case (it wins over what this browser kept). */
/** `kind`: which jobs of the cleaning and repair plan: repairs (the default), cleanings, or both. */
type Kind = "repairs" | "cleanings" | "all";
type Search = { ticket?: string; teamId?: string; mode?: Mode; city?: string; building?: string; group?: GroupBy; kind?: Kind };
const KINDS: { id: Kind; label: string }[] = [
  { id: "repairs", label: "Repairs" },
  { id: "cleanings", label: "Cleanings" },
  { id: "all", label: "All jobs" },
];

export const Route = createFileRoute("/board")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    ticket: typeof s.ticket === "string" ? s.ticket : undefined,
    teamId: typeof s.teamId === "string" && s.teamId ? s.teamId : undefined,
    mode: s.mode === "map" || s.mode === "lanes" || s.mode === "list" ? s.mode : undefined,
    city: typeof s.city === "string" && s.city ? s.city : undefined,
    building: typeof s.building === "string" && s.building ? s.building : undefined,
    group: s.group === "team" || s.group === "case" || s.group === "none" ? s.group : undefined,
    kind: s.kind === "cleanings" || s.kind === "all" ? s.kind : undefined,
  }),
  beforeLoad: ({ search }) => {
    const s = search as Record<string, unknown>;
    if (s.ticket !== undefined || s.teamId !== undefined) throw redirect({ to: "/cases", search: (prev: Record<string, unknown>) => ({ ...prev, ...s }), replace: true });
  },
  component: Board,
});

/** Whose jobs: "My team" for everyone (a lead's are the teams they lead: the api reads the viewer's teams). */
const SCOPES: { id: BoardScope; label: string }[] = [
  { id: "mine", label: "Mine" },
  { id: "team", label: "My team" },
  { id: "all", label: ME.scope ? ME.org : "Everything" },
];
const GROUP_LABEL: Record<GroupBy, string> = { none: "No grouping", team: "Group by team", case: "Group by case" };

/** What a person chose for the board, kept in this browser. */
type Prefs = { groupBy: GroupBy; panel: boolean; technicians: boolean; mode: Mode; subJobs: SubJobsShown };
const PREFS_KEY = "stayfix.board";
function readPrefs(): Prefs {
  const fallback: Prefs = { groupBy: "case", panel: true, technicians: true, mode: "list", subJobs: "nested" };
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs>) };
  } catch {
    return fallback;
  }
}
function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const [prefs, set] = useState(readPrefs);
  const update = (p: Partial<Prefs>) =>
    set((cur) => {
      const next = { ...cur, ...p };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // Not kept: the board still works.
      }
      return next;
    });
  return [prefs, update];
}

/** The job-type chips: 32px, 12px sides, the chosen one filled. */
const TAB = cn("h-8 cursor-pointer rounded-xl border border-border px-3 text-sm text-muted-foreground hover:text-foreground aria-selected:border-input aria-selected:bg-muted aria-selected:font-medium aria-selected:text-foreground", FOCUS_RING);
/** List | Lanes | Map, the city and whose jobs: a segment on the muted ground, the chosen one raised. */
const SEG = cn("inline-flex h-8 cursor-pointer items-center gap-[6px] rounded-[10px] border border-transparent px-3 text-sm text-muted-foreground hover:text-foreground aria-selected:border-border aria-selected:bg-background aria-selected:font-semibold aria-selected:text-foreground", FOCUS_RING);
const SEG_GROUP = "inline-flex h-9 gap-[2px] rounded-xl bg-muted p-[2px]";
const UNDO_MS = 5_000;
/** The Board's column: 24px from the panel's edges, the full width. */
const BOARD_COLUMN = "w-full px-6";

function Board() {
  const panel = usePanel();
  const scope = panel.scope ?? "all";
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/board" });
  const [prefs, setPrefs] = usePrefs();
  const mode: Mode = search.mode ?? prefs.mode;
  const base = boardQueryFor(scope);
  const kind: Kind = search.kind ?? "repairs";
  const q: JobsQuery = {
    scope: base.scope,
    ...(base.team ? { team: base.team } : {}),
    ...(base.manager ? { manager: base.manager } : {}),
    ...(kind === "all" ? {} : { department: kind === "repairs" ? "maintenance" : "housekeeping" }),
  };
  // Positions are no domain event: the map asks again, often while someone on it is on the way to a job.
  const { data, dataUpdatedAt, error, refetch, isFetching, failureCount, failureReason } = useQuery({
    ...boardJobsQuery(q),
    refetchInterval: (query) => (mode !== "map" ? false : prefs.technicians && query.state.data?.technicians.some((t) => t.job && !t.atBuildingId) ? 5_000 : 60_000),
  });
  const read = useReadFailure({ failureCount, failureReason, dataUpdatedAt });
  const shellSays = !!useShellLine();
  const unreachable = !data && read.failing;
  const now = new Date(useNow(30_000));

  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const groupBy: GroupBy = search.group ?? prefs.groupBy;
  const [showDone, setShowDone] = useState(false);
  const [hold, setHold] = useState<Job | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), []);
  const cmd = useCaseCommand();
  const queryClient = useQueryClient();
  const [takingId, setTakingId] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  // A case open beside the board: the cards say less and the side panel steps aside.
  const compact = !!(panel.case || panel.chat || panel.fixie);
  const all = data?.jobs ?? [];
  const jobs = applyFilters(
    all.filter((j) => !hidden.has(j.id)),
    filters,
  );
  const done = applyFilters(data?.doneToday ?? [], filters);
  const { data: board } = useQuery(boardCasesQuery(base));
  const caseInfo = new Map<string, CaseInfo>(
    board
      ? [...board.needsYou, ...(board.waitingForOthers ?? []), ...board.onTrack].map((c): [string, CaseInfo] => {
          const person = c.handler?.state === "person" ? c.handler.person : null;
          return [
            c.caseId,
            {
              guestName: c.guestName,
              managerId: c.managerId,
              mine: !!person && person.id === ME.id,
              handler: c.handler?.state === "needs_someone" ? { kind: "needs_someone" } : c.handler?.state === "fixie" ? { kind: "fixie" } : person ? { kind: "person", id: person.id, name: person.name } : null,
            },
          ];
        })
      : [],
  );
  const cities = data ? citiesOf(data) : [];
  const city = search.city && cities.includes(search.city) ? search.city : (cities[0] ?? "");

  const open = (j: Job) => j.case && (mode === "list" ? panel.openCaseJob(j.case.id, j.key) : panel.openCase(j.case.id));
  const take = (j: Job) => {
    setTakingId(j.id);
    cmd.mutate({ kind: "assignee", ticketId: j.id, body: { assigneeId: ME.id }, name: ME.name }, { onSuccess: () => toast.success(`${j.key} is yours`), onSettled: () => setTakingId(null) });
  };
  const assignJob = (j: Job, id: string, name: string) =>
    cmd.mutate({ kind: "assignee", ticketId: j.id, body: { assigneeId: id }, name }, { onSuccess: () => toast.success(id === ME.id ? `${j.key} is yours` : `${firstName(name)} has ${j.key}`) });
  // The same steps as "Take it" in the case: in the room first, then the one who answers the guest.
  const assignCase = async (c: CaseRef, id: string, name: string) => {
    try {
      if (!(await inRoomNow(c.conversationId, id))) await send("POST", `/conversations/${c.conversationId}/members`, { id, name });
      await send("PATCH", `/conversations/${c.conversationId}/mode`, { mode: "human", assigneeId: id });
      toast.success(id === ME.id ? `${c.key} is yours: you answer the guest now` : `${firstName(name)} answers the guest of ${c.key}`);
      for (const key of ["case", "board-cases", "conversation", "messages"]) void queryClient.invalidateQueries({ queryKey: [key] });
    } catch (e) {
      toast.error(`${c.key} was not handed over: ${reasonSentence((e as Error).message)}`);
    }
  };
  const move = (j: Job, to: TicketStatus) => {
    if (to === "blocked") return setHold(j);
    if (to !== "done") return cmd.mutate({ kind: "status", ticketId: j.id, body: { to } });
    // Done waits a moment, so it can be taken back before anyone is told.
    setHidden((s) => new Set(s).add(j.id));
    const undo = () => {
      clearTimeout(timers.current.get(j.id));
      timers.current.delete(j.id);
      setHidden((s) => {
        const n = new Set(s);
        n.delete(j.id);
        return n;
      });
    };
    timers.current.set(
      j.id,
      setTimeout(() => {
        timers.current.delete(j.id);
        cmd.mutate({ kind: "status", ticketId: j.id, body: { to: "done" } }, { onSettled: undo });
      }, UNDO_MS),
    );
    toast.custom((id) => <UndoToast text={`${j.key} marked done. The group sees it.`} onUndo={() => (undo(), toast.dismiss(id))} />, { duration: UNDO_MS });
  };

  const inCity = all.filter((j) => j.place.city === city);
  const counts = !data
    ? null
    : mode === "map"
      ? `${city}: ${inCity.length} open · ${inCity.filter((j) => j.priority === "p1" && !personName(j)).length} urgent with nobody yet`
      : `${all.length} open · ${all.filter((j) => j.facts.late).length} late · ${all.filter((j) => j.takeable).length} for your team to pick up`;
  const setBuilding = (id: string | null) => void navigate({ search: (s) => ({ ...s, building: id ?? undefined }) });

  return (
    <div data-fills-panel="" className="flex min-h-0 flex-1 flex-col">
      <PanelTitle
        title="Board"
        column={BOARD_COLUMN}
        right={
          <div role="tablist" aria-label="Show the jobs as" className={cn("ml-auto", SEG_GROUP)}>
            {(["list", "lanes", "map"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => (setPrefs({ mode: m }), void navigate({ search: (s) => ({ ...s, mode: undefined }) }))}
                className={SEG}
              >
                {m === "list" ? <ListIcon style={ICON_16} /> : m === "lanes" ? <LanesIcon style={ICON_16} /> : <MapIcon style={ICON_16} />}
                {m === "list" ? "List" : m === "lanes" ? "Lanes" : "Map"}
              </button>
            ))}
          </div>
        }
      >
        {/* A case open beside the Board: the title alone. */}
        {counts && !compact && <span className="min-w-0 truncate text-sm text-muted-foreground">{counts}</span>}
      </PanelTitle>

      <div className={cn(BOARD_COLUMN, "flex shrink-0 flex-wrap items-center gap-2 pt-1 pb-4")}>
        {mode === "map" ? (
          cities.length > 0 && (
            <div role="tablist" aria-label="City" className={SEG_GROUP}>
              {cities.map((c) => (
                <button key={c} type="button" role="tab" aria-selected={c === city} onClick={() => void navigate({ search: (s) => ({ ...s, city: c, building: undefined }) })} className={SEG}>
                  {c}
                </button>
              ))}
            </div>
          )
        ) : (
          <div role="tablist" aria-label="Whose jobs" className={SEG_GROUP}>
            {SCOPES.map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={scope === s.id} onClick={() => panel.setScope(s.id)} className={SEG}>
                {s.label}
              </button>
            ))}
          </div>
        )}
        {(mode !== "map" || cities.length > 0) && <span aria-hidden="true" className="mx-2 h-5 w-px bg-border" />}
        <div role="tablist" aria-label="Which jobs" className="flex gap-2">
          {KINDS.map((k) => (
            <button key={k.id} type="button" role="tab" aria-selected={kind === k.id} onClick={() => void navigate({ search: (s) => ({ ...s, kind: k.id === "repairs" ? undefined : k.id }) })} className={TAB}>
              {k.label}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {compact && !searching && !filters.text ? null : searching || filters.text ? (
          <div className="relative w-56">
            <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted-foreground" />
            <input
              id="board-search"
              type="search"
              autoFocus
              value={filters.text}
              onChange={(e) => setFilters({ ...filters, text: e.target.value })}
              onBlur={() => setSearching(false)}
              placeholder="Search jobs"
              aria-label="Search jobs, apartments, cases, people"
              className="h-9 w-full rounded-xl border border-input bg-background pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-foreground/60"
            />
          </div>
        ) : (
          <button type="button" aria-label="Search jobs" title="Search jobs" className={IB} onClick={() => setSearching(true)}>
            <SearchIcon />
          </button>
        )}
        <FilterMenu jobs={all} filters={filters} onFilters={setFilters} iconOnly={compact} />
        {filterCount(filters) > 0 && (
          <QuietButton size="sm" onClick={() => setFilters({ ...NO_FILTERS, text: filters.text })}>
            Clear filters
          </QuietButton>
        )}
        {mode === "lanes" && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<button type="button" aria-label={`Display: ${GROUP_LABEL[groupBy]}`} title={`Display: ${GROUP_LABEL[groupBy]}`} className={compact ? IB : cn(QB, "gap-2")} />}>
              <SlidersIcon style={ICON_16} />
              {!compact && (
                <>
                  Display <span className="font-normal text-muted-foreground">· {GROUP_LABEL[groupBy]}</span>
                </>
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuRadioGroup
                value={groupBy}
                onValueChange={(v) => {
                  setPrefs({ groupBy: v as GroupBy });
                  if (search.group) void navigate({ search: (x) => ({ ...x, group: undefined }) });
                }}
              >
                <DropdownMenuRadioItem value="none" className="text-base">
                  None
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="team" className="text-base">
                  Team
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="case" className="text-base">
                  Case
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {mode === "list" && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<button type="button" aria-label="Display" title="Display" className={compact ? IB : cn(QB, "gap-2")} />}>
              <SlidersIcon style={ICON_16} />
              {!compact && "Display"}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuRadioGroup value={prefs.subJobs} onValueChange={(v) => setPrefs({ subJobs: v as SubJobsShown })}>
                <DropdownMenuLabel className="text-sm text-muted-foreground">Sub-jobs</DropdownMenuLabel>
                <DropdownMenuRadioItem value="nested" className="text-base">
                  Nested under the parent
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="rows" className="text-base">
                  As their own rows
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="hidden" className="text-base">
                  Hidden
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {mode === "lanes" && !compact && (
          <button type="button" aria-pressed={prefs.panel} aria-label={prefs.panel ? "Hide the counts" : "Show the counts"} title={prefs.panel ? "Hide the counts" : "Show the counts"} className={cn(IB, "max-[1279px]:hidden")} onClick={() => setPrefs({ panel: !prefs.panel })}>
            <SidebarIcon className="-scale-x-100" />
          </button>
        )}
        {mode === "map" && (
          <button type="button" aria-pressed={prefs.technicians} className={cn(QB, "gap-2")} onClick={() => setPrefs({ technicians: !prefs.technicians })}>
            {prefs.technicians && <CheckIcon style={ICON_16} />}
            Technicians
          </button>
        )}
      </div>

      <div className={cn(BOARD_COLUMN, "empty:hidden shrink-0 pb-4")}>
        <MySharingBar />
      </div>
      {data && read.shown && !shellSays && <StaleNote since={read.since} />}
      <div className={cn(BOARD_COLUMN, "flex min-h-0 flex-1 flex-col pb-6")}>
        {!data && !error && !unreachable && <BoardLoading />}
        {unreachable && <CantReach server={read.serverDown} onRetry={() => void refetch()} />}
        {!data && error && !unreachable && <BoardError message={error.message} retrying={isFetching} onRetry={() => void refetch()} />}
        {data && mode === "list" && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-width:none]">
            {all.length === 0 && done.length === 0 ? (
              <EmptyState mark={<CheckIcon />} title={scope === "mine" ? "No open jobs for you" : "No open jobs"} body="New work shows up here as soon as a case needs a team." />
            ) : (
              <JobList jobs={jobs} doneToday={done} subJobs={prefs.subJobs} cases={caseInfo} now={now} openCaseId={panel.case} onOpen={open} onOpenCase={(id) => panel.openCase(id)} onTake={take} takingId={takingId} onAssign={assignJob} onAssignCase={(c, id, name) => void assignCase(c, id, name)} />
            )}
          </div>
        )}
        {data && mode === "lanes" && (
          <div className="flex min-h-0 min-w-0 flex-1 gap-4">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-width:none]">
              {all.length === 0 && done.length === 0 ? (
                <EmptyState mark={<CheckIcon />} title={scope === "mine" ? "No open jobs for you" : "No open jobs"} body="New work shows up here as soon as a case needs a team." />
              ) : (
                <Lanes jobs={jobs} doneToday={done} showDone={showDone} groupBy={groupBy} compact={compact} openCaseId={panel.case} now={now} onOpen={open} onTake={take} takingId={takingId} onMove={move} />
              )}
            </div>
            {prefs.panel && !compact && <FilterPanel jobs={all} filters={filters} onFilters={setFilters} doneToday={(data.doneToday ?? []).length} showDone={showDone} onShowDone={setShowDone} />}
          </div>
        )}
        {data && mode === "map" && (
          <MapView
            view={data}
            jobs={jobs}
            city={city}
            building={search.building ?? null}
            onBuilding={setBuilding}
            showTechnicians={prefs.technicians}
            now={now}
            openCaseId={panel.case}
            onOpen={open}
            onTake={take}
            takingId={takingId}
          />
        )}
      </div>
      <JobHoldDialog
        job={hold ? { key: hold.key, title: hold.title, where: [hold.place.label, hold.case?.key].filter(Boolean).join(" · ") } : null}
        busy={cmd.isPending}
        onClose={() => setHold(null)}
        onHold={({ reason, costEur }) =>
          hold &&
          // One command: the hold and the cost together (above the owner's limit the owner is asked).
          cmd.mutate(
            { kind: "status", ticketId: hold.id, body: { to: "blocked", reason, ...(costEur ? { costEur } : {}) } },
            {
              onSuccess: () => {
                toast.success(`${hold.key} is on hold. The group sees why.`);
                setHold(null);
              },
            },
          )
        }
      />
    </div>
  );
}

/** Filter: team, manager (when there is more than one), apartment, priority. Within one kind any choice matches. */
/** `iconOnly`: a case open beside the Board, the bar keeps its icons. */
function FilterMenu({ jobs, filters, onFilters, iconOnly = false }: { jobs: Job[]; filters: Filters; onFilters: (f: Filters) => void; iconOnly?: boolean }) {
  const uniq = <T,>(xs: [string, T][]) => [...new Map(xs).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  const teams = uniq(jobs.map((j) => [teamKey(j), j.team.name]));
  const managers = uniq(jobs.flatMap((j) => (j.manager ? [[j.manager.id, j.manager.name] as [string, string]] : [])));
  const places = uniq(jobs.map((j) => [j.place.label, j.place.label]));
  const priorities: Priority[] = ["p1", "p2", "p3", "p4"];
  const flip = <K extends "teams" | "managers" | "places" | "priorities">(k: K, v: string) => {
    const cur = filters[k] as string[];
    onFilters({ ...filters, [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] });
  };
  const n = filterCount(filters);
  const group = (label: string, k: "teams" | "managers" | "places", rows: [string, string][]) => (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      {rows.map(([v, name]) => (
        <DropdownMenuCheckboxItem key={v} checked={(filters[k] as string[]).includes(v)} onCheckedChange={() => flip(k, v)} closeOnClick={false} className="text-base">
          {name}
        </DropdownMenuCheckboxItem>
      ))}
    </DropdownMenuGroup>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label={`Filter${n > 0 ? `, ${n} chosen` : ""}`} title="Filter" className={cn(iconOnly ? IB : cn(QB, "gap-2"), n > 0 && "bg-muted")} />}>
        <FilterIcon style={ICON_16} />
        {!iconOnly && `Filter${n > 0 ? ` · ${n}` : ""}`}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] min-w-60 overflow-y-auto">
        {group("Team", "teams", teams)}
        {managers.length > 1 && (
          <>
            <DropdownMenuSeparator />
            {group("Manager", "managers", managers)}
          </>
        )}
        <DropdownMenuSeparator />
        {group("Apartment", "places", places)}
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Priority</DropdownMenuLabel>
          {priorities.map((p) => (
            <DropdownMenuCheckboxItem key={p} checked={filters.priorities.includes(p)} onCheckedChange={() => flip("priorities", p)} closeOnClick={false} className="text-base">
              {PRIORITY_LABEL[p]}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
