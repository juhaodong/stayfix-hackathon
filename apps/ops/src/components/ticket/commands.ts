import type { AssignTicket, CaseJobs, EndVisit, ReopenJob, CaseView, PanelCase, CaseStatus, ChangeTicketStatus, CreateTicket, EstimateCost, JobView, MoveJob, RecordVisit, ResolveSuggestion, SetTicketEta, SettleRefundRequest } from "@stayfix/contracts";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { actionFailed, api, endAct as endActOf, keyOfAct, ME, onServerClock, refused, send, type Outcome } from "@/lib/api";

/**
 * The commands the Fix tab runs: a ticket's status, ETA, assignee and cost estimate, a new job, a
 * decision on Fixie's suggestion, moving the guest, closing the case, reminding the owner. The stream refetches the case; this refetches it at once too.
 */
type Command =
  | { kind: "status"; ticketId: string; body: MoveJob }
  | { kind: "eta"; ticketId: string; body: SetTicketEta }
  | { kind: "visit_ended"; ticketId: string; body: EndVisit }
  | { kind: "reopen"; ticketId: string; body: ReopenJob }
  /** `name`: who it goes to, for the message when it fails (not sent; the body carries their id). */
  | { kind: "assignee"; ticketId: string; body: AssignTicket; name?: string }
  | { kind: "estimate"; ticketId: string; body: EstimateCost }
  | { kind: "create"; body: Partial<CreateTicket> & Pick<CreateTicket, "title" | "team" | "scope"> }
  | { kind: "guest_facing"; ticketId: string; body: { guestFacing: boolean } }
  | { kind: "suggestion"; suggestionId: string; body: ResolveSuggestion }
  /** `code`: the chosen apartment's code, for reading the move back (not sent). */
  | { kind: "relocate"; caseId: string; body: { unitId: string; basedOn?: number }; code?: string }
  | { kind: "case_status"; caseId: string; body: { to: CaseStatus; basedOn?: number } }
  /**
   * Remind the owner: a decision on the cost approval they have not signed.
   * `remindedAt`: the paper's last reminder as the screen showed it, for reading it back (not sent).
   */
  | { kind: "remind"; documentId: string; remindedAt?: string | null }
  /** "No refund" or "Not a refund request" for the guest's money request. */
  | { kind: "refund_request"; caseId: string; body: SettleRefundRequest }
  /** The time(s) the technician offered; nobody opened. */
  | { kind: "visit"; ticketId: string; body: RecordVisit }
  | { kind: "visit_missed"; ticketId: string };

/**
 * The checked commands (closing, moving the guest) rest on what the person read: the case's
 * `basedOn` as the panel last loaded it goes along, and the api answers 409 "Read it again" when the
 * case moved since.
 */
export function withReading(qc: QueryClient, c: Command): Command {
  if (c.kind !== "relocate" && !(c.kind === "case_status" && c.body.to !== "in_progress")) return c;
  const basedOn = qc.getQueryData<PanelCase>(["case", c.caseId])?.basedOn;
  return basedOn === undefined ? c : ({ ...c, body: { ...c.body, basedOn } } as Command);
}

const call = (c: Command, key: string) => {
  switch (c.kind) {
    // Jobs: one verb per change, `POST /jobs/:key/<verb>`.
    case "status":
      return send("POST", `/jobs/${c.ticketId}/move`, c.body, key);
    case "eta":
      return send("POST", `/jobs/${c.ticketId}/set-eta`, c.body, key);
    case "visit_ended":
      return send("POST", `/jobs/${c.ticketId}/visit-ended`, c.body, key);
    case "reopen":
      return send("POST", `/jobs/${c.ticketId}/reopen`, c.body, key);
    case "assignee":
      return c.body.assigneeId && c.body.assigneeId === ME.id ? send("POST", `/jobs/${c.ticketId}/take`, {}, key) : send("POST", `/jobs/${c.ticketId}/assign`, c.body, key);
    case "estimate":
      return send("POST", `/jobs/${c.ticketId}/estimate`, c.body, key);
    case "create":
      return send("POST", "/jobs", c.body, key);
    case "guest_facing":
      return send("POST", `/jobs/${c.ticketId}/set-guest-facing`, c.body, key);
    case "suggestion":
      return send("POST", `/suggestions/${c.suggestionId}/resolve`, c.body, key);
    case "relocate":
      return send("POST", `/cases/${c.caseId}/move-guest`, c.body, key);
    case "case_status":
      return c.body.to === "in_progress" ? send("POST", `/cases/${c.caseId}/reopen`, {}, key) : send("POST", `/cases/${c.caseId}/close`, { to: c.body.to, ...(c.body.basedOn !== undefined ? { basedOn: c.body.basedOn } : {}) }, key);
    case "remind":
      return send("POST", `/documents/${c.documentId}/remind`, {}, key);
    case "refund_request":
      return send("POST", `/cases/${c.caseId}/refund-request`, c.body, key);
    case "visit":
      return send("POST", `/jobs/${c.ticketId}/visit`, c.body, key);
    case "visit_missed":
      return send("POST", `/jobs/${c.ticketId}/visit-missed`, {}, key);
  }
};

/** One act per command (`keyOfAct` in lib/api.ts): what it asks, without what is only for reading it back. */
const signature = (c: Command) => JSON.stringify({ ...c, code: undefined, remindedAt: undefined, name: undefined });
export const actKey = (c: Command) => keyOfAct(signature(c));
export const endAct = (c: Command) => endActOf(signature(c));

/**
 * What a read-back compares with: the time of the click (on the server's clock once an answer says
 * what it is, `onServerClock`) and the jobs the screen showed then. Never this browser's clock
 * against the server's.
 */
type Before = { at: number; ticketIds?: Set<string> };
function collect(x: unknown, key: string, into: Set<string>) {
  if (Array.isArray(x)) x.forEach((v) => collect(v, key, into));
  else if (x && typeof x === "object")
    for (const [k, v] of Object.entries(x)) {
      if (k === key && typeof v === "string") into.add(v);
      else collect(v, key, into);
    }
}
export function beforeOf(qc: QueryClient, c: Command): Before {
  const at = Date.now();
  if (c.kind === "create" && c.body.caseId) {
    const shown = qc.getQueryData(["case", c.body.caseId]);
    if (!shown) return { at };
    const ids = new Set<string>();
    collect(shown, "ticketId", ids);
    return { at, ticketIds: ids };
  }
  return { at };
}

const REFETCH = ["case", "board-cases", "jobs", "messages", "relocation", "documents"];

/**
 * What did not happen, in the person's words, when a command failed on our side: "The estimate was not saved. Try again." Nothing in the panel shows it as done:
 * the case is only read again after a success.
 */
export function notDone(c: Command): Outcome {
  const o = (not: string, unsure: string): Outcome => ({ not, unsure });
  switch (c.kind) {
    case "status":
      return c.body.to === "done"
        ? o("The job was not marked as done.", "We could not confirm that the job was marked as done.")
        : c.body.to === "in_progress"
          ? o("The job was not marked as started.", "We could not confirm that the job was marked as started.")
          : o("The job's status was not changed.", "We could not confirm that the job's status was changed.");
    case "eta":
      return o("The new time was not saved.", "We could not confirm that the new time was saved.");
    case "reopen":
      return o("The job was not brought back.", "We could not confirm that the job was brought back.");
    case "visit_ended":
      return o("The visit was not marked as ended.", "We could not confirm that the visit was marked as ended.");
    case "assignee":
      return !(c.body.assigneeId ?? c.body.assignee)
        ? o("The job was not given back.", "We could not confirm that the job was given back.")
        : c.body.assigneeId === ME.id || c.body.assignee === ME.name
          ? o("You did not get the job.", "We could not confirm that you got the job.")
          : o(`The job was not assigned to ${c.name ?? c.body.assignee}.`, `We could not confirm that the job was assigned to ${c.name ?? c.body.assignee}.`);
    case "estimate":
      return o("The estimate was not saved.", "We could not confirm that the estimate was saved.");
    case "create":
      return o("The job was not added.", "We could not confirm that the job was added.");
    case "guest_facing":
      return c.body.guestFacing
        ? o("The job was not made the one the guest waits for.", "We could not confirm that the job is now the one the guest waits for.")
        : o("The job was not taken off what the guest waits for.", "We could not confirm that the job was taken off what the guest waits for.");
    case "suggestion":
      return c.body.decision === "accept"
        ? o("Fixie's suggestion was not applied.", "We could not confirm that Fixie's suggestion was applied.")
        : o("Fixie's suggestion was not dismissed.", "We could not confirm that Fixie's suggestion was dismissed.");
    case "relocate":
      return o("The guest was not moved.", "We could not confirm that the guest was moved.");
    case "case_status":
      return c.body.to === "resolved" || c.body.to === "closed"
        ? o("The case was not closed.", "We could not confirm that the case was closed.")
        : o("The case's status was not changed.", "We could not confirm that the case's status was changed.");
    case "remind":
      return o("The owner was not reminded.", "We could not confirm that the owner was reminded.");
    case "refund_request":
      return c.body.decision === "no_refund"
        ? o("“No refund” was not saved.", "We could not confirm that “No refund” was saved.")
        : o("“Not a refund request” was not saved.", "We could not confirm that “Not a refund request” was saved.");
    case "visit":
      return o("The visit was not booked.", "We could not confirm that the visit was booked.");
    case "visit_missed":
      return o("“Nobody in” was not saved.", "We could not confirm that “Nobody in” was saved.");
  }
}

/**
 * Marking work as fixed, as a plain request that may outlive the panel (sent after an undo window,
 * or with `keepalive` as the page is left). Refetches like the commands above; rejects on failure.
 */
export async function markFixed(qc: QueryClient, ticketId: string, opts: { keepalive?: boolean } = {}) {
  try {
    await api(`/jobs/${ticketId}/move`, { method: "POST", body: JSON.stringify({ to: "done" } satisfies ChangeTicketStatus), keepalive: opts.keepalive });
  } catch (e) {
    // No definite answer: the job is read again; done after all is a success.
    if (!(await landed({ kind: "status", ticketId, body: { to: "done" } }, { at: Date.now() }))) throw e;
  } finally {
    // Rejects on failure (the caller says so); refetches either way, so the step shows the truth.
    await Promise.all(REFETCH.map((key) => qc.invalidateQueries({ queryKey: [key] })));
  }
}

/**
 * After a failure that is not a refusal, whether the change is there after all: the thing it
 * changed is read again. True only when it shows exactly what was asked; a read that fails, or a
 * command whose result cannot be told apart from what was there before, is false (the line stays).
 */
export async function landed(c: Command, before: Before): Promise<boolean> {
  try {
    switch (c.kind) {
      case "reopen": {
        const t = await api<JobView>(`/jobs/${c.ticketId}`);
        return t.status === "todo";
      }
      case "visit_ended": {
        const t = await api<JobView>(`/jobs/${c.ticketId}`);
        const since = onServerClock(before.at);
        return t.status === "acknowledged" && !!t.visitEndedAt && (since === null || Date.parse(t.visitEndedAt) >= since);
      }
      case "status":
      case "eta":
      case "assignee":
      case "estimate":
      case "guest_facing": {
        const t = await api<JobView>(`/jobs/${c.ticketId}`);
        if (c.kind === "status") return t.status === c.body.to;
        if (c.kind === "eta") return !!t.eta && Date.parse(t.eta) === Date.parse(c.body.eta);
        if (c.kind === "assignee") return c.body.assigneeId !== undefined ? (t.assigneeId ?? null) === c.body.assigneeId : t.assignee === c.body.assignee;
        if (c.kind === "estimate") return t.costEstimateEur === c.body.amountEur;
        return t.guestFacing === c.body.guestFacing;
      }
      case "create": {
        // A job with these words made after the click, by the server's clock, that the case did not show then.
        if (!c.body.caseId) return false;
        const all = (await api<CaseJobs>(`/cases/${encodeURIComponent(c.body.caseId)}/jobs`)).items;
        const since = onServerClock(before.at);
        if (since === null && !before.ticketIds) return false;
        return all.some((t) => t.title === c.body.title && !before.ticketIds?.has(t.id) && (since === null || Date.parse(t.createdAt) >= since));
      }
      case "case_status":
        return (await api<CaseView>(`/cases/${c.caseId}`)).caseStatus === c.body.to;
      case "relocate": {
        // The guest is in the chosen apartment now.
        if (!c.code) return false;
        return (await api<CaseView>(`/cases/${c.caseId}`)).guest?.nowIn === c.code;
      }
      case "remind": {
        // Reminded at or after the click by the server's clock; without one, a reminder other than the one shown.
        const doc = await api<{ remindedAt?: string | null }>(`/documents/${c.documentId}`);
        if (!doc.remindedAt) return false;
        const since = onServerClock(before.at);
        if (since !== null) return Date.parse(doc.remindedAt) >= since;
        return c.remindedAt !== undefined && doc.remindedAt !== c.remindedAt;
      }
      default:
        return false;
    }
  } catch {
    return false;
  }
}

export function useCaseCommand() {
  const qc = useQueryClient();
  const refetch = () => Promise.all(REFETCH.map((key) => qc.invalidateQueries({ queryKey: [key] }, { cancelRefetch: false })));
  return useMutation({
    // The same act's key while it has no definite answer (`actKey`). After any failure, the thing it
    // changed is read back first: there after all (a lost answer, or a refusal of a repeat that came
    // after it, as "This case is already closed" after the move) is a success, said as one.
    mutationFn: async (c: Command) => {
      const before = beforeOf(qc, c);
      try {
        const r = await call(withReading(qc, c), actKey(c));
        endAct(c);
        return r;
      } catch (e) {
        const there = await landed(c, before);
        if (there || refused(e)) endAct(c);
        if (there) return null;
        throw e;
      }
    },
    onSuccess: () => void refetch(),
    onError: (e, c) => {
      void refetch();
      toast.error(actionFailed(e, notDone(c)));
    },
  });
}
