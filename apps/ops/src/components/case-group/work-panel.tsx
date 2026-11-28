import { TeamKind, type GroupEvent, type Hold, type JobPhaseView, type Message, type PanelCase } from "@stayfix/contracts";
import { BroomIcon, ChevronLeftIcon, RepairIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { CaseActions, Callout } from "@/components/case/fix-tab";
import { FixDialogs, type FixDialog } from "@/components/case/fix-dialogs";
import { fixTop } from "@/components/case/lead-callout";
import { isClosed } from "@/components/case/closed";
import { GROUP_TITLE, QuietTextButton, ROW_OPENS, RowChevron } from "@/components/docs/ui";
import { guestSaw } from "@/components/messages/thread";
import { PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { Status, type StatusTone } from "@/components/shell/status";
import { useCaseCommand } from "@/components/ticket/commands";
import { ME } from "@/lib/api";
import { clock, firstName, quoteLine, TEAM_LABEL } from "@/lib/format";
import { usePanel } from "@/lib/panel";
import { messagesQuery } from "@/lib/queries";

type Job = NonNullable<NonNullable<PanelCase["group"]>["jobs"]>[number];

const toneOf = (p: JobPhaseView | undefined): StatusTone => (p?.tone === "attention" ? "attention" : p?.tone === "hold" ? "hold" : p?.tone === "done" ? "done" : "open");
const phaseWord = (p: JobPhaseView | undefined, status: string) => (p ? (p.tone === "done" ? p.label.replace(/^✓\s*/, "") : p.label) : status);
const RANK: Record<string, number> = { p1: 0, p2: 1, p3: 2, p4: 3 };

function PhaseMark({ job }: { job: Job }) {
  return (
    <Status tone={toneOf(job.phase)} size="compact">
      {phaseWord(job.phase, job.status)}
    </Status>
  );
}

function DeptIcon({ job, className }: { job: Pick<Job, "department">; className?: string }) {
  const Icon = job.department === "housekeeping" ? BroomIcon : RepairIcon;
  return <Icon aria-hidden="true" className={cn("shrink-0 text-muted-foreground", className)} />;
}

const External = () => <span className="rounded-md border border-input px-1.5 text-xs text-muted-foreground">External</span>;

/** The Work tab: the brief Fixie keeps, the decision waiting for the viewer, the case's jobs; or one job's detail. */
export function WorkPanel({ d, more }: { d: PanelCase; more: ReactNode }) {
  const panel = usePanel();
  const jobs = d.group?.jobs ?? [];
  const open = panel.job ? jobs.find((j) => j.ticketKey === panel.job || j.ticketId === panel.job) : undefined;
  if (open) return <JobDetail d={d} job={open} onBack={() => panel.openJob(undefined)} />;
  return <WorkList d={d} jobs={jobs} more={more} />;
}

function WorkList({ d, jobs, more }: { d: PanelCase; jobs: Job[]; more: ReactNode }) {
  const panel = usePanel();
  const [dialog, setDialog] = useState<FixDialog | null>(null);
  const [showMore, setShowMore] = useState(false);
  const closed = isClosed(d);
  const { lead } = fixTop(d, undefined);
  const decision = lead && lead.kind !== "unassigned" && lead.kind !== "nothing_needed" ? lead : undefined;
  const order = (a: Job, b: Job) => Number(a.status === "done") - Number(b.status === "done") || (RANK[a.priority ?? "p3"] ?? 2) - (RANK[b.priority ?? "p3"] ?? 2);
  const ids = new Set(jobs.map((j) => j.ticketId));
  const sorted = jobs
    .filter((j) => !j.parentId || !ids.has(j.parentId))
    .sort(order)
    .flatMap((p) => [p, ...jobs.filter((c) => c.parentId === p.ticketId).sort(order)]);
  return (
    <div className="flex flex-col gap-8 px-6 pt-4 pb-10">
      <Brief d={d} />
      {decision && (
        <section className="flex flex-col gap-3">
          <h3 className={GROUP_TITLE}>Your decision</h3>
          <Callout c={decision} d={d} primary={false} />
        </section>
      )}
      <section className="flex flex-col gap-1">
        <h3 className={GROUP_TITLE}>{jobs.length === 1 ? "Job" : "Jobs"}</h3>
        {sorted.length === 0 && <p className="text-base text-muted-foreground">No job yet.</p>}
        <ul className="m-0 flex list-none flex-col p-0">
          {sorted.map((j) => (
            <li key={j.ticketId}>
              <button type="button" onClick={() => panel.openJob(j.ticketKey)} className={cn(ROW_OPENS, "flex items-start gap-3 py-3 text-left", j.parentId && ids.has(j.parentId) && "pl-12")}>
                <DeptIcon job={j} className="mt-0.5" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-medium">{j.title}</span>
                  <span className="flex items-center gap-2 text-sm text-muted-foreground">
                    <span className="min-w-0">{`${j.ticketKey} · ${j.assignee ?? "Nobody yet"}`}</span>
                    {j.external && <External />}
                  </span>
                  {j.status === "blocked" && j.blockReason && <span className="text-sm text-muted-foreground">{j.blockReason}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2 self-center">
                  <PhaseMark job={j} />
                  <RowChevron />
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!closed && (
          <div className="mt-2">
            <CaseActions d={d} onDialog={setDialog} withoutClose={decision?.kind === "guest_answered"} />
          </div>
        )}
      </section>
      <section className="flex flex-col">
        <button type="button" aria-expanded={showMore} onClick={() => setShowMore((x) => !x)} className={cn(ROW_OPENS, "flex min-h-12 items-center gap-4 text-left text-base font-medium")}>
          <span className="min-w-0 flex-1">More: team notes, playbook, history</span>
          <RowChevron down={!showMore} up={showMore} />
        </button>
        {showMore && <div className="-mx-6">{more}</div>}
      </section>
      <FixDialogs open={dialog} d={d} onClose={() => setDialog(null)} />
    </div>
  );
}

/** What the guest last read from us: the newest message to everyone by Fixie or a colleague. */
function lastToGuest(messages: readonly Message[] | undefined): Message | undefined {
  return [...(messages ?? [])].reverse().find((m) => !m.internal && !m.privateTo && (m.role === "agent" || m.role === "staff") && m.text.trim());
}

function Brief({ d }: { d: PanelCase }) {
  const { data: messages } = useQuery(messagesQuery(d.conversationId));
  const guest = d.card.origin === "guest" && d.card.guestName ? firstName(d.card.guestName) : null;
  const told = guest ? lastToGuest(messages) : undefined;
  const waits = d.waitingFor ?? [];
  return (
    <section className="flex flex-col gap-3" aria-label="Brief">
      <h3 className="text-lg font-semibold">{d.card.title}</h3>
      <dl className="m-0 grid grid-cols-[104px_1fr] gap-x-3 gap-y-2 text-base">
        <dt className="text-muted-foreground">Now</dt>
        <dd className="m-0">{d.now ?? d.card.line}</dd>
        {waits.length > 0 && (
          <>
            <dt className="text-muted-foreground">Waiting for</dt>
            <dd className="m-0 flex flex-wrap gap-2">
              {waits.map((w) => (
                <Status key={w.label} tone={w.you ? "attention" : "open"} size="compact">
                  {w.label}
                </Status>
              ))}
            </dd>
          </>
        )}
        {guest && (
          <>
            <dt className="text-muted-foreground">{guest} knows</dt>
            <dd className="m-0">{told ? <>“{quoteLine(told.guestText ?? told.text)}” <span className="text-muted-foreground">· {clock(told.createdAt)}</span></> : <span className="text-muted-foreground">Nothing from us yet.</span>}</dd>
          </>
        )}
        {d.subtitle && (
          <>
            <dt className="text-muted-foreground">Stay</dt>
            <dd className="m-0 text-muted-foreground">{d.subtitle}</dd>
          </>
        )}
      </dl>
    </section>
  );
}

const PRIORITY_WORD: Record<string, string> = { p1: "Urgent", p2: "High", p3: "Normal", p4: "Low" };

/** One job: who, what happened (its own updates with what the guest saw), the next step, and what can be done now. */
function JobDetail({ d, job, onBack }: { d: PanelCase; job: Job; onBack: () => void }) {
  const { data: messages } = useQuery(messagesQuery(d.conversationId));
  const guest = d.card.origin === "guest" && d.card.guestName ? firstName(d.card.guestName) : null;
  const updates = (d.group?.events ?? []).filter((e) => e.job?.ticketId === job.ticketId);
  const assign = d.fix.callouts.find((c) => c.kind === "unassigned" && c.ticketId === job.ticketId);
  const waits = d.waitingFor?.find((w) => w.ticketKey === job.ticketKey);
  const next = job.phase?.when && job.status !== "done" ? (waits?.label ?? job.phase.label) : null;
  return (
    <div className="flex flex-col gap-6 px-6 pt-4 pb-10">
      <button type="button" onClick={onBack} className="-ml-1 flex cursor-pointer items-center gap-1 self-start rounded-lg text-base text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        <ChevronLeftIcon aria-hidden="true" />
        Jobs
      </button>
      <header className="flex flex-col gap-2">
        <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <DeptIcon job={job} />
          <span className="tabular-nums">{job.ticketKey}</span>· {job.department === "housekeeping" ? "Cleaning" : "Repair"} · {PRIORITY_WORD[job.priority ?? "p3"]}
        </span>
        <h3 className="text-lg font-semibold">{job.title}</h3>
        {job.description && job.description !== job.title && <p className="text-base whitespace-pre-wrap text-muted-foreground">{job.description}</p>}
        <span className="flex items-center gap-2">
          <PhaseMark job={job} />
        </span>
      </header>
      <section className="flex flex-col gap-2">
        <h4 className={GROUP_TITLE}>Who</h4>
        <p className="flex items-center gap-2 text-base">
          {job.assignee ?? "Nobody yet"}
          {job.external && <External />}
          {job.team && <span className="text-muted-foreground">· {TEAM_LABEL[job.team]}</span>}
        </p>
      </section>
      {assign && !isClosed(d) && <Callout c={assign} d={d} primary={false} />}
      <section className="flex flex-col gap-3">
        <h4 className={GROUP_TITLE}>What happened</h4>
        <Timeline updates={updates} messages={messages} guest={guest} next={next} />
      </section>
      {!isClosed(d) && <JobActions job={job} openChildren={(d.group?.jobs ?? []).filter((c) => c.parentId === job.ticketId && c.status !== "done" && c.status !== "cancelled")} />}
      <SubJobs d={d} job={job} />
    </div>
  );
}

/** The job's sub-jobs (each its own job, in the same case) and "Add a sub-job". */
function SubJobs({ d, job }: { d: PanelCase; job: Job }) {
  const panel = usePanel();
  const cmd = useCaseCommand();
  const children = (d.group?.jobs ?? []).filter((c) => c.parentId === job.ticketId);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [team, setTeam] = useState<TeamKind>(job.team ?? "property_management");
  const [blocks, setBlocks] = useState(true);
  const done = children.filter((c) => c.status === "done").length;
  const save = () =>
    cmd.mutate(
      { kind: "create", body: { caseId: d.card.caseId, title: title.trim(), team, scope: { kind: "unit", unitId: d.unitId }, parentId: job.ticketId, blocksParent: blocks } },
      { onSuccess: () => (setAdding(false), setTitle(""), toast.success(blocks ? `Sub-job added: ${job.ticketKey} waits for it` : "Sub-job added")) },
    );
  return (
    <section className="flex flex-col gap-2">
      <h4 className={GROUP_TITLE}>{children.length ? `Sub-jobs ${done}/${children.length}` : "Sub-jobs"}</h4>
      <ul className="m-0 flex list-none flex-col p-0">
        {children.map((c) => (
          <li key={c.ticketId}>
            <button type="button" onClick={() => panel.openJob(c.ticketKey)} className={cn(ROW_OPENS, "flex items-center gap-3 py-2 text-left")}>
              <DeptIcon job={c} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{c.title}</span>
                <span className="text-sm text-muted-foreground">{`${c.ticketKey} · ${c.assignee ?? "Nobody yet"}${c.blocksParent && c.status !== "done" && c.status !== "cancelled" ? ` · Blocks ${job.ticketKey}` : ""}`}</span>
              </span>
              <PhaseMark job={c} />
              <RowChevron />
            </button>
          </li>
        ))}
      </ul>
      {!isClosed(d) && !job.parentId && job.status !== "done" && job.status !== "cancelled" &&
        (adding ? (
          <div className="flex flex-col gap-2 rounded-2xl border border-border p-4">
            <input autoFocus className={FIELD} placeholder="What needs doing" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="What needs doing" />
            <select className={FIELD} value={team} onChange={(e) => setTeam(TeamKind.parse(e.target.value))} aria-label="Team">
              {TeamKind.options.map((t) => (
                <option key={t} value={t}>
                  {TEAM_LABEL[t]}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-base">
              <input type="checkbox" checked={blocks} onChange={(e) => setBlocks(e.target.checked)} />
              Blocks {job.ticketKey} until it is done
            </label>
            <div className="flex gap-2">
              <PrimaryButton size="sm" disabled={!title.trim() || cmd.isPending} onClick={save}>
                Add the sub-job
              </PrimaryButton>
              <QuietButton size="sm" onClick={() => setAdding(false)}>
                Cancel
              </QuietButton>
            </div>
          </div>
        ) : (
          <QuietTextButton onClick={() => setAdding(true)}>Add a sub-job</QuietTextButton>
        ))}
    </section>
  );
}

function Timeline({ updates, messages, guest, next }: { updates: GroupEvent[]; messages: readonly Message[] | undefined; guest: string | null; next: string | null }) {
  if (updates.length === 0 && !next) return <p className="text-base text-muted-foreground">Nothing yet.</p>;
  return (
    <ol className="m-0 flex list-none flex-col p-0">
      {updates.map((e, i) => {
        const saw = guest ? guestSaw(messages ?? [], e, updates[i + 1]?.at) : undefined;
        const last = i === updates.length - 1 && !next;
        return (
          <li key={`${e.at}:${i}`} className="relative pb-4 pl-6">
            <span aria-hidden="true" className={cn("absolute top-2 left-1 size-2 rounded-full", i === updates.length - 1 ? "bg-primary" : "bg-muted-foreground")} />
            {!last && <span aria-hidden="true" className="absolute top-5 bottom-0 left-[7.5px] w-px bg-border" />}
            <span className="flex items-baseline gap-2">
              <span className="font-medium">{phaseWord(e.job?.phase, "")}</span>
              <span className="ml-auto text-sm text-muted-foreground tabular-nums">{clock(e.at)}</span>
            </span>
            {e.text !== e.job?.phase.label && <span className="block text-sm text-muted-foreground">{e.text}</span>}
            {saw && (
              <span className="block text-sm text-muted-foreground">
                {guest} saw: “{quoteLine(saw.guestText ?? saw.text)}”
              </span>
            )}
          </li>
        );
      })}
      {next && (
        <li className="relative pl-6 text-muted-foreground">
          <span aria-hidden="true" className="absolute top-2 left-1 size-2 rounded-full border border-muted-foreground" />
          Next: {next}
        </li>
      )}
    </ol>
  );
}

/** Today in the apartment's day, as the `datetime-local` input wants it. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function JobActions({ job, openChildren }: { job: Job; openChildren: Job[] }) {
  const cmd = useCaseCommand();
  const [form, setForm] = useState<"time" | "hold" | "close" | null>(null);
  const [time, setTime] = useState(() => localInput(new Date(Date.now() + 2 * 3600_000)));
  const run = (c: Parameters<typeof cmd.mutate>[0], done: string) => cmd.mutate(c, { onSuccess: () => (setForm(null), toast.success(done)) });
  const id = job.ticketId;
  const phase = job.phase?.phase;
  const owner = phase === "on_hold" && (job.hold?.kind === "owner" || job.phase?.label === "Waiting for the owner's OK");
  const B = ({ children, onClick, primary }: { children: ReactNode; onClick: () => void; primary?: boolean }) => {
    const C = primary ? PrimaryButton : QuietButton;
    return (
      <C size="sm" disabled={cmd.isPending} onClick={onClick}>
        {children}
      </C>
    );
  };
  if (job.status === "done" || job.status === "cancelled") {
    return (
      <div className="flex flex-wrap gap-2">
        <B onClick={() => run({ kind: "reopen", ticketId: id, body: {} }, "Brought back")}>Bring back</B>
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {phase === "unassigned" && <B primary onClick={() => run({ kind: "assignee", ticketId: id, body: { assigneeId: ME.id }, name: ME.name }, "It is yours")}>Take it</B>}
        {phase === "booked" && <B primary onClick={() => run({ kind: "status", ticketId: id, body: { to: "acknowledged" } }, "Accepted")}>Accepted</B>}
        {(phase === "booked" || phase === "accepted" || phase === "visit_ended" || phase === "on_the_way") && <B onClick={() => setForm(form === "time" ? null : "time")}>{job.eta ? "Change the time" : "Set a time"}</B>}
        {(phase === "accepted" || phase === "on_the_way" || phase === "visit_ended") && <B onClick={() => run({ kind: "status", ticketId: id, body: { to: "in_progress" } }, "On site")}>On site</B>}
        {phase === "on_site" && <B onClick={() => run({ kind: "visit_ended", ticketId: id, body: {} }, "The visit ended")}>Visit ended</B>}
        {owner && <span className="self-center text-base text-muted-foreground">Waits for the owner's OK: it goes on when they answer.</span>}
        {phase === "on_hold" && !owner && <B onClick={() => run({ kind: "status", ticketId: id, body: { to: job.heldFrom && job.heldFrom !== "blocked" ? job.heldFrom : job.assignee ? "acknowledged" : "todo" } }, "Back on")}>Back on</B>}
        {phase !== "on_hold" && <B onClick={() => setForm(form === "hold" ? null : "hold")}>On hold…</B>}
        {phase !== "unassigned" && !owner && <B primary={phase === "on_site"} onClick={() => (openChildren.length ? setForm("close") : run({ kind: "status", ticketId: id, body: { to: "done" } }, job.department === "housekeeping" ? "Done" : "Fixed"))}>{job.department === "housekeeping" ? "Mark as done" : "Mark as fixed"}</B>}
        <B onClick={() => run({ kind: "status", ticketId: id, body: { to: "cancelled" } }, "Cancelled")}>Cancel the job</B>
      </div>
      {form === "time" && (
        <div className="flex flex-wrap items-center gap-2">
          <input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} className="h-9 rounded-xl border border-input bg-background px-3 text-base" aria-label="Time" />
          <B primary onClick={() => !Number.isNaN(Date.parse(time)) && run({ kind: "eta", ticketId: id, body: { eta: new Date(time).toISOString() } }, "Time saved")}>Save the time</B>
        </div>
      )}
      {form === "close" && (
        <div className="flex flex-col gap-2 rounded-2xl border border-border p-4">
          <p className="text-base">Close {openChildren.map((c) => c.ticketKey).join(", ")} too?</p>
          <div className="flex gap-2">
            <B primary onClick={() => (openChildren.forEach((c) => cmd.mutate({ kind: "status", ticketId: c.ticketId, body: { to: "done" } })), run({ kind: "status", ticketId: id, body: { to: "done" } }, "Closed with its sub-jobs"))}>Close them too</B>
            <B onClick={() => run({ kind: "status", ticketId: id, body: { to: "done" } }, "Closed")}>Only {job.ticketKey}</B>
          </div>
        </div>
      )}
      {form === "hold" && <HoldForm busy={cmd.isPending} onHold={(hold) => run({ kind: "status", ticketId: id, body: { to: "blocked", hold } }, "On hold")} />}
    </section>
  );
}

const FIELD = "h-9 rounded-xl border border-input bg-background px-3 text-base";

function HoldForm({ busy, onHold }: { busy: boolean; onHold: (h: Hold) => void }) {
  const [kind, setKind] = useState<Hold["kind"]>("part");
  const [part, setPart] = useState("");
  const [by, setBy] = useState("");
  const [arrives, setArrives] = useState("");
  const [key, setKey] = useState("");
  const [text, setText] = useState("");
  const hold: Hold | null =
    kind === "part" ? (part.trim() ? { kind, part: part.trim(), orderedBy: by.trim() || null, arrives: arrives || null } : null)
    : kind === "job" ? (key.trim() ? { kind, ticketKey: key.trim() } : null)
    : text.trim() ? { kind, text: text.trim() } : null;
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border p-4">
      <div role="radiogroup" aria-label="What it waits for" className="flex flex-wrap gap-2">
        {(["part", "job", "other"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={cn("h-8 cursor-pointer rounded-xl border border-input px-3 text-sm", kind === k ? "bg-muted font-medium" : "text-muted-foreground")}>
            {k === "part" ? "A part" : k === "job" ? "Another job" : "Something else"}
          </button>
        ))}
      </div>
      {kind === "part" && (
        <>
          <input className={FIELD} placeholder="Which part" value={part} onChange={(e) => setPart(e.target.value)} />
          <input className={FIELD} placeholder="Ordered by" value={by} onChange={(e) => setBy(e.target.value)} />
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            Arrives
            <input type="date" className={FIELD} value={arrives} onChange={(e) => setArrives(e.target.value)} />
          </label>
        </>
      )}
      {kind === "job" && <input className={FIELD} placeholder="The job's key, e.g. SF-207" value={key} onChange={(e) => setKey(e.target.value)} />}
      {kind === "other" && <input className={FIELD} placeholder="What it waits for" value={text} onChange={(e) => setText(e.target.value)} />}
      <PrimaryButton size="sm" className="self-start" disabled={busy || !hold} onClick={() => hold && onHold(hold)}>
        Put on hold
      </PrimaryButton>
    </div>
  );
}
