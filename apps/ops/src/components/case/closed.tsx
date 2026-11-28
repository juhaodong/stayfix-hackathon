import type { PanelCase, CaseView, Ticket } from "@stayfix/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { QuietButton } from "@/components/shell/buttons";
import { api, send, settledLine } from "@/lib/api";

/**
 * The case is closed and no work is open (`PanelCase.closed`, the same for every viewer): only then
 * the closed bar, "Reopen" and a composer that no longer writes to the guest. Not `d.status`, which
 * is per viewer (a closed case with a refund waiting for an OK reads "Waiting for you").
 */
export const isClosed = (d: PanelCase) => d.closed === true;

/**
 * Reopening a closed case puts it back in progress and opens its main ticket again (done → to do),
 * so the Fix tab has something to act on.
 */
export function useReopen(d: PanelCase) {
  const qc = useQueryClient();
  const mainTicket = d.fix.steps.find((s) => s.ticketId)?.ticketId ?? null;
  const reopen = useMutation({
    mutationFn: async () => {
      await send("POST", `/cases/${d.card.caseId}/reopen`, {});
      if (mainTicket) await send("POST", `/jobs/${mainTicket}/move`, { to: "todo", reason: "The case was reopened" });
    },
    onSuccess: () => {
      toast.success("The case is open again");
      for (const key of ["case", "board-cases", "messages"]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: async (e) => {
      const line = await settledLine(e, { not: "The case was not reopened.", unsure: "We could not confirm that the case was reopened." }, async () =>
        (await api<CaseView>(`/cases/${d.card.caseId}`)).caseStatus === "in_progress" && (!mainTicket || (await api<Ticket>(`/jobs/${mainTicket}`)).status === "todo"),
      );
      for (const key of ["case", "board-cases", "messages"]) void qc.invalidateQueries({ queryKey: [key] }, { cancelRefetch: false });
      if (line) toast.error(line);
    },
  });
  return { canReopen: !!mainTicket, reopen: () => reopen.mutate(), reopening: reopen.isPending };
}

/** A closed case says so on every tab, with the way back (the Chat tab has it in its room). */
export function ClosedBanner({ d }: { d: PanelCase }) {
  const { canReopen, reopen, reopening } = useReopen(d);
  if (!isClosed(d)) return null;
  return (
    <div className="mx-auto flex w-full max-w-[800px] shrink-0 flex-wrap items-center gap-x-6 gap-y-3 px-10 pt-6 text-base text-muted-foreground">
      <span className="min-w-0 flex-[1_1_200px]">This case is closed.</span>
      {canReopen && (
        <QuietButton className="h-10 px-4 text-base" onClick={reopen} disabled={reopening}>
          Reopen
        </QuietButton>
      )}
    </div>
  );
}
