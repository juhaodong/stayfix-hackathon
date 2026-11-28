import type { Team } from "@stayfix/contracts";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { Status } from "@/components/shell/status";
import { Table, type Column } from "@/components/shell/table";
import { ME } from "@/lib/api";
import { teamsQuery } from "@/lib/queries-docs";

import { Failed, FootText, Loading, RefPage } from "./-ref/ref-page";

export const Route = createFileRoute("/teams")({ component: Teams });

/** The people of a team, with who leads and who is on today said beside the name. */
function peopleOf(t: Team): string | null {
  const people = t.people ?? [];
  if (!people.length) return null;
  return people.map((p) => `${p.name}${p.id === t.leadId ? " (lead)" : ""}${p.id === t.onDutyId ? " (on today)" : ""}`).join(", ");
}

/**
 * A team's open work as named counts, each a status mark (DESIGN.md §3.7): what waits for the viewer's
 * own team is theirs to do (the accent), on hold or late is a fact (dark), the rest is in motion.
 * Without the counts (an older api), the api's one word.
 */
function OpenWork({ t }: { t: Team }) {
  const w = t.work;
  if (!w) return t.word ? <span className="text-muted-foreground">{t.word}</span> : null;
  // The viewer's own team: guest communication's person sees their waiting guests as theirs.
  const mine = !!ME.team && t.kind === ME.team && (!ME.scope || t.managerId === ME.scope);
  const marks = [
    w.guestsWaiting > 0 && { key: "waiting", tone: mine ? ("attention" as const) : ("open" as const), word: w.guestsWaiting === 1 ? "1 guest waiting" : `${w.guestsWaiting} guests waiting` },
    w.blocked > 0 && { key: "blocked", tone: "hold" as const, word: `${w.blocked} blocked` },
    w.late > 0 && { key: "late", tone: "hold" as const, word: `${w.late} late` },
    w.toPickUp > 0 && { key: "todo", tone: mine ? ("attention" as const) : ("open" as const), word: `${w.toPickUp} to pick up` },
    w.inProgress > 0 && { key: "moving", tone: "open" as const, word: `${w.inProgress} in progress` },
  ].filter((m): m is { key: string; tone: "attention" | "open" | "hold"; word: string } => !!m);
  if (!marks.length) return <span className="text-muted-foreground">Nothing open</span>;
  return (
    <span className="flex flex-wrap gap-2">
      {marks.map((m) => (
        <Status key={m.key} tone={m.tone}>
          {m.word}
        </Status>
      ))}
    </span>
  );
}

const COLUMNS: Column<Team>[] = [
  {
    label: "Team",
    track: "minmax(0,1.1fr)",
    title: true,
    cell: (t) => (
      <>
        {t.name}
        {t.managerId !== "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f" && <span className="pl-3 font-normal text-muted-foreground">partner</span>}
      </>
    ),
  },
  { label: "People", track: "minmax(0,1.2fr)", cell: peopleOf },
  // What the team looks after, in the team's own words (the name says its kind).
  { label: "Looks after", track: "minmax(0,1.5fr)", cell: (t) => t.about ?? null },
  { label: "Open work", track: "minmax(144px,1fr)", cell: (t) => <OpenWork t={t} /> },
];

/** Who works where and what each team has open: one table, the cities as headings, every value under its header. */
function Teams() {
  const { data, error, isPending, refetch } = useQuery(teamsQuery);
  const cities = [...new Set((data ?? []).map((t) => t.city))].sort((a, b) => (a === null ? -1 : b === null ? 1 : 0));
  return (
    <RefPage title="Teams" about="Who does the work in each city, and what each team has open. A row opens that team's cases on the board.">
      {isPending ? (
        <Loading label="Loading the teams" />
      ) : error ? (
        <Failed title="The teams did not load" error={error} retry={() => void refetch()} />
      ) : data.length === 0 ? (
        <FootText>No teams yet.</FootText>
      ) : (
        // One table: the headers once, each city a heading over its teams.
        <Table
          label="Teams"
          columns={COLUMNS}
          rows={cities.flatMap((city) => data.filter((t) => t.city === city))}
          rowKey={(t) => t.id}
          groupOf={(t) => ({ key: t.city ?? "all", heading: <h3 className="m-0 text-sm font-medium text-foreground">{t.city ?? "Everywhere"}</h3> })}
          // Opens the board on this one team's cases (by its id), so its counts can be checked.
          open={(t) => (p) => (
            <Link to="/cases" search={(s) => ({ ...s, teamId: t.id })} className={p.className}>
              {p.children}
            </Link>
          )}
        />
      )}
    </RefPage>
  );
}
