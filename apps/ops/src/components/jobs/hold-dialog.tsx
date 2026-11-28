import { Dialog, DialogContent, DialogTitle } from "@stayfix/ui/core/components/ui/dialog";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";

import { PrimaryButton, QuietButton } from "@/components/shell/buttons";

/** What the Board's hold asks for: why, and the cost when the person knows it (above the owner's limit the owner is asked). */
export type HoldAnswer = { reason: string; costEur?: number };

/**
 * Putting a job on hold from the Board: the question names the job,
 * asks why (the group reads it) and, optionally, what it costs; a cost above the owner's limit asks
 * the owner first. The body alone, for a dialog or the design harness.
 */
export function HoldForm({ job, busy, initial, inDialog = true, onCancel, onHold }: { job: { key: string; title: string; where: string }; busy: boolean; initial?: { reason?: string; cost?: string }; inDialog?: boolean; onCancel: () => void; onHold: (a: HoldAnswer) => void }) {
  const [reason, setReason] = useState(initial?.reason ?? "");
  const [cost, setCost] = useState(initial?.cost ?? "");
  const euros = cost.trim() ? Number(cost.replace(/[^\d]/g, "")) : undefined;
  const field = "rounded-2xl border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="contents">
        {inDialog ? <DialogTitle className="text-lg font-bold">Put {job.key} on hold?</DialogTitle> : <h2 className="text-lg font-bold">Put {job.key} on hold?</h2>}
        <p className="text-muted-foreground">
          {job.title} at {job.where}
        </p>
      </div>
      <label className="flex flex-col gap-2">
        <span className="font-medium">Why is it on hold?</span>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="The part has to be ordered." className={cn(field, "min-h-[72px] resize-none py-3")} />
      </label>
      <label className="flex flex-col gap-2">
        <span className="font-medium">Cost, if you know it (optional)</span>
        <span className={cn(field, "flex min-h-[44px] items-center gap-1 py-[10px]")}>
          <span aria-hidden="true">€</span>
          <input inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value)} aria-label="Cost in euro" className="min-w-0 flex-1 bg-transparent outline-none" />
        </span>
        <span className="text-muted-foreground">Above the owner&apos;s limit, we ask the owner first.</span>
      </label>
      <div className="flex justify-end gap-2">
        <QuietButton className="h-11 rounded-2xl px-4 text-sm" onClick={onCancel}>
          Cancel
        </QuietButton>
        <PrimaryButton className="h-11 rounded-2xl px-4 text-sm" disabled={busy || !reason.trim() || (euros !== undefined && !(euros > 0))} onClick={() => onHold({ reason: reason.trim(), ...(euros ? { costEur: euros } : {}) })}>
          Put on hold
        </PrimaryButton>
      </div>
    </div>
  );
}

/** The Board's hold as a dialog: 24px round, 24px inside, 420px wide. */
export function JobHoldDialog({ job, busy, onClose, onHold }: { job: { key: string; title: string; where: string } | null; busy: boolean; onClose: () => void; onHold: (a: HoldAnswer) => void }) {
  return (
    <Dialog open={!!job} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[420px] gap-0 p-6 sm:max-w-[420px]">{job && <HoldForm key={job.key} job={job} busy={busy} onCancel={onClose} onHold={onHold} />}</DialogContent>
    </Dialog>
  );
}

/** The dialog's surface without the dialog (the design harness): the same round, padding, ring and shadow. */
export const HOLD_SURFACE = "flex w-[420px] flex-col rounded-3xl border border-border bg-popover p-6 text-popover-foreground shadow-md";
