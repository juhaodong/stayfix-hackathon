import { GROUP_LABEL, PLAYBOOK_GROUPS, type PlaybookGroup } from "@stayfix/playbook";
import { ChevronDownIcon } from "@stayfix/ui/compound/icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@stayfix/ui/core/components/ui/dropdown-menu";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, Outlet, useChildMatches } from "@tanstack/react-router";
import { useState } from "react";

import { buttonClass } from "@/components/shell/buttons";
import { playbooksQuery, proposalsQuery } from "@/lib/queries-docs";
import { CatalogueTable } from "@/components/playbooks/catalogue-table";

import { Failed, Loading, RefPage } from "./-ref/ref-page";

export const Route = createFileRoute("/playbooks")({ component: PlaybooksLayout });

function PlaybooksLayout() {
  // /playbooks/$id, /playbooks/suggestions and /playbooks/proposals/$proposalId render on their own.
  return useChildMatches().length ? <Outlet /> : <Playbooks />;
}

/**
 * The catalogue: every workflow by what the guest asks for, what starts it, its
 * shape in the step vocabulary and how it can end. A row opens its flow; a row with a suggestion opens
 * that suggestion. Suggestions live on their own page.
 */
function Playbooks() {
  const books = useQuery(playbooksQuery);
  const props = useQuery(proposalsQuery);
  const [kind, setKind] = useState<PlaybookGroup | "all">("all");

  if (books.isPending || props.isPending)
    return (
      <RefPage title="Playbooks">
        <Loading label="Loading the playbooks" />
      </RefPage>
    );
  const error = books.error ?? props.error;
  if (error)
    return (
      <RefPage title="Playbooks">
        <Failed title="The playbooks did not load" error={error} retry={() => void Promise.all([books.refetch(), props.refetch()])} />
      </RefPage>
    );

  const all = books.data?.rows ?? [];
  const rows = kind === "all" ? all : all.filter((r) => r.group === kind);
  const waiting = (props.data ?? []).filter((p) => p.status === "pending").length;
  return (
    <RefPage
      title="Playbooks"
      compact
      about="How Fixie and the teams handle each kind of guest request, from the first message to the end. Grouped by what the guest asks for."
      aside={
        <span className="ml-auto flex items-center gap-2">
          {waiting > 0 && (
            <Link to="/playbooks/suggestions" className={cn(buttonClass("outlined", "sm"), "gap-2")}>
              Suggestions
              <span aria-label={`${waiting} waiting`} className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                {waiting}
              </span>
            </Link>
          )}
          <KindMenu value={kind} onChange={setKind} />
        </span>
      }
    >
      <CatalogueTable rows={rows} />
    </RefPage>
  );
}

/** "All kinds": shows one group of the catalogue, or all of them. */
function KindMenu({ value, onChange }: { value: PlaybookGroup | "all"; onChange: (v: PlaybookGroup | "all") => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" className={cn(buttonClass("outlined", "sm"), "ml-auto gap-1 aria-expanded:bg-muted")} />}>
        {value === "all" ? "All kinds" : GROUP_LABEL[value].label}
        <ChevronDownIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 rounded-2xl p-2">
        {(["all", ...PLAYBOOK_GROUPS] as const).map((g) => (
          <DropdownMenuItem key={g} onClick={() => onChange(g)} className="rounded-xl px-3 py-2 text-sm">
            {g === "all" ? "All kinds" : GROUP_LABEL[g].label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

