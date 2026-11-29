import type { BoardQuery, BoardScope } from "@stayfix/contracts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@stayfix/ui/core/components/ui/dropdown-menu";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon } from "@stayfix/ui/compound/icon";
import { useEffect, useRef, useState } from "react";

import { BoardError, BoardLoading } from "@/components/board/states";
import { demoQuery, useLoadDemoSituations } from "@/components/demo-menu";
import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { EmptyState } from "@/components/shell/empty-state";
import { GroupList, rowsOf, type GroupRow } from "@/components/groups/group-list";
import { CantReach, StaleNote, useShellLine } from "@/components/shell/unreachable";
import { buttonClass, QuietButton } from "@/components/shell/buttons";
import { cn } from "@stayfix/ui/lib/utils";
import { PanelTitle } from "@/components/shell/panel";
import { GUEST_APP_URL, ME } from "@/lib/api";
import { useReadFailure } from "@/lib/reach";
import { useBoardQuery, usePanel } from "@/lib/panel";
import { boardCasesQuery, caseIdForTicket } from "@/lib/queries";

/**
 * Links to a job (bookmarks) carry `ticket`: it opens its case on the right. Whose cases (`scope`)
 * is a root search param.
 */
type Search = {
  ticket?: string;
  /**
   * From a Teams row: one team's cases, by the team's id (`GET /cases?teamId=`). The
   * viewer stays who they are (what "needs you" means does not change), and a partner's own manager
   * scope still applies: nothing from the URL replaces it. The name comes from the teams list.
   */
  teamId?: string;
};

const SCOPES: { id: BoardScope; label: string }[] = [
  { id: "mine", label: "Mine" },
  ...(ME.team ? [{ id: "team" as const, label: ME.role }] : []),
  { id: "all", label: ME.scope ? ME.org : "Everything" },
];

export const Route = createFileRoute("/cases")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    ticket: typeof s.ticket === "string" ? s.ticket : undefined,
    teamId: typeof s.teamId === "string" && s.teamId ? s.teamId : undefined,
  }),
  beforeLoad: async ({ search }) => {
    if (!search.ticket) return;
    const caseId = await caseIdForTicket(search.ticket).catch(() => null);
    throw redirect({
      to: "/cases",
      search: (prev: Record<string, unknown>) => ({
        scope: prev.scope as BoardScope | undefined,
        ...(caseId ? { case: caseId, tab: undefined, chat: undefined, fixie: undefined, view: undefined } : {}),
      }),
      replace: true,
    });
  },
  component: Cases,
});

function Cases() {
  const panel = usePanel();
  const scope = panel.scope ?? "all";
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/cases" });
  const base = useBoardQuery();
  // A Teams row opened the board on one team's cases: the viewer's own query, plus the team.
  const q: BoardQuery = search.teamId ? { ...base, teamId: search.teamId } : base;
  const clearTeam = () => void navigate({ search: (s) => ({ ...s, teamId: undefined }) });
  // A new scope or team keeps the last list on screen until its own arrives: never an empty list in between.
  const { data, dataUpdatedAt, error, refetch, isFetching, isRefetchError, failureCount, failureReason } = useQuery({ ...boardCasesQuery(q), placeholderData: keepPreviousData });
  // the server or the stream down is said once, by the shell; the board says its own only
  // when its own read fails while the rest is fine. Nothing to show yet: it keeps trying by itself.
  const read = useReadFailure({ failureCount, failureReason, dataUpdatedAt });
  const shellSays = !!useShellLine();
  const unreachable = !data && read.failing;
  // The api names the team it cut the board to; null: no such team, or not one of the viewer's manager.
  const noSuchTeam = !!search.teamId && data?.team === null;
  const teamName = search.teamId ? (data?.team?.name ?? (noSuchTeam ? "No such team" : "…")) : undefined;

  // Opening the board: the most urgent group that needs the viewer opens on the right by itself.
  const opened = useRef(false);
  useEffect(() => {
    if (!data || opened.current) return;
    opened.current = true;
    const first = data.needsYou[0];
    if (first && !panel.case && !panel.chat && !panel.fixie && !narrowScreen()) {
      if (first.conversationId) panel.openChat(first.conversationId, { replace: true });
      else panel.openCase(first.caseId, { replace: true });
    }
  });

  // While a team filter is on, the menu names that team; choosing a scope clears it.
  const scopeLabel = teamName ?? SCOPES.find((s) => s.id === scope)?.label ?? "Everything";
  const filter = SCOPES.find((s) => s.id === scope && s.id !== "all");
  const rows = data ? rowsOf(data) : [];
  const isOpen = (r: GroupRow) => !panel.fixie && ("caseId" in r.open ? panel.case === r.open.caseId : panel.chat === r.open.conversationId);
  const open = (r: GroupRow) => ("caseId" in r.open ? panel.openCase(r.open.caseId) : panel.openChat(r.open.conversationId));
  // An empty list beside an open case may be a read caught mid-change (a reset, an import): it is read
  // once more, loading meanwhile; still empty after that, or that read failed, it is empty (the open
  // case is a stale link).
  const emptyBeside = !!data && rows.length === 0 && !!(panel.case || panel.chat) && !filter && !search.teamId;
  const [recheckFrom, setRecheckFrom] = useState<number | null>(null);
  const doubtful = emptyBeside && !isRefetchError && (recheckFrom === null || dataUpdatedAt <= recheckFrom);
  useEffect(() => {
    if (!emptyBeside) return setRecheckFrom(null);
    if (recheckFrom !== null) return;
    setRecheckFrom(dataUpdatedAt);
    void refetch();
  }, [emptyBeside, recheckFrom, dataUpdatedAt, refetch]);
  const nothing = data && rows.length === 0 && !doubtful;

  return (
    <>
      {/* The title, and the menu that says whose groups these are (or which team's). With a filter on,
          "Show all" clears it: a control on intent (it shows while the panel is hovered or has focus),
          the menu clears it too. */}
      <PanelTitle
        title="Cases"
        right={
          <span className="ml-auto flex items-center gap-2">
            {(search.teamId || filter) && (
              <QuietButton size="sm" onClick={search.teamId ? clearTeam : () => panel.setScope("all")}>
                Show all
              </QuietButton>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button type="button" className={cn(buttonClass("outlined", "sm"), "gap-2")} />
                }
              >
                {scopeLabel}
                <ChevronDownIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
                <DropdownMenuRadioGroup
                  value={search.teamId ? "" : scope}
                  onValueChange={(v) => void navigate({ search: (s) => ({ ...s, teamId: undefined, scope: v as BoardScope }) })}
                >
                  {SCOPES.map((s) => (
                    <DropdownMenuRadioItem key={s.id} value={s.id} className="text-base">
                      {s.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        }
      />

      {data && read.shown && !shellSays && <StaleNote since={read.since} />}

      {((!data && !error && !unreachable) || doubtful) && (
        <div className="px-10">
          <BoardLoading />
        </div>
      )}
      {unreachable && (
        <div className="px-10">
          <CantReach server={read.serverDown} onRetry={() => void refetch()} />
        </div>
      )}
      {/* A refusal (a 4xx) says what the api said; it is not retried. */}
      {!data && error && !unreachable && (
        <div className="px-10">
          <BoardError message={error.message} retrying={isFetching} onRetry={() => void refetch()} />
        </div>
      )}
      {/* The menu names the filter (or "No such team"); the page says only that there is nothing. */}
      {nothing && <div className="px-10">{filter || search.teamId ? <EmptyState mark={<CheckIcon />} title="None right now" body="No case under this filter." /> : <NoCases />}</div>}
      {data && !nothing && !doubtful && <GroupList rows={rows} me={ME.id} isOpen={isOpen} onOpen={open} />}
    </>
  );
}

/** A phone: the list stands alone, nothing opens beside it by itself. */
const narrowScreen = () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;

/** No open case at all: Fixie has every guest. A way to see the guest side, and on a demo, its situations. */
function NoCases() {
  const { data: demo } = useQuery(demoQuery);
  const situations = useLoadDemoSituations();
  return (
    <EmptyState
      mark={<FixieAvatar className="size-7" />}
      title="No open cases"
      body="Fixie is handling every guest right now."
      actions={
        <>
          <a href={GUEST_APP_URL} target="_blank" rel="noreferrer" className={buttonClass("outlined", "sm")}>
            Open the guest app
          </a>
          {demo && (
            <QuietButton size="sm" disabled={situations.busy} onClick={() => void situations.load()}>
              {situations.busy ? "Loading…" : "Load demo situations"}
            </QuietButton>
          )}
        </>
      }
    />
  );
}
