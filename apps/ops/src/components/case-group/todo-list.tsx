import type { FixCallout, PanelCase, Team } from "@stayfix/contracts";
import { IdeaIcon } from "@stayfix/ui/compound/icon";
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
import { Status } from "@/components/shell/status";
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
 * The case's to-do at the top of Work: one line per open job (its phase as a dot, the title, who has
 * it as a face or an empty circle), then what Fixie suggests, on a grey ground. A line's actions show on
 * hover or focus: assign (with each person's load, "Take it" for the viewer), set a time, open it.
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
  // Every open refund is decided here, whoever proposed it (the guest's ask, a colleague, Fixie).
  const refunds = closed ? [] : d.refunds.filter((r) => r.status === "open");
  const guest = d.card.guestName ? firstName(d.card.guestName) : "the guest";
  return (
    // The Work tab's anchor: its own surface, the jobs in the primary weight, suggestions after them.
    <section aria-label="To do" className="flex flex-col gap-3 rounded-2xl border border-border bg-background p-4 shadow-sm">
      <h3 className="flex items-baseline gap-2 text-lg font-semibold">
        To do
        <span className="text-sm font-normal text-muted-foreground">{[ordered.length ? `${ordered.length} open` : null, done ? `${done} done` : null].filter(Boolean).join(" · ")}</span>
      </h3>
      {ordered.length === 0 && suggested.length === 0 && refunds.length === 0 && <p className="text-base text-muted-foreground">Nothing open.</p>}
      {refunds.map((r) => (
        <div key={r.id} className="rounded-xl border-l-4 border-primary bg-tint/40 px-4 py-3">
          <RefundDecision refund={r} guest={guest} primary={false} />
        </div>
      ))}
      {ordered.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {ordered.map((j) => (
            <TodoLine key={j.ticketId} d={d} job={j} sub={!!j.parentId && ids.has(j.parentId)} teams={teams ?? []} load={load} closed={closed} />
          ))}
        </ul>
      )}
      {suggested.length > 0 && (
        <ul className="m-0 mt-1 flex list-none flex-col gap-1.5 p-0" aria-label="Fixie suggests">
          {suggested.map((s) => (
            <SuggestedLine key={s.suggestion.id} s={s} d={d} />
          ))}
        </ul>
      )}
    </section>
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
      <DropdownMenuContent align="end" className="w-[26rem] max-w-[calc(100vw-2rem)]">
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
              <span className="shrink-0 whitespace-nowrap">{p.name}</span>
              <span className="ml-auto min-w-0 truncate pl-2 text-right text-sm text-muted-foreground" title={p.note}>
                {p.note}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <li className={cn("group/todo flex flex-col rounded-xl border border-border", quiet && "bg-muted/40", sub && "ml-6")}>
      <div className="flex flex-col gap-1 px-3 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => panel.openJob(job.ticketKey)}
            className={cn("min-w-0 flex-1 cursor-pointer truncate text-left text-base font-semibold outline-none hover:underline focus-visible:underline", quiet && "font-medium text-muted-foreground")}
            title={`${job.title} · ${job.ticketKey}`}
          >
            {job.title}
          </button>
          {job.assignee ? (
            <Assignee job={job} teams={teams} load={load} />
          ) : (
            <Status tone="attention" size="compact">
              Needs someone
            </Status>
          )}
        </div>
        {(job.assignee || job.eta || !closed) && (
          <div className="flex min-h-8 flex-wrap items-center gap-2 text-sm">
            {job.assignee && (need ? <Status tone="attention" size="compact">{job.phase?.label ?? job.status}</Status> : <span className="text-muted-foreground">{job.phase?.label ?? job.status}</span>)}
            {!job.assignee && <span className="text-muted-foreground">Nobody has it yet</span>}
            {job.eta && !job.phase?.when && <span className="text-muted-foreground tabular-nums">· {clock(job.eta)}</span>}
            {!closed && !need && (
              <span className="ml-auto flex items-center gap-2">
                <span className="invisible flex items-center group-hover/todo:visible group-focus-within/todo:visible has-[[aria-expanded=true]]:visible">
                  {assignMenu(<TextButton className="text-sm">{job.assigneeId === ME.id ? "Hand over" : "Change"}</TextButton>)}
                </span>
                <TextButton className="text-sm" aria-expanded={timing} onClick={() => setTiming((x) => !x)}>
                  {job.eta ? "Time" : "Set time"}
                </TextButton>
              </span>
            )}
          </div>
        )}
      </div>
      {!closed && need && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-3">
          {job.assignee ? (
            assignMenu(<QuietButton size="sm">{job.assigneeId === ME.id ? "Hand over" : "Change"}</QuietButton>)
          ) : (
            <>
              <QuietButton size="sm" disabled={cmd.isPending} onClick={() => assign(ME.id, ME.name)}>
                Take it
              </QuietButton>
              {assignMenu(<QuietButton size="sm">Assign</QuietButton>)}
            </>
          )}
          <TextButton className="ml-auto text-sm" aria-expanded={timing} onClick={() => setTiming((x) => !x)}>
            {job.eta ? "Time" : "Set time"}
          </TextButton>
        </div>
      )}
      {timing && (
        <form
          className="flex flex-wrap items-center gap-2 border-t border-border px-3 pt-2 pb-3"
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

/** Who has the job: their face (a card with their team, load and where the job stands on hover), or an empty circle. */
function Assignee({ job, teams, load }: { job: Job; teams: Team[]; load: Map<string, number> }) {
  if (!job.assignee) return <span role="img" aria-label="Nobody yet" title="Nobody yet" className="size-6 shrink-0 rounded-full border border-input" />;
  const team = job.assigneeId ? teams.find((t) => t.people?.some((p) => p.id === job.assigneeId)) : undefined;
  const lead = !!team && team.leadId === job.assigneeId;
  return (
    <HoverCard>
      <HoverCardTrigger render={<span tabIndex={0} aria-label={job.assignee} className="shrink-0 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />}>
        <PersonAvatar name={job.assignee} className="size-6" />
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

/**
 * Something Fixie suggests: one grey line with the mark and a title (a job's, or what it would do), why in the hover;
 * Create or Do it and Not now on hover. A move of the guest opens its own card, which asks the guest first.
 */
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
      <li className="rounded-xl bg-muted px-4 py-3">
        <Callout c={s} d={d} primary={false} />
      </li>
    );
  return (
    <li className="group/todo relative flex min-h-10 items-center gap-2 rounded-lg bg-muted px-3 text-sm text-muted-foreground">
      <IdeaIcon aria-hidden="true" className="shrink-0" />
      <span className="shrink-0">Fixie suggests</span>
      <span className="min-w-0 flex-1 truncate text-foreground/80" title={s.body}>
        {title}
      </span>
      <span className="invisible absolute inset-y-0 right-2 flex items-center gap-1 bg-muted pl-2 group-hover/todo:visible group-focus-within/todo:visible">
        <QuietButton size="sm" disabled={cmd.isPending} onClick={() => (change.kind === "relocate" ? setOpen(true) : decide("accept"))}>
          {change.kind === "create" ? "Create" : "Do it"}
        </QuietButton>
        <TextButton className="text-sm" disabled={cmd.isPending} onClick={() => decide("dismiss")}>
          {change.kind === "create" ? "Dismiss" : "Not now"}
        </TextButton>
      </span>
    </li>
  );
}
