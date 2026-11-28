import type { CaseList, JobCard } from "@stayfix/contracts";
import { BroomIcon, CalendarIcon, CheckIcon, RepairIcon } from "@stayfix/ui/compound/icon";

import { EmptyState } from "@/components/shell/empty-state";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";

import { boardJobsQuery, personName } from "@/components/jobs/jobs";
import { Status } from "@/components/shell/status";
import { Table, type Column } from "@/components/shell/table";
import { boardQueryFor } from "@/lib/api";
import { firstName } from "@/lib/format";

import { casesHere, handlerWord, jobWhen, waitingWord, workDays, type Place } from "./apartments";
import { apartmentCasesQuery } from "./queries";

type CaseItem = CaseList["items"][number];

const EMPTY = "py-4 text-base text-muted-foreground";

/** The apartment page's "Open cases": the apartment's open cases and its whole building's; a row opens the case. */
export function OpenCasesTab({ place, now, onOpenCase }: { place: Place; now: Date; onOpenCase: (caseId: string) => void }) {
  const q = boardQueryFor("all");
  const { data, error } = useQuery(apartmentCasesQuery({ scope: q.scope, ...(q.team ? { team: q.team } : {}), ...(q.manager ? { manager: q.manager } : {}) }));
  if (error) return <p className={EMPTY}>The cases did not load. They come back on their own once the server answers.</p>;
  if (!data) return <p className={EMPTY}>Loading the open cases…</p>;
  const cases = casesHere(data.items, [place]);
  if (!cases.length) return <EmptyState mark={<CheckIcon />} title="No open cases" body="Nothing is open at this apartment or its building." />;
  const columns: Column<CaseItem>[] = [
    { label: "Case", track: "72px", cell: (c) => <span className="tabular-nums">{c.caseKey}</span> },
    { label: "Guest", track: "minmax(0,1fr)", cell: (c) => c.guestName ?? <span className="text-muted-foreground">No guest</span> },
    { label: "Topic", track: "minmax(0,2fr)", title: true, cell: (c) => (c.placeRef?.unitCode ? c.title : `${c.title}, whole building`) },
    {
      label: "Handled by",
      track: "minmax(0,1fr)",
      cell: (c) => {
        const who = handlerWord(c);
        return who === "Needs someone" ? (
          <Status tone="hold" size="compact">
            {who}
          </Status>
        ) : (
          who || null
        );
      },
    },
    { label: "Waiting", track: "minmax(0,1fr)", cell: (c) => <span className="text-muted-foreground">{waitingWord(c, now)}</span> },
  ];
  return (
    <Table
      label="Open cases"
      compact
      columns={columns}
      rows={cases}
      rowKey={(c) => c.caseId}
      open={(c) => (p) => (
        <button type="button" onClick={() => onOpenCase(c.caseId)} className={cn(p.className, "cursor-pointer")}>
          {p.children}
        </button>
      )}
    />
  );
}

type WorkRow = JobCard & { day: string; dayLabel: string };

/** The apartment page's "Maintenance": its open jobs by day (overdue, the next 7 days, no day yet); a job of a case opens it. */
export function MaintenanceTab({ place, now, onOpenCase }: { place: Place; now: Date; onOpenCase: (caseId: string) => void }) {
  const q = boardQueryFor("all");
  const { data, error } = useQuery(boardJobsQuery({ scope: q.scope, ...(q.team ? { team: q.team } : {}), ...(q.manager ? { manager: q.manager } : {}) }));
  if (error) return <p className={EMPTY}>The jobs did not load. They come back on their own once the server answers.</p>;
  if (!data) return <p className={EMPTY}>Loading the scheduled work…</p>;
  const days = workDays(data.jobs, [place], now);
  if (!days.length) return <EmptyState mark={<CalendarIcon />} title="Nothing scheduled" body="No cleaning or repair here in the next 7 days." />;
  const list: WorkRow[] = days.flatMap((d) => d.jobs.map((j) => ({ ...j, day: d.key, dayLabel: `${d.label} · ${d.jobs.length}` })));
  const columns: Column<WorkRow>[] = [
    { label: "Time", track: "64px", cell: (j) => <span className="tabular-nums text-muted-foreground">{jobWhen(j)?.time ?? ""}</span> },
    {
      label: "Job",
      track: "minmax(0,3fr)",
      title: true,
      cell: (j) => {
        const Dept = j.department === "housekeeping" ? BroomIcon : RepairIcon;
        return (
          <span className="flex min-w-0 items-baseline gap-2 overflow-hidden">
            <Dept aria-label={j.department === "housekeeping" ? "Cleaning" : "Repair"} className="shrink-0 self-center text-muted-foreground" />
            <span className="shrink-0 font-normal text-muted-foreground tabular-nums">{j.key}</span>
            <span className="truncate">{j.title}</span>
          </span>
        );
      },
    },
    {
      label: "Assignee",
      track: "minmax(0,1fr)",
      cell: (j) => {
        const who = personName(j);
        return who ? (
          <span className="inline-flex items-center gap-2">
            <PersonAvatar name={who} className="size-6 shrink-0" />
            {j.mine ? "You" : j.person ? firstName(who) : who}
          </span>
        ) : (
          <span className="text-muted-foreground">Nobody yet</span>
        );
      },
    },
    {
      label: "Status",
      track: "minmax(0,1fr)",
      cell: (j) =>
        j.facts.late ? (
          <Status tone="hold" size="compact">
            Late
          </Status>
        ) : (
          <span className="text-muted-foreground">{j.phase?.phase === "unassigned" ? "" : (j.phase?.label ?? "")}</span>
        ),
    },
  ];
  return (
    <Table
      label="Maintenance"
      compact
      columns={columns}
      rows={list}
      rowKey={(j) => j.id}
      groupOf={(j) => ({ key: j.day, heading: <span className="font-semibold text-foreground">{j.dayLabel}</span> })}
      open={(j) =>
        j.case
          ? (p) => (
              <button type="button" onClick={() => onOpenCase(j.case!.id)} className={cn(p.className, "cursor-pointer")}>
                {p.children}
              </button>
            )
          : null
      }
    />
  );
}
