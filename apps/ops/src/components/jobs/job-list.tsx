import type { JobCard as Job } from "@stayfix/contracts";
import { BroomIcon, ChevronDownIcon, ChevronRightIcon, RepairIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";

import { FOCUS_RING, QuietButton } from "@/components/shell/buttons";
import { firstName } from "@/lib/format";

import { StateIcon } from "./job-card";
import { byUrgency, COLUMNS, groupsOf, personName, since, type GroupBy } from "./jobs";

export type SubJobsShown = "nested" | "rows" | "hidden";

/** Who handles a case and its guest, from the Cases list, for a case's header row. */
export type CaseInfo = { guestName: string | null; handler: string | null; needsSomeone: boolean };

/**
 * The Board as a list. Flat (`groupBy` none): one group per state (To do, Accepted, In progress, On
 * hold). By case: one group per case, its header saying where, who and what, the most urgent case
 * first; jobs with no case (the imported plan) folded under "Planned work", by apartment. By team: one
 * group per team. Done today is folded at the end. A sub-job sits under its parent with a tree line
 * whatever its own state, unless `subJobs` puts it on its own row ("↳ SF-199") or hides it.
 */
export function JobList({
  jobs,
  doneToday,
  subJobs,
  groupBy,
  cases,
  now,
  openCaseId,
  onOpen,
  onOpenCase,
  onTake,
  takingId,
}: {
  jobs: Job[];
  doneToday: Job[];
  subJobs: SubJobsShown;
  groupBy: GroupBy;
  cases: Map<string, CaseInfo>;
  now: Date;
  openCaseId?: string;
  onOpen: (j: Job) => void;
  onOpenCase: (caseId: string) => void;
  onTake: (j: Job) => void;
  takingId: string | null;
}) {
  const [doneOpen, setDoneOpen] = useState(false);
  const [plannedOpen, setPlannedOpen] = useState(false);
  const all = [...jobs, ...doneToday];
  const byId = new Map(all.map((j) => [j.id, j]));
  const nestedChild = (j: Job) => {
    const parent = j.parent && byId.get(j.parent.id);
    return subJobs === "nested" && !!parent && (parent.status !== "done" || j.status === "done");
  };
  const shown = (j: Job) => !(subJobs === "hidden" && j.parent);
  const top = (list: Job[]) => list.filter((j) => shown(j) && !nestedChild(j)).sort(byUrgency);
  const children = (p: Job) => (subJobs === "nested" ? all.filter((c) => c.parent?.id === p.id && (p.status !== "done" || c.status === "done")) : []);
  const rows = (list: Job[], inCase = false) =>
    top(list).flatMap((j) => [
      <Row key={j.id} j={j} now={now} inCase={inCase} open={!!j.case && openCaseId === j.case.id} onOpen={onOpen} onTake={onTake} taking={takingId === j.id} showParent={subJobs === "rows"} />,
      ...children(j).map((c) => <Row key={c.id} j={c} now={now} inCase={inCase} child open={!!c.case && openCaseId === c.case.id} onOpen={onOpen} onTake={onTake} taking={takingId === c.id} />),
    ]);
  const done = doneToday.length > 0 && (
    <section aria-label="Done today" className="flex flex-col">
      <Fold open={doneOpen} onToggle={() => setDoneOpen((x) => !x)} label="Done today" count={doneToday.length} />
      {doneOpen && rows(doneToday)}
    </section>
  );

  if (groupBy === "case") {
    const byCase = new Map<string, Job[]>();
    const planned = new Map<string, Job[]>();
    for (const j of jobs) {
      const into = j.case ? byCase : planned;
      const key = j.case ? j.case.id : j.place.label;
      into.set(key, [...(into.get(key) ?? []), j]);
    }
    const caseGroups = [...byCase.values()].map((list) => ({ list, first: top(list)[0] ?? list[0]! })).sort((a, b) => byUrgency(a.first, b.first));
    const plannedCount = [...planned.values()].reduce((n, l) => n + top(l).length, 0);
    return (
      <div className="flex flex-col gap-1">
        {caseGroups.map(({ list, first }) => {
          const c = first.case!;
          const info = cases.get(c.id);
          return (
            <section key={c.id} aria-label={`${first.place.label} · ${c.key}`} className="flex flex-col">
              <CaseHeader place={first.place.label} caseKey={c.key} topic={c.title} info={info} jobs={top(list).length} open={openCaseId === c.id} onOpen={() => onOpenCase(c.id)} />
              <div className="flex flex-col pl-6">{rows(list, true)}</div>
            </section>
          );
        })}
        {plannedCount > 0 && (
          <section aria-label="Planned work" className="flex flex-col">
            <Fold open={plannedOpen} onToggle={() => setPlannedOpen((x) => !x)} label="Planned work" count={plannedCount} hint="No case: the cleaning and repair plan" />
            {plannedOpen &&
              [...planned.entries()]
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([place, list]) => (
                  <div key={place} className="flex flex-col">
                    <h4 className="mt-3 px-3 text-sm font-medium text-muted-foreground">{place}</h4>
                    <div className="flex flex-col pl-6">{rows(list, true)}</div>
                  </div>
                ))}
          </section>
        )}
        {done}
      </div>
    );
  }

  const sections =
    groupBy === "team"
      ? groupsOf(jobs, "team").map((g) => ({ key: g.key, label: g.name, list: g.jobs, icon: null }))
      : COLUMNS.map((col) => ({ key: col.status, label: col.label, list: jobs.filter((j) => j.status === col.status), icon: <StateIcon status={col.status} /> }));
  return (
    <div className="flex flex-col gap-1">
      {sections.map(({ key, label, list, icon }) => {
        if (!list.length) return null;
        return (
          <section key={key} aria-label={label} className="flex flex-col">
            <h3 className="mt-2 flex h-10 items-center gap-2 rounded-xl bg-muted px-3 text-sm">
              {icon}
              <span className="font-semibold">{label}</span>
              <span className="text-muted-foreground">{top(list).length}</span>
            </h3>
            {rows(list)}
          </section>
        );
      })}
      {done}
    </div>
  );
}

function Fold({ open, onToggle, label, count, hint }: { open: boolean; onToggle: () => void; label: string; count: number; hint?: string }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className={cn("mt-2 flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-muted px-3 text-left text-sm", FOCUS_RING)}>
      {open ? <ChevronDownIcon aria-hidden="true" /> : <ChevronRightIcon aria-hidden="true" />}
      <span className="font-semibold">{label}</span>
      <span className="text-muted-foreground">{count}</span>
      {hint && <span className="ml-2 text-muted-foreground max-[1023px]:hidden">{hint}</span>}
    </button>
  );
}

/** A case's header row: where and which case, the guest, the topic, who handles it; it opens the case. */
function CaseHeader({ place, caseKey, topic, info, jobs, open, onOpen }: { place: string; caseKey: string; topic: string; info: CaseInfo | undefined; jobs: number; open: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-current={open || undefined}
      onClick={onOpen}
      className={cn("mt-3 flex min-h-11 cursor-pointer items-center gap-3 rounded-xl bg-muted px-3 text-left text-sm hover:bg-muted/70 aria-[current=true]:ring-1 aria-[current=true]:ring-border", FOCUS_RING)}
    >
      {info?.guestName ? <PersonAvatar name={info.guestName} className="size-6 shrink-0" /> : <span aria-hidden="true" className="size-6 shrink-0" />}
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="shrink-0 font-semibold">
          {place} · {caseKey}
        </span>
        {info?.guestName && <span className="shrink-0 text-foreground">{firstName(info.guestName)}</span>}
        <span className="min-w-0 truncate text-muted-foreground">{topic}</span>
      </span>
      {info?.handler && (
        <span className={cn("shrink-0 rounded-md px-1.5", info.needsSomeone ? "bg-foreground text-background" : "text-muted-foreground")}>{info.handler}</span>
      )}
      <span className="shrink-0 text-muted-foreground">{jobs === 1 ? "1 job" : `${jobs} jobs`}</span>
    </button>
  );
}

/** What a held job waits for, as a chip: "Waits for: part, arrives Mon"; a job it waits for has its own chip. */
function waitsFor(j: Job): string | null {
  if (j.status !== "blocked" || j.blockedBy) return null;
  const label = j.phase?.label ?? "";
  const part = label.match(/^On hold · part (.+)$/);
  if (part) return part[1] === "ordered" ? "Waits for: a part" : `Waits for: part, arrives ${part[1]}`;
  if (/owner/i.test(label)) return "Waits for: the owner's OK";
  return j.holdReason ? `Waits for: ${j.holdReason.replace(/\.$/, "")}` : "On hold";
}

function Row({ j, now, child = false, inCase = false, open, onOpen, onTake, taking, showParent = false }: { j: Job; now: Date; child?: boolean; inCase?: boolean; open: boolean; onOpen: (j: Job) => void; onTake: (j: Job) => void; taking: boolean; showParent?: boolean }) {
  const who = personName(j);
  const Dept = j.department === "housekeeping" ? BroomIcon : RepairIcon;
  const subsDone = j.subJobs?.filter((s) => s.status === "done").length ?? 0;
  const waits = waitsFor(j);
  const fact = j.facts.guestWaitingSince ? `${j.case ? "Guest" : "Someone"} waiting ${since(j.facts.guestWaitingSince, now)}` : j.facts.late ? "Late" : null;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-current={open || undefined}
      onClick={() => onOpen(j)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen(j))}
      className={cn("group relative grid min-h-11 cursor-pointer grid-cols-[22px_84px_20px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-border px-3 text-sm hover:bg-muted/60 aria-[current=true]:bg-muted", FOCUS_RING)}
    >
      <span className={cn("flex size-[18px] items-center justify-center rounded text-xs", j.priority === "p1" ? "bg-foreground font-bold text-background" : "text-muted-foreground")} title={j.priority === "p1" ? "Urgent" : undefined}>
        {j.priority === "p1" ? "!" : j.priority === "p2" ? "↑" : ""}
      </span>
      <span className={cn("whitespace-nowrap text-muted-foreground tabular-nums", child && "relative pl-4")}>
        {child && <span aria-hidden="true" className="absolute top-[-14px] left-0 h-[22px] w-3 rounded-bl-lg border-b border-l border-input" />}
        {j.key}
      </span>
      <StateIcon status={j.status} />
      <span className="flex min-w-0 items-center gap-2">
        {showParent && j.parent && <span className="shrink-0 text-muted-foreground">↳ {j.parent.key}</span>}
        <span className="truncate font-medium">{j.title}</span>
        {!!j.subJobs?.length && <span className="shrink-0 text-muted-foreground">{`${subsDone} of ${j.subJobs.length} done`}</span>}
        {j.blockedBy && <span className="shrink-0 rounded-md bg-muted px-1.5 text-foreground">Blocked by {j.blockedBy.key}</span>}
        {waits && <span className="shrink-0 rounded-md bg-muted px-1.5 text-foreground">{waits}</span>}
        {j.blocks && <span className="shrink-0 rounded-md bg-muted px-1.5 text-foreground">Blocks {j.blocks.key}</span>}
        {fact && <span className="shrink-0 text-muted-foreground">{fact}</span>}
      </span>
      <span className="flex items-center gap-3 whitespace-nowrap text-muted-foreground">
        {!inCase && <span className="max-[1279px]:hidden">{[j.case?.key, j.place.label].filter(Boolean).join(" · ")}</span>}
        <Dept aria-label={j.department === "housekeeping" ? "Cleaning" : "Repair"} />
        <span className="flex w-44 items-center gap-1.5 overflow-hidden text-foreground max-[1023px]:w-auto">
          {who ? <PersonAvatar name={who} className="size-6 shrink-0" /> : <span aria-hidden="true" className="size-6 shrink-0 rounded-full border border-dashed border-input" />}
          <span className="truncate max-[1023px]:hidden">{j.mine ? "You" : who ? (j.person ? firstName(who) : who) : "Nobody yet"}</span>
        </span>
        <span className="w-36 truncate text-right tabular-nums max-[1023px]:hidden">{j.phase?.label ?? ""}</span>
        {j.takeable && (
          <QuietButton
            size="sm"
            disabled={taking}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            onClick={(e) => {
              e.stopPropagation();
              onTake(j);
            }}
          >
            Take it
          </QuietButton>
        )}
      </span>
    </div>
  );
}
