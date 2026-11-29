import type { TeamKind } from "@stayfix/contracts";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@stayfix/ui/core/components/ui/dropdown-menu";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";

import { ME } from "@/lib/api";
import { TEAM_LABEL } from "@/lib/format";
import { teamsQuery } from "@/lib/queries-docs";

import { boardJobsQuery } from "./jobs";

/** Open jobs per person, from the Board's own read (cached when the Board was open). */
export function useLoad(): Map<string, number> {
  const { data } = useQuery({ ...boardJobsQuery({ scope: "all" }), staleTime: 60_000 });
  const load = new Map<string, number>();
  for (const j of data?.jobs ?? []) if (j.person?.id) load.set(j.person.id, (load.get(j.person.id) ?? 0) + 1);
  return load;
}

export const loadWord = (n: number | undefined) => (!n ? "No open jobs" : n === 1 ? "1 open job" : `${n} open jobs`);

/**
 * Who a job (or a case) can go to: "Take it" for the viewer unless it is theirs, then the team's
 * people, those the api suggests first with its line on when they are free, the others with their load.
 */
export function AssignMenu({
  trigger,
  team,
  teamId,
  managerId,
  currentId,
  candidates = [],
  onAssign,
}: {
  trigger: ReactElement;
  team: TeamKind | null | undefined;
  /** The job's own team, when it is known. */
  teamId?: string | null;
  /** The apartment's manager: their team of that kind, when several managers have one. */
  managerId?: string | null;
  currentId: string | null | undefined;
  candidates?: { id?: string; name: string; note: string }[];
  onAssign: (id: string, name: string) => void;
}) {
  const { data: teams } = useQuery(teamsQuery);
  const load = useLoad();
  const ofKind = (teams ?? []).filter((t) => t.kind === team && t.people?.length);
  const crew = ofKind.find((t) => teamId && t.id === teamId) ?? ofKind.find((t) => managerId && t.managerId === managerId) ?? ofKind[0];
  const people = [
    ...candidates.filter((p) => p.id).map((p) => ({ id: p.id!, name: p.name, note: p.note })),
    ...(crew?.people ?? []).filter((p) => !candidates.some((c) => c.id === p.id)).map((p) => ({ id: p.id, name: p.name, note: loadWord(load.get(p.id)) })),
  ].filter((p) => p.id !== ME.id);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="end" className="w-[26rem] max-w-[calc(100vw-2rem)]">
        {currentId !== ME.id && (
          <>
            <DropdownMenuItem className="text-base" onClick={() => onAssign(ME.id, ME.name)}>
              Take it
              <span className="ml-auto text-sm text-muted-foreground">{loadWord(load.get(ME.id))}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-sm text-muted-foreground">{team ? TEAM_LABEL[team] : "Team"}</DropdownMenuLabel>
          {people.length === 0 && (
            <DropdownMenuItem disabled className="text-base">
              Nobody else on the team
            </DropdownMenuItem>
          )}
          {people.map((p) => (
            <DropdownMenuItem key={p.id} className="flex items-center gap-2 text-base" onClick={() => onAssign(p.id, p.name)}>
              <PersonAvatar name={p.name} className="size-5" />
              <span className="shrink-0 whitespace-nowrap">{p.name}</span>
              <span className="ml-auto min-w-0 truncate pl-2 text-right text-sm text-muted-foreground" title={p.note}>
                {p.note}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
