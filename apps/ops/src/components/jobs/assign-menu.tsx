import type { TeamKind } from "@stayfix/contracts";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@stayfix/ui/core/components/ui/dropdown-menu";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";

import { ME } from "@/lib/api";
import { TEAM_LABEL } from "@/lib/format";
import { teamsQuery } from "@/lib/queries-docs";

import { crewsFor } from "./assign-crews";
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
 * Who a job (or a case's guest) can go to: "Take it" for the viewer unless it is theirs, then the
 * people of the teams `crewsFor` picks, those the api suggests first with its line on when they are
 * free, the others with their load.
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
  /** A case's guest: the apartment's manager, whose room only some guest communication teams may join. */
  managerId?: string | null;
  currentId: string | null | undefined;
  candidates?: { id?: string; name: string; note: string }[];
  onAssign: (id: string, name: string) => void;
}) {
  const { data: teams } = useQuery(teamsQuery);
  const load = useLoad();
  const crews = crewsFor(teams ?? [], { team, teamId, managerId });
  const seen = new Set(candidates.flatMap((c) => (c.id ? [c.id] : [])));
  const groups = crews.map((crew, i) => ({
    label: crews.length > 1 ? crew.name : team ? TEAM_LABEL[team] : "Team",
    people: [
      ...(i === 0 ? candidates.filter((p) => p.id).map((p) => ({ id: p.id!, name: p.name, note: p.note })) : []),
      ...(crew.people ?? []).filter((p) => !seen.has(p.id) && (seen.add(p.id), true)).map((p) => ({ id: p.id, name: p.name, note: loadWord(load.get(p.id)) })),
    ].filter((p) => p.id !== ME.id),
  }));
  if (!groups.length) groups.push({ label: team ? TEAM_LABEL[team] : "Team", people: [] });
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
        {groups.map((g) => (
          <DropdownMenuGroup key={g.label}>
            <DropdownMenuLabel className="text-sm text-muted-foreground">{g.label}</DropdownMenuLabel>
            {g.people.length === 0 && (
              <DropdownMenuItem disabled className="text-base">
                Nobody else on the team
              </DropdownMenuItem>
            )}
            {g.people.map((p) => (
              <DropdownMenuItem key={p.id} className="flex items-center gap-2 text-base" onClick={() => onAssign(p.id, p.name)}>
                <PersonAvatar name={p.name} className="size-5" />
                <span className="shrink-0 whitespace-nowrap">{p.name}</span>
                <span className="ml-auto min-w-0 truncate pl-2 text-right text-sm text-muted-foreground" title={p.note}>
                  {p.note}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
