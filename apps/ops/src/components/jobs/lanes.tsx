import type { JobCard as Job, TicketStatus } from "@stayfix/contracts";
import { ChevronDownIcon, ChevronRightIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useState, type DragEvent, type ReactNode } from "react";

import { FOCUS_RING } from "@/components/shell/buttons";
import { ICON_16 } from "@/components/case-group/ui";
import { Status } from "@/components/shell/status";

import { JobCard, StateIcon } from "./job-card";
import { byUrgency, COLUMNS, groupsOf, moveTargets, type Column, type GroupBy, type JobGroup } from "./jobs";

const DROP: Partial<Record<TicketStatus, string>> = { acknowledged: "Drop to accept", in_progress: "Drop to start", blocked: "Drop to put on hold", done: "Drop to mark done" };

/** While a card is dragged, a column it may go to says so. */
export function DropMessage({ status }: { status: TicketStatus }) {
  return <div className="rounded-2xl border-2 border-dashed border-tint-rim p-4 text-center text-primary">{DROP[status] ?? "Drop here"}</div>;
}

/** A column's look while a card is dragged: lit when it may go there, faded when not. */
export const DROP_TONE = { allowed: "outline-2 -outline-offset-2 outline-dashed outline-tint-rim bg-tint", refused: "opacity-45" } as const;

type Props = {
  jobs: Job[];
  doneToday: Job[];
  showDone: boolean;
  groupBy: GroupBy;
  /** A case is open beside the board: the cards say less. */
  compact: boolean;
  openCaseId?: string;
  now: Date;
  onOpen: (job: Job) => void;
  onTake: (job: Job) => void;
  takingId: string | null;
  onMove: (job: Job, to: TicketStatus) => void;
};

/**
 * Lanes: the job states as columns. Not grouped: each column a light band from top to
 * bottom. Grouped by team or case: the columns' heads stay on top and each group is a full-width band
 * with its own head (name, how many, "1 to pick up"), its row of cells under it, a hairline between
 * groups; an empty cell draws nothing. Your own jobs can be dragged to the states the api allows
 * (in a group, within the group); only those columns light up.
 */
export function Lanes({ jobs, doneToday, showDone, groupBy, compact, openCaseId, now, onOpen, onTake, takingId, onMove }: Props) {
  const [drag, setDrag] = useState<{ job: Job; group: string } | null>(null);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const cols: { status: TicketStatus; label: string }[] = showDone ? [...COLUMNS, { status: "done", label: "Done today" }] : COLUMNS;
  const all = showDone ? [...jobs, ...doneToday] : jobs;
  const count = (s: TicketStatus) => all.filter((j) => j.status === s).length;
  const grid = { gridTemplateColumns: `repeat(${cols.length}, minmax(7.5rem, 1fr))` };

  const allowed = (status: TicketStatus, group: string) => !!drag && drag.group === group && moveTargets(drag.job).includes(status);
  const dropProps = (status: TicketStatus, group: string) => ({
    onDragOver: (e: DragEvent) => {
      if (allowed(status, group)) e.preventDefault();
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      if (drag && allowed(status, group)) onMove(drag.job, status);
      setDrag(null);
    },
  });
  const cardsOf = (list: Job[], group: string, showTeam: boolean) =>
    [...list].sort(byUrgency).map((j) => (
      <JobCard
        key={j.id}
        job={j}
        now={now}
        open={!!j.case && j.case.id === openCaseId}
        compact={compact}
        showTeam={showTeam && !compact}
        onOpen={onOpen}
        onTake={onTake}
        taking={takingId === j.id}
        draggable={moveTargets(j).length > 0 && j.status !== "done"}
        onDragStart={(e, job) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", job.key);
          setDrag({ job, group });
        }}
        onDragEnd={() => setDrag(null)}
      />
    ));
  const cellTone = (status: TicketStatus, group: string) =>
    drag && drag.group === group && drag.job.status !== status ? (allowed(status, group) ? DROP_TONE.allowed : DROP_TONE.refused) : "";

  const colHead = (c: { status: TicketStatus; label: string }) => (
    <>
      {!compact && <StateIcon status={c.status} />}
      <span className="truncate font-semibold">{c.label}</span>
      <span className="text-muted-foreground">{count(c.status)}</span>
    </>
  );

  // Not grouped: each column a faint band from top to bottom, its head inside it.
  if (groupBy === "none")
    return (
      <div className="grid min-h-full min-w-0 flex-1 gap-2 text-sm" style={grid}>
        {cols.map((c) => (
          <div key={c.status} data-column={c.status} {...dropProps(c.status, "all")} className={cn("flex min-w-0 flex-col rounded-2xl bg-band", cellTone(c.status, "all"))}>
            <div className="flex min-w-0 items-center gap-2 px-3 pt-3 pb-2">{colHead(c)}</div>
            <div className="flex flex-col gap-2 px-2 pb-3">
              {allowed(c.status, "all") && <DropMessage status={c.status} />}
              {cardsOf(
                all.filter((j) => j.status === c.status),
                "all",
                true,
              )}
            </div>
          </div>
        ))}
      </div>
    );

  const groups = groupsOf(all, groupBy);
  return (
    <div className="flex min-w-0 flex-col overflow-x-auto text-sm">
      <div className="sticky top-0 z-10 grid gap-2 border-b border-border bg-background py-2" style={grid}>
        {cols.map((c) => (
          <div key={c.status} className="flex min-w-0 items-center gap-2 px-3">
            {colHead(c)}
          </div>
        ))}
      </div>
      {groups.map((g) => (
        <Band key={g.key} group={g} folded={folded.has(g.key)} onFold={() => setFolded((s) => toggle(s, g.key))}>
          <div className="grid gap-2 pt-2" style={grid}>
            {cols.map((c) => (
              <div key={c.status} data-column={c.status} {...dropProps(c.status, g.key)} className={cn("flex min-h-12 min-w-0 flex-col gap-2 rounded-2xl", cellTone(c.status, g.key))}>
                {allowed(c.status, g.key) && <DropMessage status={c.status} />}
                {cardsOf(
                  g.jobs.filter((j) => j.status === c.status),
                  g.key,
                  groupBy !== "team",
                )}
              </div>
            ))}
          </div>
        </Band>
      ))}
    </div>
  );
}

function toggle(s: Set<string>, k: string): Set<string> {
  const n = new Set(s);
  if (n.has(k)) n.delete(k);
  else n.add(k);
  return n;
}

/** One group in the grouped lanes: its head (fold, name, how many, what needs a move) and its row. */
function Band({ group: g, folded, onFold, children }: { group: JobGroup; folded: boolean; onFold: () => void; children: ReactNode }) {
  const facts = [
    g.late ? `${g.late} late` : null,
    g.guestsWaiting ? `${g.guestsWaiting} ${g.guestsWaiting === 1 ? "guest" : "guests"} waiting` : null,
    g.urgentNobody ? `${g.urgentNobody} urgent, nobody yet` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className="border-b border-border py-2">
      <button type="button" aria-expanded={!folded} onClick={onFold} className={cn("flex h-9 w-full cursor-pointer items-center gap-2 rounded-xl bg-band px-3 text-left hover:bg-muted", FOCUS_RING)}>
        {folded ? <ChevronRightIcon style={ICON_16} /> : <ChevronDownIcon style={ICON_16} />}
        <span className="pl-1 font-semibold">{g.name}</span>
        <span className="text-muted-foreground">{g.jobs.length}</span>
        {g.toPickUp > 0 && (
          <Status tone="attention" size="compact" className="font-normal">
            {g.toPickUp} to pick up
          </Status>
        )}
        {facts && <span className="text-muted-foreground">{facts}</span>}
      </button>
      {!folded && children}
    </section>
  );
}

export type { Column };
