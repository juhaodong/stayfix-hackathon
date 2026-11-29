import type { JobCard as Job, TicketStatus } from "@stayfix/contracts";
import { BuildingIcon, PriorityIcon, UserIcon, UsersIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import type { DragEvent } from "react";

import { ICON_16, QB } from "@/components/case-group/ui";
import { FOCUS_RING } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";
import { firstName } from "@/lib/format";

import { dueLabel, holdLine, personName, shownPriority, since, STATE_LABEL } from "./jobs";

/**
 * A job's state as a small mark beside its title and its column's name:
 * an empty ring to do, a dot accepted, half filled in progress, a pause on hold, a tick done. Never
 * alone: the column or the card's line says the word.
 */
export function StateIcon({ status, size = 16, className }: { status: TicketStatus; size?: number; className?: string }) {
  const strong = status === "in_progress" || status === "blocked";
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={cn("shrink-0", strong ? "text-foreground" : "text-muted-foreground", className)}>
      <circle cx="12" cy="12" r="7" />
      {status === "acknowledged" && <circle cx="12" cy="12" r="2.5" fill="currentColor" />}
      {status === "in_progress" && <path d="M12 5a7 7 0 0 1 0 14z" fill="currentColor" />}
      {status === "blocked" && <path d="M10 9v6M14 9v6" />}
      {status === "done" && <path d="m9 12 2 2 4-4" />}
    </svg>
  );
}

/** A property's icon: 16px, and it gives way first in a narrow card (as the design's does). */
const PROP_ICON = { width: 16, height: 16, minWidth: 0 } as const;

/** Nobody has it: a dashed ring where a face would be. */
const Nobody = () => <span aria-label="Nobody yet" className="size-6 shrink-0 rounded-full border border-dashed border-input" />;

/**
 * One job as a card. In this order: the key with who
 * has it on the right ("You", their first name and face, "Nobody", or "To pick up" when it is your
 * team's and nobody's); the state's mark and the title; where and which case, the priority when it is
 * Urgent or High, the team when the board is not grouped by team; the one fact to know (a guest
 * waiting, or why it is on hold); the due time with "Late" or "Take it". The whole card opens the case
 * beside the board. `compact`: the case is open beside it, the card keeps the key, the face, the title
 * and the time.
 */
export function JobCard({
  job,
  now,
  open,
  compact = false,
  showTeam = false,
  showState = false,
  onOpen,
  onTake,
  taking = false,
  draggable = false,
  onDragStart,
  onDragEnd,
}: {
  job: Job;
  now: Date;
  open: boolean;
  compact?: boolean;
  showTeam?: boolean;
  /** Outside the columns (the map's list) the card says its state. */
  showState?: boolean;
  onOpen: (job: Job) => void;
  onTake: (job: Job) => void;
  taking?: boolean;
  draggable?: boolean;
  onDragStart?: (e: DragEvent, job: Job) => void;
  onDragEnd?: () => void;
}) {
  const priority = shownPriority(job.priority);
  const due = job.dueAt ? dueLabel(job.dueAt, now) : null;
  const person = personName(job);
  const right = compact ? (
    person ? <PersonAvatar name={person} className="size-6" /> : <Nobody />
  ) : person ? (
    <span className="inline-flex items-center gap-2" title={person}>
      <span>{job.mine ? "You" : firstName(person)}</span>
      <PersonAvatar name={person} className="size-6" />
    </span>
  ) : job.takeable ? (
    <Status tone="attention" size="compact" className="font-normal">
      To pick up
    </Status>
  ) : (
    <span className="inline-flex items-center gap-2">
      <span>Nobody</span>
      <Nobody />
    </span>
  );
  return (
    <article
      data-job={job.key}
      draggable={draggable}
      onDragStart={draggable ? (e) => onDragStart?.(e, job) : undefined}
      onDragEnd={draggable ? onDragEnd : undefined}
      className={cn("relative isolate rounded-2xl bg-card text-sm", !job.case && "border border-border", draggable && "cursor-grab active:cursor-grabbing")}
    >
      {job.case && (
        // The card's one button covers it all and draws its border (an outlined shape, DESIGN.md §3.6);
        // what the card says lies over it and lets the press through, except "Take it".
        <button
          type="button"
          aria-label={`${job.key}: ${job.title}. Open its case.`}
          aria-current={open || undefined}
          onClick={() => onOpen(job)}
          className={cn("absolute inset-0 -z-10 cursor-pointer rounded-2xl border border-border hover:border-input hover:bg-muted/40", job.parent && "border-dashed", open && "border-foreground bg-muted", FOCUS_RING)}
        />
      )}
      <div className={cn("pointer-events-none flex flex-col gap-2 p-3", job.case && "border border-transparent")}>
        {job.parent && !compact && <p className="truncate text-muted-foreground">↳ {job.parent.key} {job.parent.title}</p>}
        <div className="flex min-h-6 items-center gap-2 text-muted-foreground">
          <span className="min-w-0 truncate">
            {job.key}
            {showState && ` · ${job.phase?.label ?? STATE_LABEL[job.status]}`}
          </span>
          <span className="flex-1" />
          {right}
        </div>
        {compact ? (
          <p className="font-medium text-foreground">{job.title}</p>
        ) : (
          <p className="flex items-start gap-2">
            <StateIcon status={job.status} className="mt-[2px]" />
            <span className="font-medium text-foreground">{job.title}</span>
          </p>
        )}
        {!compact && (
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1">
              <BuildingIcon style={PROP_ICON} className="shrink" />
              {[job.place.label, job.case?.key].filter(Boolean).join(" · ")}
            </span>
            {priority && (
              <span className="inline-flex items-center gap-1">
                <PriorityIcon style={PROP_ICON} className="shrink" />
                {priority} priority
              </span>
            )}
            {showTeam && (
              <span className="inline-flex items-center gap-1">
                <UsersIcon style={PROP_ICON} className="shrink" />
                {job.team.name}
              </span>
            )}
          </div>
        )}
        {!compact && job.facts.guestWaitingSince && (
          <p className="flex items-center gap-2">
            <UserIcon style={ICON_16} />
            Guest waiting {since(job.facts.guestWaitingSince, now)}
          </p>
        )}
        {!compact && !job.facts.guestWaitingSince && job.status === "blocked" && <p className="text-muted-foreground">{job.blockedBy ? `Blocked by ${job.blockedBy.key}` : holdLine(job, now)}</p>}
        {!compact && job.blocks && <p className="text-foreground">Blocks {job.blocks.key}</p>}
        {!compact && !!job.subJobs?.length && (
          <div className="flex flex-col gap-1 border-t border-border pt-2 text-muted-foreground">
            <span>{`Sub-jobs ${job.subJobs.filter((x) => x.status === "done").length}/${job.subJobs.length}`}</span>
            {job.subJobs.map((x) => (
              <span key={x.id} className="flex items-center gap-1.5">
                <StateIcon status={x.status} size={14} />
                <span className="whitespace-nowrap tabular-nums">{x.key}</span>
                <span className="min-w-0 truncate text-foreground">{x.title}</span>
              </span>
            ))}
          </div>
        )}
        {(due || job.facts.late || job.takeable) && (
          <div className="flex min-h-6 items-center gap-2">
            {due && <span className={cn("whitespace-nowrap", job.facts.late ? "font-medium text-foreground" : "text-muted-foreground")}>{compact ? due : `Due ${due}`}</span>}
            <span className="flex-1" />
            {job.facts.late && (
              <Status tone="hold" size="compact" className="font-normal">
                Late
              </Status>
            )}
            {job.takeable && !job.facts.late && !compact && (
              <button type="button" disabled={taking} className={cn(QB, "pointer-events-auto")} onClick={() => onTake(job)}>
                Take it
              </button>
            )}
          </div>
        )}
        {compact && job.takeable && (
          <div>
            <Status tone="attention" size="compact" className="font-normal">
              To pick up
            </Status>
          </div>
        )}
      </div>
    </article>
  );
}
