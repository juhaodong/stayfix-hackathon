import type { PanelCase } from "@stayfix/contracts";
import { CloseIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { CaseLoading, PanelMessage } from "@/components/case/case-panel";
import { isClosed } from "@/components/case/closed";
import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { TeamNotes } from "@/components/groups/team-notes";
import { StateIcon } from "@/components/jobs/job-card";
import { NOBODY, PriorityMark, rowStart, TreeLine } from "@/components/jobs/job-list";
import { useTakeIt } from "@/components/messages/room";
import { buttonClass, FOCUS_RING, PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { ExpandButton, SCROLL } from "@/components/shell/panel";
import { GROUP_TITLE } from "@/components/shell/rows";
import { Status } from "@/components/shell/status";
import { CantReach } from "@/components/shell/unreachable";
import { ApiError, ME, reasonSentence } from "@/lib/api";
import { firstName, when } from "@/lib/format";
import { useBoardQuery, usePanel } from "@/lib/panel";
import { caseQuery } from "@/lib/queries";
import { useReadFailure } from "@/lib/reach";

import { caseWord } from "./case-group";
import { TodoList } from "./todo-list";
import { JobDetail, PhaseMark } from "./work-panel";

type Job = NonNullable<NonNullable<PanelCase["group"]>["jobs"]>[number];

/**
 * A case opened beside a page that is not Cases (Board, an apartment, a person): its progress, not
 * its chat. Who and where, what happened so far, its jobs nested like the Board's, what it waits for,
 * the team's to-do and notes; "Take it" and "Open conversation" (the chat on Cases) at the foot.
 */
export function CasePeek({ caseId, onClose }: { caseId: string; onClose?: () => void }) {
  const { data: d, error, dataUpdatedAt, failureCount, failureReason, refetch } = useQuery(caseQuery(caseId, useBoardQuery()));
  const read = useReadFailure({ failureCount, failureReason, dataUpdatedAt });
  if (!d && read.failing) return <CantReach className="flex flex-col items-start gap-2 px-6 pt-24" server={read.serverDown} onRetry={() => void refetch()} />;
  if (!d && error instanceof ApiError && error.status === 404) return <PanelMessage title="This case is not on your board." />;
  if (!d && error) return <PanelMessage title="This case did not load" body={reasonSentence(error.message)} />;
  if (!d) return <CaseLoading />;
  return <Peek d={d} onClose={onClose} />;
}

function Peek({ d, onClose }: { d: PanelCase; onClose?: () => void }) {
  const panel = usePanel();
  const jobs = d.group?.jobs ?? [];
  const open = panel.job ? jobs.find((j) => j.ticketKey === panel.job || j.ticketId === panel.job) : undefined;
  const closed = isClosed(d);
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border px-6">
        <h2 className="min-w-0 flex-1 truncate text-lg leading-snug font-bold tracking-[-0.015em]">
          {d.card.place}
          {d.card.caseKey && <span> · {d.card.caseKey}</span>}
        </h2>
        <ExpandButton />
        {onClose && (
          <button type="button" aria-label="Close this case" title="Close this case" onClick={onClose} className={cn(buttonClass("outlined", "sm"), "size-9 shrink-0 px-0")}>
            <CloseIcon aria-hidden="true" />
          </button>
        )}
      </header>
      <div className={cn("min-h-0 flex-1 overflow-y-auto", SCROLL)}>
        {open ? (
          <JobDetail d={d} job={open} onBack={() => panel.openJob(undefined)} />
        ) : (
          <div className="flex flex-col gap-8 px-6 pt-5 pb-10">
            <Summary d={d} />
            <Progress d={d} />
            <Jobs jobs={jobs} onOpen={(j) => panel.openJob(j.ticketKey)} />
            <WaitingOn d={d} />
            {!closed && <TodoList d={d} closed={closed} />}
            {d.card.origin === "guest" && (
              <div className="-mx-6">
                <TeamNotes conversationId={d.conversationId} />
              </div>
            )}
          </div>
        )}
      </div>
      <Actions d={d} />
    </div>
  );
}

/** Who and where: the problem, the guest and their stay, where it stands and who has it. */
function Summary({ d }: { d: PanelCase }) {
  const { tone, word } = caseWord(d);
  const handler = d.card.handler;
  const rest = d.subtitle
    .split(" · ")
    .filter((x) => x !== d.card.place)
    .join(" · ");
  return (
    <section aria-label="The case" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-lg font-semibold">{d.card.title}</h3>
        {rest && <p className="text-base text-muted-foreground">{rest}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Status tone={tone} className="min-w-0">
          <span className="truncate">{word}</span>
        </Status>
        {handler?.state === "needs_someone" ? (
          <Status tone="attention">Needs someone</Status>
        ) : handler?.state === "person" && handler.person ? (
          <Who face={<PersonAvatar name={handler.person.name} className="size-6 shrink-0" />} name={handler.person.id === ME.id ? "You" : firstName(handler.person.name)} />
        ) : handler?.state === "fixie" ? (
          <Who face={<FixieAvatar className="size-6" />} name="Fixie" />
        ) : null}
      </div>
    </section>
  );
}

function Who({ face, name }: { face: ReactNode; name: string }) {
  return (
    <span className="flex items-center gap-2 text-sm">
      {face}
      {name}
    </span>
  );
}

/** What happened, oldest first: the work's and the owner's steps from the case's events, one line each with its time. */
function Progress({ d }: { d: PanelCase }) {
  const steps = (d.group?.events ?? []).filter((e) => e.kind !== "decision").sort((a, b) => a.at.localeCompare(b.at));
  if (!steps.length) return null;
  return (
    <section className="flex flex-col gap-3">
      <h3 className={GROUP_TITLE}>Progress</h3>
      <ol className="m-0 flex list-none flex-col p-0">
        {steps.map((e, i) => (
          <li key={`${e.at}-${i}`} className="relative flex gap-3 pb-3 last:pb-0">
            {i < steps.length - 1 && <span aria-hidden="true" className="absolute top-4 bottom-0 left-[5px] border-l border-input" />}
            <span aria-hidden="true" className={cn("mt-[6px] size-[11px] shrink-0 rounded-full border border-input bg-background", i === steps.length - 1 && "border-foreground bg-foreground")} />
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 text-sm">
              {e.job && <span className="text-muted-foreground tabular-nums">{e.job.key}</span>}
              <span className="min-w-0">{stepText(e, d.card.caseKey)}</span>
            </span>
            <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{when(e.at, { until: true })}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** A step's line: the case's own first event says it was reported, a job's first that it was opened. */
function stepText(e: NonNullable<PanelCase["group"]>["events"][number], caseKey: string | undefined): string {
  if (e.job?.phase.phase === "unassigned") return `New job: ${e.job.title}`;
  if (!e.job && caseKey && e.text.startsWith(`Case ${caseKey}: `)) return `Reported: ${e.text.slice(`Case ${caseKey}: `.length)}`;
  return e.text;
}

/** The case's jobs as rows, a sub-job under its parent on a tree line; a row opens the job. */
function Jobs({ jobs, onOpen }: { jobs: Job[]; onOpen: (j: Job) => void }) {
  if (!jobs.length) return null;
  const ids = new Set(jobs.map((j) => j.ticketId));
  const roots = jobs.filter((j) => !j.parentId || !ids.has(j.parentId));
  const tree = (list: Job[], depth: number, rails: boolean[]): ReactNode[] =>
    list.flatMap((j, i) => {
      const last = i === list.length - 1;
      return [
        <JobRow key={j.ticketId} j={j} line={depth > 0 ? { depth, last, rails } : undefined} onOpen={onOpen} />,
        ...tree(
          jobs.filter((c) => c.parentId === j.ticketId),
          depth + 1,
          depth > 0 ? [...rails, !last] : rails,
        ),
      ];
    });
  return (
    <section className="flex flex-col gap-2">
      <h3 className={GROUP_TITLE}>Jobs</h3>
      <div className="-mx-3 flex flex-col">{tree(roots, 0, [])}</div>
    </section>
  );
}

function JobRow({ j, line, onOpen }: { j: Job; line?: { depth: number; last: boolean; rails: boolean[] }; onOpen: (j: Job) => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(j)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen(j))}
      className={cn("relative grid min-h-11 cursor-pointer grid-cols-[20px_72px_16px_minmax(0,1fr)_auto] items-center gap-2 rounded-lg pr-3 text-sm hover:bg-muted/60", FOCUS_RING)}
      style={rowStart(line?.depth ?? 0)}
    >
      {line && <TreeLine {...line} />}
      <PriorityMark priority={j.priority ?? "p3"} />
      <span className="whitespace-nowrap text-muted-foreground tabular-nums">{j.ticketKey}</span>
      <StateIcon status={j.status} />
      <span className="truncate font-medium" title={j.title}>
        {j.title}
      </span>
      <span className="flex items-center gap-2">
        <span className="@max-[480px]:hidden">
          <PhaseMark job={j} />
        </span>
        {j.assignee ? <PersonAvatar name={j.assignee} title={j.assignee} className="size-6 shrink-0" /> : NOBODY}
      </span>
    </div>
  );
}

/** What the case waits for now, in plain words: a part, the owner's OK, somebody to take a job, an answer. */
function WaitingOn({ d }: { d: PanelCase }) {
  const waits = d.closed ? [] : (d.waitingFor ?? []);
  if (!waits.length) return null;
  return (
    <section className="flex flex-col gap-3">
      <h3 className={GROUP_TITLE}>Waiting on</h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {waits.map((w, i) => (
          <li key={`${w.label}-${i}`} className="flex items-baseline gap-3 text-base">
            <span aria-hidden="true" className={cn("size-2 shrink-0 translate-y-[-1px] rounded-full", w.you ? "bg-primary" : "bg-muted-foreground/50")} />
            <span className="min-w-0">
              {w.label}
              {!w.label.includes(firstName(w.who)) && <span className="text-muted-foreground"> · {w.who}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The foot: "Take it" while the case needs someone and Fixie holds the chat, and the way to its chat on Cases. */
function Actions({ d }: { d: PanelCase }) {
  const navigate = useNavigate();
  const canTake = d.card.origin === "guest" && d.mode === "agent" && d.card.handler?.state === "needs_someone" && !isClosed(d);
  const takeIt = useTakeIt(
    d.conversationId,
    d.members.some((m) => m.id === ME.id),
  );
  return (
    <footer className="flex shrink-0 items-center gap-2 border-t border-border px-6 py-3">
      {canTake && (
        <PrimaryButton size="sm" disabled={takeIt.isPending} onClick={() => takeIt.mutate()}>
          Take it
        </PrimaryButton>
      )}
      <QuietButton
        size="sm"
        onClick={() => void navigate({ to: "/cases", search: (prev: Record<string, unknown>) => ({ ...prev, case: d.card.caseId, tab: undefined, job: undefined, chat: undefined, fixie: undefined, view: undefined }) })}
      >
        Open conversation
      </QuietButton>
    </footer>
  );
}
