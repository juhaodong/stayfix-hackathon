import type { JobCard as Job, TeamKind, TicketStatus } from "@stayfix/contracts";
import { BroomIcon, ChevronDownIcon, ChevronRightIcon, RepairIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { useState, type ReactNode } from "react";

import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { AssignMenu } from "@/components/jobs/assign-menu";
import { FOCUS_RING, QuietButton } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";
import { firstName } from "@/lib/format";

import { StateIcon } from "./job-card";
import { byUrgency, holdChip, personName, since } from "./jobs";

export type SubJobsShown = "nested" | "rows" | "hidden";

/** Who handles a case and its guest, from the Cases list, for a case's row. */
export type CaseInfo = { guestName: string | null; mine: boolean; managerId: string; handler: { kind: "fixie" } | { kind: "needs_someone" } | { kind: "person"; id: string | null; name: string } | null };

/** A case as the assign control addresses it: its handler is whoever answers its guest. */
export type CaseRef = { id: string; key: string; conversationId: string };

/**
 * The Board as a list: each case is a row with its jobs nested under it on a tree line; a job with no
 * case (the imported plan) is a row of its own among them. The viewer's own come first under "Yours"
 * (cases they handle or have a job in, their loose jobs), then the rest under "Open"; each the most
 * urgent first. Who has a row is its Assign menu. Done today is folded at the end. A sub-job sits
 * under its parent with a tree line whatever its own state, unless `subJobs` puts it on its own row
 * ("↳ SF-199") or hides it.
 */
export function JobList({
  jobs,
  doneToday,
  subJobs,
  cases,
  now,
  openCaseId,
  onOpen,
  onOpenCase,
  onTake,
  takingId,
  onAssign,
  onAssignCase,
}: {
  jobs: Job[];
  doneToday: Job[];
  subJobs: SubJobsShown;
  cases: Map<string, CaseInfo>;
  now: Date;
  openCaseId?: string;
  onOpen: (j: Job) => void;
  onOpenCase: (caseId: string) => void;
  onTake: (j: Job) => void;
  takingId: string | null;
  /** Give a job to someone from its row; absent, the row shows who has it and nothing more. */
  onAssign?: (j: Job, id: string, name: string) => void;
  /** Give a case's guest to someone from its row. */
  onAssignCase?: (c: CaseRef, id: string, name: string) => void;
}) {
  const [doneOpen, setDoneOpen] = useState(false);
  const all = [...jobs, ...doneToday];
  const byId = new Map(all.map((j) => [j.id, j]));
  const nestedChild = (j: Job) => {
    const parent = j.parent && byId.get(j.parent.id);
    return subJobs === "nested" && !!parent && (parent.status !== "done" || j.status === "done");
  };
  const shown = (j: Job) => !(subJobs === "hidden" && j.parent);
  const top = (list: Job[]) => list.filter((j) => shown(j) && !nestedChild(j)).sort(byUrgency);
  const children = (p: Job) => (subJobs === "nested" ? all.filter((c) => c.parent?.id === p.id && (p.status !== "done" || c.status === "done")) : []);
  const tree = (list: Job[], depth: number, rails: boolean[], inCase = false): ReactNode[] =>
    list.flatMap((j, i) => {
      const last = i === list.length - 1;
      const line = depth > 0 ? { depth, last, rails } : undefined;
      const kids = children(j);
      return [
        <Row key={j.id} j={j} now={now} inCase={inCase} line={line} open={!!j.case && openCaseId === j.case.id} onOpen={onOpen} onTake={onTake} taking={takingId === j.id} showParent={subJobs === "rows"} onAssign={j.status === "done" || j.status === "cancelled" ? undefined : onAssign} />,
        ...tree(kids, depth + 1, depth > 0 ? [...rails, !last] : rails, inCase),
      ];
    });
  const done = doneToday.length > 0 && (
    <section aria-label="Done today" className="flex flex-col">
      <Fold open={doneOpen} onToggle={() => setDoneOpen((x) => !x)} label="Done today" count={doneToday.length} />
      {doneOpen &&
        top(doneToday).map((j) => (
          <div key={j.id} className="flex flex-col border-b border-border">
            {tree([j], 0, [])}
          </div>
        ))}
    </section>
  );

  const byCase = new Map<string, Job[]>();
  const loose: Job[] = [];
  for (const j of jobs) {
    if (j.case) byCase.set(j.case.id, [...(byCase.get(j.case.id) ?? []), j]);
    else loose.push(j);
  }
  const progressOf = (c: NonNullable<Job["case"]>, open: Job[]) => {
    if (c.jobs) return c.jobs;
    const done = doneToday.filter((d) => d.case?.id === c.id).length;
    return { done, total: done + open.length };
  };
  const items = [
    ...[...byCase.entries()].map(([id, list]) => ({ kind: "case" as const, id, list: top(list), first: top(list)[0] ?? list[0]!, mine: !!cases.get(id)?.mine || list.some((j) => j.mine) })),
    ...top(loose).map((j) => ({ kind: "job" as const, id: j.id, list: [j], first: j, mine: j.mine })),
  ].sort((a, b) => byUrgency(a.first, b.first));
  const yours = items.filter((i) => i.mine);
  const rest = items.filter((i) => !i.mine);
  const label = (text: string, count: number) => (
    <h3 className="m-0 flex h-8 items-center gap-2 px-3 text-sm font-medium text-muted-foreground">
      <span>{text}</span>
      <span className="font-normal">{count}</span>
    </h3>
  );
  const ordered = yours.length ? [{ title: "Yours", list: yours }, { title: "Open", list: rest }] : [{ title: null, list: rest }];
  const row = (item: (typeof items)[number]) => {
    if (item.kind === "job")
      return (
        <section key={item.id} aria-label={item.first.key} className="flex flex-col border-b border-border">
          {tree([item.first], 0, [])}
        </section>
      );
    const c = item.first.case!;
    return (
      <section key={item.id} aria-label={`${item.first.place.label} · ${c.key}`} className="flex flex-col border-b border-border">
        <CaseRow
          caseKey={c.key}
          topic={c.title}
          place={item.first.place.label}
          jobs={item.list}
          progress={progressOf(c, jobs.filter((j) => j.case?.id === c.id))}
          info={cases.get(c.id)}
          open={openCaseId === c.id}
          onOpen={() => onOpenCase(c.id)}
          onAssign={onAssignCase && ((id, name) => onAssignCase({ id: c.id, key: c.key, conversationId: c.conversationId }, id, name))}
        />
        {tree(item.list, 1, [], true)}
      </section>
    );
  };
  return (
    <div className="@container flex flex-col">
      {ordered.map(
        (group) =>
          group.list.length > 0 && (
            <div key={group.title ?? "all"} className={cn("flex flex-col", group.title === "Open" && "mt-4")}>
              {group.title && label(group.title, group.list.length)}
              {group.list.map(row)}
            </div>
          ),
      )}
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
      {hint && <span className="ml-2 text-muted-foreground @max-3xl:hidden">{hint}</span>}
    </button>
  );
}

/** A case's own state, from its open jobs: at work, on hold, or still to do. */
function caseState(jobs: Job[]): TicketStatus {
  if (jobs.some((j) => j.status === "in_progress")) return "in_progress";
  if (jobs.length && jobs.every((j) => j.status === "blocked")) return "blocked";
  if (jobs.some((j) => j.status === "acknowledged")) return "acknowledged";
  return "todo";
}

export const ROW = cn("group relative grid min-h-11 cursor-pointer grid-cols-[20px_84px_20px_minmax(0,1fr)_auto] items-center gap-2 pr-3 text-sm hover:bg-muted/60 aria-[current=true]:bg-muted", FOCUS_RING);
const INDENT = 24;
export const rowStart = (depth: number) => ({ paddingLeft: 12 + depth * INDENT });

export function PriorityMark({ priority }: { priority: Job["priority"] }) {
  return (
    <span className={cn("flex size-[18px] items-center justify-center rounded text-xs", priority === "p1" ? "bg-foreground font-bold text-background" : "text-muted-foreground")} title={priority === "p1" ? "Urgent" : undefined}>
      {priority === "p1" ? "!" : priority === "p2" ? "↑" : ""}
    </span>
  );
}

/** How many of a case's jobs are done: a ring that fills, and "1/3". */
function Progress({ done, total }: { done: number; total: number }) {
  const r = 5;
  const len = 2 * Math.PI * r;
  return (
    <span className="flex h-6 items-center gap-[6px] rounded-full border border-border px-2 text-muted-foreground tabular-nums" title={`${done} of ${total} jobs done`}>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className="-rotate-90">
        <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeOpacity={0.35} strokeWidth="1.5" />
        {done > 0 && <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={`${(len * done) / total} ${len}`} />}
      </svg>
      {done}/{total}
    </span>
  );
}

/** The tree line into a nested row: the ancestors' lines that go on past it, then its own elbow. */
export function TreeLine({ depth, last, rails }: { depth: number; last: boolean; rails: boolean[] }) {
  const x = (level: number) => 12 + (level - 1) * INDENT + 9;
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-y-[-1px] left-0">
      {rails.map((on, i) => on && <span key={i} className="absolute inset-y-0 border-l border-input" style={{ left: x(i + 1) }} />)}
      {!last && <span className="absolute top-1/2 bottom-0 border-l border-input" style={{ left: x(depth) }} />}
      <span className="absolute top-0 h-1/2 w-[11px] rounded-bl-md border-b border-l border-input" style={{ left: x(depth) }} />
    </span>
  );
}

function Who({ name, face }: { name: string; face: ReactNode }) {
  return (
    <>
      {face}
      <span className="truncate text-foreground @max-3xl:hidden" title={name || undefined}>
        {name}
      </span>
    </>
  );
}

const CELL = "flex w-44 items-center gap-2 overflow-hidden @max-3xl:w-auto";

/**
 * Who has a row's job, or answers a case's guest. With `onAssign` it is the Assign menu's button:
 * choosing someone assigns from the row, and the row itself does not open.
 */
function AssignCell({ label, team, teamId, managerId, currentId, onAssign, children }: { label: string; team: TeamKind; teamId?: string | null; managerId?: string | null; currentId: string | null | undefined; onAssign?: (id: string, name: string) => void; children: ReactNode }) {
  if (!onAssign) return <span className={CELL}>{children}</span>;
  return (
    <span className="contents" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <AssignMenu
        team={team}
        teamId={teamId}
        managerId={managerId}
        currentId={currentId}
        onAssign={onAssign}
        trigger={
          <button type="button" aria-label={label} title={label} className={cn(CELL, "group/assign -my-1 -ml-1.5 cursor-pointer rounded-lg border border-border px-1.5 py-0.5 text-left hover:border-input hover:bg-background aria-expanded:border-input", FOCUS_RING)}>
            {children}
          </button>
        }
      />
    </span>
  );
}
export const NOBODY = <span aria-hidden="true" className="size-6 shrink-0 rounded-full border border-dashed border-input" />;

/** A case as a row like its jobs': its number, its state, the topic and guest; how many jobs are done and who handles it. It opens the case. */
function CaseRow({
  caseKey,
  topic,
  place,
  jobs,
  progress,
  info,
  open,
  onOpen,
  onAssign,
}: {
  caseKey: string;
  topic: string;
  place: string;
  jobs: Job[];
  progress: { done: number; total: number };
  info: CaseInfo | undefined;
  open: boolean;
  onOpen: () => void;
  onAssign?: (id: string, name: string) => void;
}) {
  const urgent = [...jobs].sort(byUrgency)[0];
  const handler = info?.handler;
  return (
    <div
      role="button"
      tabIndex={0}
      data-row-opens=""
      aria-current={open || undefined}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}
      className={ROW}
      style={rowStart(0)}
    >
      <PriorityMark priority={urgent?.priority ?? "p3"} />
      <span className="whitespace-nowrap text-muted-foreground tabular-nums">{caseKey}</span>
      <StateIcon status={caseState(jobs)} />
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium">{topic}</span>
        <span className="shrink-0 whitespace-nowrap text-muted-foreground @max-3xl:hidden">{[info?.guestName && firstName(info.guestName), place].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="flex items-center gap-3 whitespace-nowrap text-muted-foreground">
        <Progress done={progress.done} total={progress.total} />
        <AssignCell label={`Who answers the guest of ${caseKey}`} team="guest_communication" managerId={info?.managerId} currentId={handler?.kind === "person" ? handler.id : null} onAssign={onAssign}>
          {handler?.kind === "needs_someone" ? (
            <>
              {NOBODY}
              <Status tone="attention" size="compact">
                Needs someone
              </Status>
            </>
          ) : handler?.kind === "fixie" ? (
            <Who name="Fixie" face={<FixieAvatar className="size-6" />} />
          ) : handler?.kind === "person" ? (
            <Who name={info?.mine ? "You" : firstName(handler.name)} face={<PersonAvatar name={handler.name} className="size-6 shrink-0" />} />
          ) : (
            <Who name="" face={NOBODY} />
          )}
        </AssignCell>
        <span className="w-36 @max-3xl:hidden" />
        <span className="w-20 @max-3xl:hidden" />
      </span>
    </div>
  );
}

function Row({
  j,
  now,
  line,
  inCase = false,
  open,
  onOpen,
  onTake,
  taking,
  showParent = false,
  onAssign,
}: {
  j: Job;
  now: Date;
  line?: { depth: number; last: boolean; rails: boolean[] };
  inCase?: boolean;
  open: boolean;
  onOpen: (j: Job) => void;
  onTake: (j: Job) => void;
  taking: boolean;
  showParent?: boolean;
  onAssign?: (j: Job, id: string, name: string) => void;
}) {
  const who = personName(j);
  const Dept = j.department === "housekeeping" ? BroomIcon : RepairIcon;
  const subsDone = j.subJobs?.filter((s) => s.status === "done").length ?? 0;
  const chip = holdChip(j, now);
  const fact = j.facts.guestWaitingSince ? `${j.case ? "Guest" : "Someone"} waiting ${since(j.facts.guestWaitingSince, now)}` : j.facts.late ? "Late" : null;
  return (
    <div
      role="button"
      tabIndex={0}
      data-row-opens=""
      aria-current={open || undefined}
      onClick={() => onOpen(j)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen(j))}
      className={ROW}
      style={rowStart(line?.depth ?? 0)}
    >
      {line && <TreeLine {...line} />}
      <PriorityMark priority={j.priority} />
      <span className="whitespace-nowrap text-muted-foreground tabular-nums">{j.key}</span>
      <StateIcon status={j.status} />
      <span className="flex min-w-0 items-center gap-2">
        {showParent && j.parent && <span className="shrink-0 text-muted-foreground">↳ {j.parent.key}</span>}
        <span className="truncate font-medium">{j.title}</span>
        {!!j.subJobs?.length && <span className="shrink-0 text-muted-foreground">{`${subsDone} of ${j.subJobs.length} done`}</span>}
        {chip && (
          <Status tone="hold" size="compact" className="max-w-80 min-w-0 shrink overflow-hidden">
            <span className="truncate" title={chip}>
              {chip}
            </span>
          </Status>
        )}
        {j.blocks && <span className="shrink-0 whitespace-nowrap text-muted-foreground @max-3xl:hidden">Holds {j.blocks.key}</span>}
        {fact && <span className="shrink-0 whitespace-nowrap text-muted-foreground @max-3xl:hidden">{fact}</span>}
      </span>
      <span className="flex items-center gap-3 whitespace-nowrap text-muted-foreground">
        {!inCase && <span className="@max-5xl:hidden">{[j.case?.key, j.place.label].filter(Boolean).join(" · ")}</span>}
        <Dept aria-label={j.department === "housekeeping" ? "Cleaning" : "Repair"} />
        <AssignCell label={`Who has ${j.key}`} team={j.team.kind} teamId={j.team.id} currentId={j.person?.id} onAssign={onAssign && ((id, name) => onAssign(j, id, name))}>
          {who ? <PersonAvatar name={who} className="size-6 shrink-0" /> : NOBODY}
          {who || !onAssign ? (
            <span className="truncate text-foreground @max-3xl:hidden">{j.mine ? "You" : who ? (j.person ? firstName(who) : who) : "Nobody yet"}</span>
          ) : (
            <span className="truncate text-foreground @max-3xl:hidden">
              <span className="group-hover/assign:hidden">Nobody yet</span>
              <span className="hidden group-hover/assign:inline">Assign</span>
            </span>
          )}
        </AssignCell>
        <span className="w-36 truncate text-right tabular-nums @max-3xl:hidden">{(chip && j.phase?.phase === "on_hold") || j.phase?.phase === "unassigned" ? "" : (j.phase?.label ?? "")}</span>
        <span className="flex w-20 justify-end @max-3xl:w-auto">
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
      </span>
    </div>
  );
}
