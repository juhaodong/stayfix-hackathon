import { TeamKind, type PanelCase } from "@stayfix/contracts";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@stayfix/ui/core/components/ui/dialog";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { PrimaryButton } from "@/components/shell/buttons";
import { useCaseCommand } from "@/components/ticket/commands";
import { firstName, formatEuros, TEAM_LABEL } from "@/lib/format";
import { apartmentViewQuery } from "@/components/apartments/queries";
import { teamsQuery } from "@/lib/queries-docs";
import { MoveForm } from "./move-form";

/** The small forms behind the Fix tab's buttons. Each has one filled button: the thing it does. */
export type FixDialog =
  | { kind: "eta"; ticketId: string }
  /** The time(s) the technician offered by phone. */
  | { kind: "visit"; ticketId: string; personId?: string | null }
  /**
   * `current`: the estimate there is now (changing it starts from it); `owner`: who was asked, when
   * the ticket already has an approval (else the apartment's owner, from `unitCode`).
   */
  /**
   * `action`: the button that opened it, which the title and the filled button say back:
   * "Estimate a cost" (no estimate yet), "Change the estimate" (the owner is asked), "Send a new
   * estimate" (the owner declined).
   */
  | { kind: "estimate"; action: EstimateAction; ticketId: string; unitCode: string | null; current?: { amountEur: number; note: string | null }; owner?: { name: string; limitEur: number } }
  | { kind: "job"; caseId: string; unitId: string; unitCode: string | null }
  | { kind: "move"; caseId: string; guestName: string; conversationId?: string };

export type EstimateAction = "first" | "change" | "resend";
const ESTIMATE_WORDS: Record<EstimateAction, { title: string; submit: string }> = {
  first: { title: "Estimate a cost", submit: "Save the new estimate" },
  change: { title: "Change the estimate", submit: "Save the new estimate" },
  // Under the owner's limit nothing goes to the owner: the button says what always happens.
  resend: { title: "Send a new estimate", submit: "Save the new estimate" },
};

/**
 * The job a dialog acts on, as the case names it: its title, said in the dialog's title
 * whenever the case has more than one open job, and whether the guest waits for it (only then is
 * the guest told about a time or "done").
 */
export function jobNameOf(d: PanelCase | undefined, ticketId: string): { title: string; guestFacing: boolean; named: boolean } | null {
  if (!d) return null;
  const jobs = [...(d.fix.main ? [d.fix.main] : []), ...d.fix.next];
  const job = jobs.find((j) => j.ticketId === ticketId);
  return job ? { title: job.title, guestFacing: !!job.guestFacing, named: jobs.length > 1 } : null;
}

/** What the choice "<Guest> waits for this" means, said the same in the dialog and when it is changed later. */
export const waitsLine = (guest: string) => `Fixie tells ${guest} when someone takes it, the time, and when it is done.`;
export const notToldLine = (guest: string) => `Nothing about this job reaches ${guest}.`;

/** "Change the time" → "Change the time for “Oven not heating”" when the case has more than one job. */
const forJob = (title: string, job: { title: string; named: boolean } | null) => (job?.named ? `${title} for “${job.title}”` : title);

export function FixDialogs({ open, d, onClose }: { open: FixDialog | null; d?: PanelCase; onClose: () => void }) {
  return (
    <Dialog open={!!open} onOpenChange={(o) => !o && onClose()}>
      {/* The dialog's own close button is an outlined button like every other small action (DESIGN.md §3.6). */}
      <DialogContent className="gap-6 p-10 text-base sm:max-w-[480px] [&>[data-slot=dialog-close]]:border [&>[data-slot=dialog-close]]:border-foreground/20">
        {open?.kind === "eta" && <EtaForm ticketId={open.ticketId} job={jobNameOf(d, open.ticketId)} onDone={onClose} />}
        {open?.kind === "visit" && <VisitForm ticketId={open.ticketId} personId={open.personId ?? null} job={jobNameOf(d, open.ticketId)} onDone={onClose} />}
        {open?.kind === "estimate" && (
          <EstimateForm action={open.action} ticketId={open.ticketId} job={jobNameOf(d, open.ticketId)} unitCode={open.unitCode} current={open.current} askedOwner={open.owner} onDone={onClose} />
        )}
        {open?.kind === "job" && <JobForm caseId={open.caseId} unitId={open.unitId} unitCode={open.unitCode} d={d} onDone={onClose} />}
        {open?.kind === "move" && <MoveForm caseId={open.caseId} guestName={open.guestName} conversationId={open.conversationId} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

const field = "h-11 w-full rounded-xl border border-foreground/20 bg-background px-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function Form({
  title,
  line,
  children,
  submit,
  busy,
  unchanged = false,
  onSubmit,
}: {
  title: string;
  /** A fact about what happens (who is asked, who is told); never a sentence about the form. */
  line?: string;
  children?: ReactNode;
  submit: string;
  busy: boolean;
  /** Nothing changed yet: saving would only repeat what is there. */
  unchanged?: boolean;
  onSubmit: () => void;
}) {
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <DialogHeader className="gap-2">
        <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
        {line && <DialogDescription className="text-base text-muted-foreground">{line}</DialogDescription>}
      </DialogHeader>
      {children}
      <DialogFooter>
        <PrimaryButton type="submit" disabled={busy || unchanged}>
          {submit}
        </PrimaryButton>
      </DialogFooter>
    </form>
  );
}

function EtaForm({ ticketId, job, onDone }: { ticketId: string; job: ReturnType<typeof jobNameOf>; onDone: () => void }) {
  const [time, setTime] = useState("");
  const cmd = useCaseCommand();
  const save = () => {
    const [h, m] = time.split(":").map(Number);
    if (h === undefined || m === undefined || Number.isNaN(h)) return;
    const eta = new Date();
    eta.setHours(h, m, 0, 0);
    if (eta.getTime() < Date.now()) eta.setDate(eta.getDate() + 1);
    // Only a job the guest waits for reaches the guest: the toast says so only then.
    cmd.mutate({ kind: "eta", ticketId, body: { eta: eta.toISOString() } }, { onSuccess: () => (toast.success(job?.guestFacing ? "New time saved. Fixie tells the guest." : "New time saved."), onDone()) });
  };
  return (
    <Form title={forJob("Change the time", job)} line={job?.guestFacing ? "Fixie tells the guest." : "The guest does not hear about this job."} submit="Save the time" busy={cmd.isPending} onSubmit={save}>
      <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} className={field} aria-label="Time" />
    </Form>
  );
}

/** What the technician offered by phone: one or two times, who comes, and a note for the team (a surcharge). */
function VisitForm({ ticketId, personId, job, onDone }: { ticketId: string; personId: string | null; job: ReturnType<typeof jobNameOf>; onDone: () => void }) {
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [who, setWho] = useState(personId ?? "");
  const [note, setNote] = useState("");
  const { data: teams } = useQuery(teamsQuery);
  const people = [...new Map((teams ?? []).filter((t) => t.kind === "property_management").flatMap((t) => t.people ?? []).map((p) => [p.id, p])).values()];
  const cmd = useCaseCommand();
  const save = () => {
    const options = [first, second].filter(Boolean).map((v) => ({ start: new Date(v).toISOString() }));
    if (!options.length) return;
    cmd.mutate(
      { kind: "visit", ticketId, body: { options, ...(who ? { personId: who } : {}), ...(note.trim() ? { note: note.trim() } : {}) } },
      { onSuccess: () => (toast.success("Saved. Fixie asks the guest which time works, if they stay then."), onDone()) },
    );
  };
  return (
    <Form title={forJob("Book a visit", job)} line="The times the technician offered. A guest staying then is asked which works and how to get in." submit="Save the times" busy={cmd.isPending} onSubmit={save}>
      <input type="datetime-local" required value={first} onChange={(e) => setFirst(e.target.value)} className={field} aria-label="First time offered" />
      <input type="datetime-local" value={second} onChange={(e) => setSecond(e.target.value)} className={field} aria-label="Second time offered (optional)" />
      <select value={who} onChange={(e) => setWho(e.target.value)} className={field} aria-label="Who comes">
        <option value="">Who comes: the job's person</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <input placeholder="Note for the team (a weekend surcharge)" value={note} onChange={(e) => setNote(e.target.value)} className={field} aria-label="Note for the team" />
    </Form>
  );
}

function EstimateForm({
  action,
  ticketId,
  job,
  unitCode,
  current,
  askedOwner,
  onDone,
}: {
  action: EstimateAction;
  ticketId: string;
  job: ReturnType<typeof jobNameOf>;
  unitCode: string | null;
  current?: { amountEur: number; note: string | null };
  askedOwner?: { name: string; limitEur: number };
  onDone: () => void;
}) {
  // Only a note a person typed is offered again: the api's own sentence ("Estimated €640 for …")
  // would stay under a changed amount.
  const typedNote = current?.note && !/^Estimated\s+€/i.test(current.note) ? current.note : "";
  const [amount, setAmount] = useState(current ? String(current.amountEur) : "");
  const [note, setNote] = useState(typedNote);
  const cmd = useCaseCommand();
  // Who decides above what, said before a number is typed: the owner already asked, else the apartment's.
  const { data: apartment } = useQuery({ ...apartmentViewQuery(unitCode ?? ""), enabled: !askedOwner && !!unitCode });
  const owner = askedOwner ?? (apartment ? { name: apartment.owner.name, limitEur: apartment.owner.approvalLimitEur } : null);
  const line = owner ? `Above ${formatEuros(owner.limitEur)} ${owner.name} is asked first.` : "Above the owner’s limit, the owner is asked to approve before the work goes on.";
  // Saving the same amount and note again would ask the owner again for nothing.
  const unchanged = !!current && Math.round(Number(amount)) === current.amountEur && note.trim() === typedNote.trim();
  const save = () => {
    const amountEur = Math.round(Number(amount));
    if (!amountEur || amountEur <= 0) return;
    cmd.mutate({ kind: "estimate", ticketId, body: { amountEur, ...(note.trim() ? { note: note.trim() } : {}) } }, { onSuccess: () => (toast.success(`Estimate saved: ${formatEuros(amountEur)}`), onDone()) });
  };
  return (
    <Form title={job?.named ? (action === "first" ? `Estimate for “${job.title}”` : forJob(ESTIMATE_WORDS[action].title, job)) : ESTIMATE_WORDS[action].title} line={line} submit={ESTIMATE_WORDS[action].submit} busy={cmd.isPending} unchanged={unchanged} onSubmit={save}>
      <input type="number" min={1} inputMode="numeric" required placeholder="Amount in euro" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} aria-label="Amount in euro" />
      {/* The owner can read the note (their card above the limit, the incident report's timeline): whoever writes it knows. */}
      <div className="flex flex-col gap-2">
        <input placeholder="What it is for (optional)" value={note} onChange={(e) => setNote(e.target.value)} className={field} aria-label="What it is for" aria-describedby="estimate-note-hint" />
        <p id="estimate-note-hint" className="text-sm text-muted-foreground">
          The owner can read this note.
        </p>
      </div>
    </Form>
  );
}

function JobForm({ caseId, unitId, unitCode, d, onDone }: { caseId: string; unitId: string; unitCode: string | null; d?: PanelCase; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [team, setTeam] = useState<TeamKind>("property_management");
  // In a guest's case: the guest can wait for this job, on by default while they are in and
  // nothing else is waited for. Visible, so nobody tells a guest about internal work by accident.
  const guest = d?.card.origin === "guest" && d.card.guestName ? firstName(d.card.guestName) : null;
  // The same rule as the api's (one job the guest waits for per case, a done one they are asked about
  // included; only while they are here): otherwise the choice is off and says why.
  const already = d?.fix.guestWaitsFor ?? null;
  const allowed = !!guest && !!d?.fix.guestInHouse && !already;
  const [waits, setWaits] = useState(allowed);
  const cmd = useCaseCommand();
  const save = () => {
    if (!title.trim()) return;
    const guestFacing = allowed && waits;
    cmd.mutate(
      { kind: "create", body: { caseId, title: title.trim(), team, scope: { kind: "unit", unitId }, guestFacing } },
      { onSuccess: () => (toast.success(guestFacing ? `${TEAM_LABEL[team]} has a new job. Fixie tells ${guest} what happens to it.` : `${TEAM_LABEL[team]} has a new job`), onDone()) },
    );
  };
  return (
    <Form title={unitCode ? `Add a job at ${unitCode}` : "Add a job"} submit="Add the job" busy={cmd.isPending} onSubmit={save}>
      <input required placeholder="What needs doing" value={title} onChange={(e) => setTitle(e.target.value)} className={field} aria-label="What needs doing" />
      <select value={team} onChange={(e) => setTeam(TeamKind.parse(e.target.value))} className={field} aria-label="Team">
        {TeamKind.options.map((t) => (
          <option key={t} value={t}>
            {TEAM_LABEL[t]}
          </option>
        ))}
      </select>
      {guest && (
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" checked={waits && allowed} disabled={!allowed} onChange={(e) => setWaits(e.target.checked)} className="mt-1 size-4 shrink-0 accent-primary" aria-describedby="job-waits-hint" />
          <span className="flex flex-col gap-1">
            <span className={allowed ? undefined : "text-muted-foreground"}>{guest} waits for this</span>
            <span id="job-waits-hint" className="text-base text-muted-foreground">
              {already
                ? `${guest} already waits for “${already.title}”.`
                : !allowed
                  ? `${guest} is no longer in the apartment.`
                  : waits
                    ? waitsLine(guest)
                    : notToldLine(guest)}
            </span>
          </span>
        </label>
      )}
    </Form>
  );
}
