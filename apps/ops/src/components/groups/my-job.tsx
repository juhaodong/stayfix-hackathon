import type { PanelCase } from "@stayfix/contracts";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@stayfix/ui/core/components/ui/dialog";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { FixDialogs, type FixDialog } from "@/components/case/fix-dialogs";
import { PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";
import { markFixed, useCaseCommand } from "@/components/ticket/commands";
import { ME } from "@/lib/api";
import { clock, firstName } from "@/lib/format";

type Job = NonNullable<NonNullable<PanelCase["group"]>["jobs"]>[number];

/**
 * The viewer's jobs in the case that are the work itself: not guest communication's (that is
 * answering the guest), not the hand-over, not cancelled — the same rule as the api's `worksOnCase`.
 */
const minePlain = (d: PanelCase) => (d.group?.jobs ?? []).filter((j) => j.assignee === ME.name && j.team !== "guest_communication" && j.status !== "cancelled");

/** The viewer works on this case (also once their job is done): they speak to everyone by default, as the api lets them. */
export const worksOnCase = (d: PanelCase) => minePlain(d).length > 0;

/** The viewer's own open job in this case: the one a technician acts on, pinned in the group. */
export function myJobOf(d: PanelCase): Job | undefined {
  return minePlain(d).find((j) => j.status !== "done");
}

/**
 * What a technician does in the group, pinned under the header when the job is theirs:
 * accept it, give a time, put it on hold with a reason, mark it as done. One filled button: the
 * next step; the others quiet. Everyone in the group sees what they do, as the work's events.
 */
export function MyJob({ d, job }: { d: PanelCase; job: Job }) {
  const cmd = useCaseCommand();
  const [dialog, setDialog] = useState<FixDialog | null>(null);
  // A job with a visit booked: its own card, the visit's facts and its three actions.
  if (job.visit && job.status !== "in_progress" && job.status !== "blocked")
    return (
      <>
        <VisitJobCard
          title={job.title}
          visit={job.visit}
          busy={cmd.isPending}
          onStart={() => cmd.mutate({ kind: "status", ticketId: job.ticketId, body: { to: "in_progress" } }, { onSuccess: () => toast.success("The visit has started") })}
          onNobodyIn={() => cmd.mutate({ kind: "visit_missed", ticketId: job.ticketId }, { onSuccess: () => toast.success("Saved. If the guest allowed the key, go in; else a colleague finds a new time.") })}
          onChange={() => setDialog({ kind: "visit", ticketId: job.ticketId })}
        />
        <FixDialogs open={dialog} d={d} onClose={() => setDialog(null)} />
      </>
    );
  return <PlainJob d={d} job={job} cmd={cmd} />;
}

/**
 * The job's card when a visit is booked: when, how the person gets in, where the key is; "Start the
 * visit" is the one filled button, "Nobody in" and "Change the time" outlined.
 */
export function VisitJobCard({ title, visit, busy, onStart, onNobodyIn, onChange }: { title: string; visit: NonNullable<Job["visit"]>; busy?: boolean; onStart: () => void; onNobodyIn?: () => void; onChange?: () => void }) {
  return (
    <section aria-label="Your job" className="flex flex-col gap-[10px] rounded-[20px] border border-border px-5 py-4 [&_.text-base]:leading-[1.45] [&_.text-sm]:leading-[1.45]">
      {/* No fill of its own: it stands on the group's white, as the design draws it. */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-base font-semibold">Your job · {title}</span>
        <Status tone="open" size="sm">
          {visit.status === "missed" ? "Nobody in" : "Booked"}
        </Status>
      </div>
      <dl className="m-0 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Visit</dt>
        <dd className="m-0">{visit.when}</dd>
        <dt className="text-muted-foreground">Entry</dt>
        <dd className="m-0">{visit.entry}</dd>
        {visit.note && (
          <>
            <dt className="text-muted-foreground">Note</dt>
            <dd className="m-0">{visit.note}</dd>
          </>
        )}
        {visit.key && (
          <>
            <dt className="text-muted-foreground">Key</dt>
            <dd className="m-0">{visit.key}</dd>
          </>
        )}
      </dl>
      <div className="flex flex-wrap gap-2">
        {/* The design's buttons on this card: 14px in, the outlined ones at regular weight on the light border. */}
        {visit.status === "booked" && (
          <PrimaryButton size="sm" className="px-[14px]" disabled={busy} onClick={onStart}>
            Start the visit
          </PrimaryButton>
        )}
        <QuietButton size="sm" className="border-border px-[14px] font-normal" disabled={busy || !onNobodyIn || visit.status !== "booked"} onClick={onNobodyIn}>
          Nobody in
        </QuietButton>
        <QuietButton size="sm" className="border-border px-[14px] font-normal" disabled={!onChange} onClick={onChange}>
          Change the time
        </QuietButton>
      </div>
    </section>
  );
}

function PlainJob({ d, job, cmd }: { d: PanelCase; job: Job; cmd: ReturnType<typeof useCaseCommand> }) {
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<FixDialog | null>(null);
  const [hold, setHold] = useState(false);
  const [busy, setBusy] = useState(false);
  const guest = d.card.guestName ? firstName(d.card.guestName) : null;
  const accept = () => cmd.mutate({ kind: "status", ticketId: job.ticketId, body: { to: "acknowledged" } }, { onSuccess: () => toast.success("You accepted it") });
  const time = () => setDialog({ kind: "eta", ticketId: job.ticketId });
  const done = async () => {
    setBusy(true);
    try {
      await markFixed(qc, job.ticketId);
      toast.success(guest ? `Marked as done. Fixie asks ${guest} to confirm.` : "Marked as done.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const back = () => cmd.mutate({ kind: "status", ticketId: job.ticketId, body: { to: "in_progress" } }, { onSuccess: () => toast.success("Back on it") });

  const [title, body, main, quiet] =
    job.status === "todo"
      ? ["The job is yours", `${job.title}. Accept it when you can do it.`, { label: "Accept", run: accept }, [{ label: "Put on hold", run: () => setHold(true) }]]
      : job.status === "blocked"
        ? ["On hold", job.blockReason ? `${job.title}. ${job.blockReason}` : job.title, { label: "Back on it", run: back }, [{ label: "Mark as done", run: () => void done() }]]
        : job.eta || job.status === "in_progress"
          ? [job.eta ? `You arrive ${clock(job.eta)}` : "In progress", job.title, { label: "Mark as done", run: () => void done() }, [{ label: "Change the time", run: time }, { label: "Put on hold", run: () => setHold(true) }]]
          : ["You accepted it", `${job.title}. Say when you arrive.`, { label: "Give a time", run: time }, [{ label: "Put on hold", run: () => setHold(true) }, { label: "Mark as done", run: () => void done() }]];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <span className="text-lg leading-snug font-bold tracking-[-0.01em]">{title}</span>
        <span>
          {body} <span className="text-muted-foreground">Ticket {job.ticketKey}.</span>
        </span>
      </div>
      <div className="flex flex-wrap gap-3">
        <PrimaryButton disabled={cmd.isPending || busy} onClick={main.run}>
          {main.label}
        </PrimaryButton>
        {quiet.map((q) => (
          <QuietButton key={q.label} disabled={cmd.isPending || busy} onClick={q.run}>
            {q.label}
          </QuietButton>
        ))}
      </div>
      <FixDialogs open={dialog} d={d} onClose={() => setDialog(null)} />
      <HoldDialog
        open={hold}
        onClose={() => setHold(false)}
        onHold={(reason) =>
          cmd.mutate(
            { kind: "status", ticketId: job.ticketId, body: { to: "blocked", reason } },
            {
              onSuccess: () => {
                setHold(false);
                toast.success("The job is on hold");
              },
            },
          )
        }
        busy={cmd.isPending}
      />
    </div>
  );
}

/** Putting a job on hold says why, in a sentence everyone in the group reads (the guest reads only that it is on hold). */
export function HoldDialog({ open, onClose, onHold, busy }: { open: boolean; onClose: () => void; onHold: (reason: string) => void; busy: boolean }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-3xl text-base">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">Put the job on hold</DialogTitle>
        </DialogHeader>
        <label className="flex flex-col gap-2">
          <span className="text-muted-foreground">Why it cannot go on</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="The part has to be ordered."
            className="rounded-xl border border-foreground/20 px-4 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
        <DialogFooter>
          <QuietButton onClick={onClose}>Cancel</QuietButton>
          <PrimaryButton disabled={busy || !reason.trim()} onClick={() => onHold(reason.trim())}>
            Put on hold
          </PrimaryButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
