import type { JobCard as Job } from "@stayfix/contracts";
import { BroomIcon, ChevronDownIcon, ChevronRightIcon, RepairIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";

import { FOCUS_RING, QuietButton } from "@/components/shell/buttons";
import { firstName } from "@/lib/format";

import { StateIcon } from "./job-card";
import { byUrgency, COLUMNS, personName, since } from "./jobs";

export type SubJobsShown = "nested" | "rows" | "hidden";

/**
 * The Board as a list: one group per state (To do, Accepted, In progress, On hold, then Done today
 * folded), one row per job. A sub-job sits under its parent with a tree line whatever its own state,
 * unless `subJobs` puts it in its own group ("rows", with "↳ SF-199") or hides it.
 */
export function JobList({
  jobs,
  doneToday,
  subJobs,
  now,
  openCaseId,
  onOpen,
  onTake,
  takingId,
}: {
  jobs: Job[];
  doneToday: Job[];
  subJobs: SubJobsShown;
  now: Date;
  openCaseId?: string;
  onOpen: (j: Job) => void;
  onTake: (j: Job) => void;
  takingId: string | null;
}) {
  const [doneOpen, setDoneOpen] = useState(false);
  const all = [...jobs, ...doneToday];
  const byId = new Map(all.map((j) => [j.id, j]));
  const nestedChild = (j: Job) => {
    const parent = j.parent && byId.get(j.parent.id);
    return subJobs === "nested" && !!parent && (parent.status !== "done" || j.status === "done");
  };
  const shown = (j: Job) => !(subJobs === "hidden" && j.parent);
  const children = (p: Job) => (subJobs === "nested" ? all.filter((c) => c.parent?.id === p.id && (p.status !== "done" || c.status === "done")) : []);
  const rows = (list: Job[]) =>
    list
      .filter((j) => shown(j) && !nestedChild(j))
      .sort(byUrgency)
      .flatMap((j) => [
        <Row key={j.id} j={j} now={now} open={openCaseId === j.case?.id} onOpen={onOpen} onTake={onTake} taking={takingId === j.id} showParent={subJobs === "rows"} />,
        ...children(j).map((c) => <Row key={c.id} j={c} now={now} child open={openCaseId === c.case?.id} onOpen={onOpen} onTake={onTake} taking={takingId === c.id} />),
      ]);
  return (
    <div className="flex flex-col gap-1">
      {COLUMNS.map((col) => {
        const list = jobs.filter((j) => j.status === col.status);
        if (!list.length) return null;
        return (
          <section key={col.status} aria-label={col.label} className="flex flex-col">
            <h3 className="mt-2 flex h-10 items-center gap-2 rounded-xl bg-muted px-3 text-sm">
              <StateIcon status={col.status} />
              <span className="font-semibold">{col.label}</span>
              <span className="text-muted-foreground">{list.filter((j) => shown(j) && !nestedChild(j)).length}</span>
            </h3>
            {rows(list)}
          </section>
        );
      })}
      {doneToday.length > 0 && (
        <section aria-label="Done today" className="flex flex-col">
          <button type="button" aria-expanded={doneOpen} onClick={() => setDoneOpen((x) => !x)} className={cn("mt-2 flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-muted px-3 text-left text-sm", FOCUS_RING)}>
            {doneOpen ? <ChevronDownIcon aria-hidden="true" /> : <ChevronRightIcon aria-hidden="true" />}
            <span className="font-semibold">Done today</span>
            <span className="text-muted-foreground">{doneToday.length}</span>
          </button>
          {doneOpen && rows(doneToday)}
        </section>
      )}
    </div>
  );
}

function Row({ j, now, child = false, open, onOpen, onTake, taking, showParent = false }: { j: Job; now: Date; child?: boolean; open: boolean; onOpen: (j: Job) => void; onTake: (j: Job) => void; taking: boolean; showParent?: boolean }) {
  const who = personName(j);
  const Dept = j.department === "housekeeping" ? BroomIcon : RepairIcon;
  const subsDone = j.subJobs?.filter((s) => s.status === "done").length ?? 0;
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
        {!!j.subJobs?.length && <span className="shrink-0 text-muted-foreground">{`${subsDone}/${j.subJobs.length}`}</span>}
        {j.blockedBy && <span className="shrink-0 rounded-md bg-muted px-1.5 text-foreground">Blocked by {j.blockedBy.key}</span>}
        {j.blocks && <span className="shrink-0 rounded-md bg-muted px-1.5 text-foreground">Blocks {j.blocks.key}</span>}
        {fact && <span className="shrink-0 text-muted-foreground">{fact}</span>}
      </span>
      <span className="flex items-center gap-3 whitespace-nowrap text-muted-foreground">
        <span className="max-[1279px]:hidden">{[j.case?.key, j.place.label].filter(Boolean).join(" · ")}</span>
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
