import type { FixCallout, PanelCase, Team } from "@stayfix/contracts";
import { BroomIcon, IdeaIcon, RepairIcon, UserIcon } from "@stayfix/ui/compound/icon";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@stayfix/ui/core/components/ui/hover-card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@stayfix/ui/core/components/ui/dropdown-menu";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Callout } from "@/components/case/fix-tab";
import { RefundDecision } from "@/components/case/refund-callout";
import { boardJobsQuery } from "@/components/jobs/jobs";
import { PrimaryButton, QuietButton, TextButton } from "@/components/shell/buttons";
import { DayTimePicker, localOf, nextSlot } from "@/components/shell/day-time";
import { GROUP_TITLE } from "@/components/shell/rows";
import { Status, type StatusTone } from "@/components/shell/status";
import { useCaseCommand } from "@/components/ticket/commands";
import { ME } from "@/lib/api";
import { clock, firstName, TEAM_LABEL } from "@/lib/format";
import { usePanel } from "@/lib/panel";
import { teamsQuery } from "@/lib/queries-docs";

type Job = NonNullable<NonNullable<PanelCase["group"]>["jobs"]>[number];
type Suggestion = Extract<FixCallout, { kind: "suggestion" }>;


/** Open jobs per person, from the Board's own read (cached when the Board was open). */
function useLoad(): Map<string, number> {
  const { data } = useQuery({ ...boardJobsQuery({ scope: "all" }), staleTime: 60_000 });
  const load = new Map<string, number>();
  for (const j of data?.jobs ?? []) if (j.person?.id) load.set(j.person.id, (load.get(j.person.id) ?? 0) + 1);
  return load;
}

const loadWord = (n: number | undefined) => (!n ? "No open jobs" : n === 1 ? "1 open job" : `${n} open jobs`);

/**
 * The case's to-do at the top of Work: an open refund first, then one card per open job (the one that
 * needs someone first, on the tint ground with its actions out), then what Fixie suggests.
 */
export function TodoList({ d, closed }: { d: PanelCase; closed: boolean }) {
  const jobs = (d.group?.jobs ?? []).filter((j) => j.status !== "done" && j.status !== "cancelled");
  const done = (d.group?.jobs ?? []).filter((j) => j.status === "done").length;
  const suggested = closed ? [] : d.fix.callouts.filter((c): c is Suggestion => c.kind === "suggestion");
  const ids = new Set(jobs.map((j) => j.ticketId));
  const rank = (j: Job) => (needsSomeone(j) ? 0 : j.status === "blocked" ? 2 : 1);
  const ordered = jobs
    .filter((j) => !j.parentId || !ids.has(j.parentId))
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((p) => [p, ...jobs.filter((c) => c.parentId === p.ticketId)]);
  const { data: teams } = useQuery(teamsQuery);
  const load = useLoad();
  const refunds = closed ? [] : d.refunds.filter((r) => r.status === "open");
  const guest = d.card.guestName ? firstName(d.card.guestName) : "the guest";
  return (
    <>
      <section aria-label="To do" className="flex flex-col gap-3">
        <h3 className="flex items-baseline gap-2">
          <span className={GROUP_TITLE}>To do</span>
          <span className="text-sm text-muted-foreground">{[ordered.length ? `${ordered.length} open` : null, done ? `${done} done` : null].filter(Boolean).join(" · ")}</span>
        </h3>
        {ordered.length === 0 && refunds.length === 0 && <p className="text-base text-muted-foreground">Nothing open.</p>}
        {refunds.map((r) => (
          <div key={r.id} className="rounded-2xl border border-tint-rim bg-tint/40 p-4">
            <RefundDecision refund={r} guest={guest} primary={false} />
          </div>
        ))}
        {ordered.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {ordered.map((j) => (
              <TodoLine key={j.ticketId} d={d} job={j} sub={!!j.parentId && ids.has(j.parentId)} teams={teams ?? []} load={load} closed={closed} />
            ))}
          </ul>
        )}
      </section>
      {suggested.length > 0 && (
        <section aria-label="Fixie suggests" className="flex flex-col gap-3">
          <h3 className="flex items-center gap-2">
            <IdeaIcon aria-hidden="true" className="text-muted-foreground" />
            <span className={GROUP_TITLE}>Fixie suggests</span>
          </h3>
          <ul className="m-0 flex list-none flex-col divide-y divide-border rounded-2xl border border-border p-0">
            {suggested.map((s) => (
              <SuggestedLine key={s.suggestion.id} s={s} d={d} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Nobody has the job yet, or its phase asks for a person now. */
const needsSomeone = (j: Job) => !j.assignee || j.phase?.tone === "attention";

function TodoLine({ d, job, sub, teams, load, closed }: { d: PanelCase; job: Job; sub: boolean; teams: Team[]; load: Map<string, number>; closed: boolean }) {
  const panel = usePanel();
  const cmd = useCaseCommand();
  const [timing, setTiming] = useState(false);
  const [when, setWhen] = useState(() => (job.eta ? localOf(job.eta) : nextSlot()));
  const candidates = d.fix.callouts.find((c): c is Extract<FixCallout, { kind: "unassigned" }> => c.kind === "unassigned" && c.ticketId === job.ticketId)?.candidates ?? [];
  const team = teams.find((t) => t.kind === job.team && t.people?.length);
  const people = [
    ...candidates.filter((p) => p.id).map((p) => ({ id: p.id!, name: p.name, note: p.note })),
    ...(team?.people ?? []).filter((p) => !candidates.some((c) => c.id === p.id)).map((p) => ({ id: p.id, name: p.name, note: loadWord(load.get(p.id)) })),
  ].filter((p) => p.id !== ME.id);
  const assign = (id: string, name: string) =>
    cmd.mutate({ kind: "assignee", ticketId: job.ticketId, body: { assigneeId: id }, name }, { onSuccess: () => toast.success(id === ME.id ? `${job.ticketKey} is yours` : `${firstName(name)} has ${job.ticketKey}`) });
  const need = needsSomeone(job);
  const quiet = !need && job.status === "blocked";
  const assignMenu = (trigger: ReactNode) => (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger as React.ReactElement} />
      <DropdownMenuContent align="end" className="min-w-80">
        {job.assigneeId !== ME.id && (
          <>
            <DropdownMenuItem className="text-base" onClick={() => assign(ME.id, ME.name)}>
              Take it
              <span className="ml-auto text-sm text-muted-foreground">{loadWord(load.get(ME.id))}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-sm text-muted-foreground">{job.team ? TEAM_LABEL[job.team] : "Team"}</DropdownMenuLabel>
          {people.length === 0 && (
            <DropdownMenuItem disabled className="text-base">
              Nobody else on the team
            </DropdownMenuItem>
          )}
          {people.map((p) => (
            <DropdownMenuItem key={p.id} className="flex items-center gap-2 text-base" onClick={() => assign(p.id, p.name)}>
              <PersonAvatar name={p.name} className="size-5" />
              <span className="min-w-0 truncate">{p.name}</span>
              <span className="ml-auto shrink-0 text-sm text-muted-foreground">{p.note}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <li className={cn("group/todo flex flex-col gap-3 rounded-2xl border p-4", need ? "border-tint-rim bg-tint/40" : "border-border bg-background", sub && "ml-6")}>
      <div className="flex items-start gap-3">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", need ? "bg-background" : "bg-muted")}>
          <DeptIcon job={job} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <button
            type="button"
            onClick={() => panel.openJob(job.ticketKey)}
            className={cn("min-w-0 cursor-pointer truncate text-left text-base font-semibold outline-none hover:underline focus-visible:underline", quiet && "font-medium text-muted-foreground")}
            title={`${job.title} · ${job.ticketKey}`}
          >
            {job.title}
          </button>
          <span className="flex min-w-0 items-center gap-2">
            <Status tone={toneOf(job)} size="compact" className="min-w-0 overflow-hidden text-ellipsis">
              {job.assignee ? (job.phase?.label ?? job.status) : "Needs someone"}
            </Status>
            {job.eta && !job.phase?.when && <span className="text-sm text-muted-foreground tabular-nums">{clock(job.eta)}</span>}
          </span>
        </div>
        <Assignee job={job} teams={teams} load={load} />
      </div>
      {!closed && (
        <div className={cn("flex-wrap items-center gap-2 pl-11", need ? "flex" : "hidden group-hover/todo:flex group-focus-within/todo:flex has-[[aria-expanded=true]]:flex")}>
          {job.assignee ? (
            assignMenu(<TextButton>{job.assigneeId === ME.id ? "Hand over" : "Change"}</TextButton>)
          ) : (
            <>
              <QuietButton size="sm" disabled={cmd.isPending} onClick={() => assign(ME.id, ME.name)}>
                Take it
              </QuietButton>
              {assignMenu(<QuietButton size="sm">Assign</QuietButton>)}
            </>
          )}
          <TextButton aria-expanded={timing} onClick={() => setTiming((x) => !x)}>
            {job.eta ? "Time" : "Set time"}
          </TextButton>
        </div>
      )}
      {timing && (
        <form
          className="flex flex-wrap items-center gap-2 pl-11"
          onSubmit={(e) => {
            e.preventDefault();
            cmd.mutate({ kind: "eta", ticketId: job.ticketId, body: { eta: new Date(when).toISOString() } }, { onSuccess: () => (setTiming(false), toast.success(`${job.ticketKey}: time set`)) });
          }}
        >
          <DayTimePicker value={when} onChange={setWhen} label={`When for ${job.ticketKey}`} className="min-w-0 flex-1" />
          <PrimaryButton size="sm" type="submit" disabled={!when || cmd.isPending}>
            Set
          </PrimaryButton>
          <TextButton type="button" onClick={() => setTiming(false)}>
            Cancel
          </TextButton>
        </form>
      )}
    </li>
  );
}

const toneOf = (j: Job): StatusTone => (needsSomeone(j) ? "attention" : j.status === "blocked" || j.phase?.tone === "hold" ? "hold" : "open");

function DeptIcon({ job }: { job: Job }) {
  const Icon = job.department === "housekeeping" ? BroomIcon : RepairIcon;
  return <Icon aria-hidden="true" className="text-muted-foreground" />;
}

/** The trailing slot every card shares, so faces and names line up in one column. */
const WHO_SLOT = "flex w-28 shrink-0 items-center gap-2 text-sm";

/** Who has the job: their face (a card with their team, load and where the job stands on hover), or an empty circle. */
function Assignee({ job, teams, load }: { job: Job; teams: Team[]; load: Map<string, number> }) {
  if (!job.assignee)
    return (
      <span className={cn(WHO_SLOT, "text-muted-foreground")}>
        <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full border border-input">
          <UserIcon className="scale-75" />
        </span>
        Nobody yet
      </span>
    );
  const team = job.assigneeId ? teams.find((t) => t.people?.some((p) => p.id === job.assigneeId)) : undefined;
  const lead = !!team && team.leadId === job.assigneeId;
  return (
    <HoverCard>
      <HoverCardTrigger render={<span tabIndex={0} aria-label={job.assignee} className={cn(WHO_SLOT, "rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50")} />}>
        <PersonAvatar name={job.assignee} className="size-6 shrink-0" />
        <span className="min-w-0 truncate text-muted-foreground">{firstName(job.assignee)}</span>
      </HoverCardTrigger>
      <HoverCardContent align="end" className="w-64">
        <div className="flex items-center gap-3">
          <PersonAvatar name={job.assignee} className="size-10" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-semibold">{job.assignee}</span>
            <span className="text-sm text-muted-foreground">{job.external ? "External partner" : team ? `${team.name}${lead ? " · lead" : ""}` : job.team ? TEAM_LABEL[job.team] : ""}</span>
          </div>
        </div>
        <dl className="m-0 mt-3 grid grid-cols-[72px_1fr] gap-x-2 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Load</dt>
          <dd className="m-0">{job.assigneeId ? loadWord(load.get(job.assigneeId)) : "—"}</dd>
          <dt className="text-muted-foreground">This job</dt>
          <dd className="m-0">{job.phase?.label ?? job.status}</dd>
        </dl>
      </HoverCardContent>
    </HoverCard>
  );
}

/** Something Fixie suggests: what it would do, why in one line, Create or Do it and Dismiss or Not now. A move of the guest opens its own card, which asks the guest first. */
function SuggestedLine({ s, d }: { s: Suggestion; d: PanelCase }) {
  const cmd = useCaseCommand();
  const [open, setOpen] = useState(false);
  const change = s.suggestion.change;
  const guest = d.card.guestName ? firstName(d.card.guestName) : "the guest";
  const plain = s.title.replace(/^Fixie suggests\s+/i, "");
  const title = change.kind === "create" ? change.title : change.kind === "relocate" ? `Move ${guest} to ${change.unitCode}` : plain.charAt(0).toUpperCase() + plain.slice(1);
  const decide = (decision: "accept" | "dismiss") =>
    cmd.mutate({ kind: "suggestion", suggestionId: s.suggestion.id, body: { decision } }, { onSuccess: () => decision === "accept" && toast.success(change.kind === "create" ? "Job created" : "Done") });
  if (open)
    return (
      <li className="p-4">
        <Callout c={s} d={d} primary={false} />
      </li>
    );
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <span className="text-base font-medium">{title}</span>
      {s.body && (
        <span className="truncate text-sm text-muted-foreground" title={s.body}>
          {s.body}
        </span>
      )}
      <span className="flex items-center gap-2">
        <QuietButton size="sm" disabled={cmd.isPending} onClick={() => (change.kind === "relocate" ? setOpen(true) : decide("accept"))}>
          {change.kind === "create" ? "Create" : "Do it"}
        </QuietButton>
        <TextButton disabled={cmd.isPending} onClick={() => decide("dismiss")}>
          {change.kind === "create" ? "Dismiss" : "Not now"}
        </TextButton>
      </span>
    </li>
  );
}
