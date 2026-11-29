import type {
  Decision,
  DecideDecision,
  DecidedDecision,
  DecideProposal,
  DecideSuggestion,
  DraftResult,
  Insights,
  Me,
  OpenDraft,
  PatchDraft,
  PlaybookCatalogue,
  Manager,
  PlaybookDetail,
  PlaybookProposal,
  ProposeRefund,
  Team,
} from "@stayfix/contracts";
import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { actionFailed, api, ApiError, ME, reasonSentence, retryUnlessRefused, send } from "./api";
import { isUnreachable } from "./reach";

/**
 * Queries and mutations for refunds, playbooks and the reference pages. They
 * call the api; with VITE_FIXTURES=1 `api()` answers from the `fixtureRoutes` in `src/fixtures`.
 * Every key starts with its area (`playbooks`, `apartments`, `teams`), which is what
 * the ops stream invalidates by.
 */

/** What a failed write says to a person: the message, then each problem of a 422 or issue of a 400. */
export function failure(e: Error): string {
  // Ours: rolled back, or not known; never an exception's own text.
  if (isUnreachable(e) || !(e instanceof ApiError)) return actionFailed(e);
  const said = (x: unknown) => (typeof x === "string" ? x : x && typeof x === "object" && "message" in x ? String((x as { message: unknown }).message) : JSON.stringify(x));
  const list = e instanceof ApiError ? [e.body?.issues].flatMap((l) => (Array.isArray(l) ? l.map(said) : [])) : [];
  // Each reason a sentence of its own: "Invalid input" is "Check what you entered."
  return [e.message, ...list].map(reasonSentence).filter((x, i, all) => all.indexOf(x) === i).join(" ");
}


// ── Refunds ─────────────────────────────────────────────────────────────────────────────────

/** A refund moves the case (its Work, its row), the person's decisions and the apartment's stay. */
const TOUCHED_BY_REFUNDS = new Set(["case", "board-cases", "jobs", "apartments"]);
const invalidateAfterRefund = (qc: QueryClient) => qc.invalidateQueries({ predicate: (q) => TOUCHED_BY_REFUNDS.has(String(q.queryKey[0])) });

/** POST /cases/:id/refunds: propose a refund for the case's stay; a colleague who may give that much decides it. */
export function useProposeRefund() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ caseId, ...body }: { caseId: string } & ProposeRefund) => send<Decision>("POST", `/cases/${caseId}/refunds`, body satisfies ProposeRefund),
    onSettled: () => invalidateAfterRefund(qc),
  });
}

/** POST /decisions/:id/decide for a refund: approve the amount asked, or decline with a sentence. */
export function useDecideRefund() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & DecideDecision) => send<DecidedDecision>("POST", `/decisions/${id}/decide`, body satisfies DecideDecision),
    onSettled: () => invalidateAfterRefund(qc),
  });
}

/** POST /decisions/:id/withdraw: take an open refund back. */
export function useWithdrawRefund() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => send<Decision>("POST", `/decisions/${id}/withdraw`),
    onSettled: () => invalidateAfterRefund(qc),
  });
}

// ── Playbooks ───────────────────────────────────────────────────────────────────────────────

/** GET /playbooks: the catalogue by group, built by the api. */
export const playbooksQuery = queryOptions({ queryKey: ["playbooks", "list"], queryFn: () => api<PlaybookCatalogue>("/playbooks"), retry: retryUnlessRefused });

/** GET /playbooks/:id: the playbook in force, its chapters as the api writes them, its revision and pending proposals. */
export const playbookQuery = (id: string) => queryOptions({ queryKey: ["playbooks", "one", id], queryFn: () => api<PlaybookDetail>(`/playbooks/${id}`), retry: retryUnlessRefused });

export const proposalsQuery = queryOptions({ queryKey: ["playbooks", "proposals"], queryFn: () => api<PlaybookProposal[]>("/playbooks/proposals"), retry: retryUnlessRefused });

export const proposalQuery = (id: string) =>
  queryOptions({ queryKey: ["playbooks", "proposal", id], queryFn: () => api<PlaybookProposal>(`/playbooks/proposals/${id}`), retry: retryUnlessRefused });

/**
 * POST /playbooks/proposals/:id/decide, as a plain function (the list sends it after an undo
 * window). `keepalive` lets the request outlive the page when it is sent as the page is left.
 */
export const decideProposal = ({ id, ...body }: { id: string } & DecideProposal, opts: { keepalive?: boolean } = {}) =>
  api<PlaybookProposal>(`/playbooks/proposals/${id}/decide`, { method: "POST", body: JSON.stringify(body satisfies DecideSuggestion), keepalive: opts.keepalive });

/** "Bring it back": a proposal a person threw away waits for a decision again, the same route. */
export const bringBackProposal = (id: string) => api<PlaybookProposal>(`/playbooks/proposals/${id}/decide`, { method: "POST", body: JSON.stringify({ decision: "bring_back" } satisfies DecideSuggestion) });

/** GET /me: the signed-in colleague, their teams and whether they lead one. */
export const meQuery = queryOptions({ queryKey: ["people", "me", ME.id], queryFn: () => api<Me>("/me"), retry: retryUnlessRefused, staleTime: 60_000 });

/** Who may edit a playbook: a lead of an Arbio team (the api says the same; a partner's person reads only). */
export const mayEditPlaybooks = (me: Me | undefined) => !!me && me.managers === null && me.teams.some((t) => t.lead);

// A person's draft: opened (or the open one returned), patched, published, discarded.
export const openDraft = (playbookId: string, body: OpenDraft = {}) => api<PlaybookProposal>(`/playbooks/${playbookId}/drafts`, { method: "POST", body: JSON.stringify(body) });
export const patchDraft = (id: string, body: PatchDraft) => api<DraftResult>(`/playbooks/drafts/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const publishDraft = (id: string, opts: { keepalive?: boolean } = {}) => api<PlaybookProposal>(`/playbooks/drafts/${id}/publish`, { method: "POST", keepalive: opts.keepalive });
export const discardDraft = (id: string, opts: { keepalive?: boolean } = {}) => api<PlaybookProposal>(`/playbooks/drafts/${id}`, { method: "DELETE", keepalive: opts.keepalive });

/** "Go back to this version": that earlier state published again as a new version. */
export const restorePlaybookVersion = (playbookId: string, versionId: string) => api<PlaybookDetail>(`/playbooks/${playbookId}/versions/${versionId}/restore`, { method: "POST" });

/** Someone else decided first, or the playbook changed under the proposal. */
export const decidedElsewhere = (e: Error) => e instanceof ApiError && e.status === 409;

/** A 409 on publish when the playbook changed meanwhile: the proposal Fixie wrote again on the current version. */
export function rewrittenProposal(e: Error): PlaybookProposal | null {
  const p = e instanceof ApiError && e.status === 409 ? e.body?.proposal : undefined;
  return p && typeof p === "object" ? (p as PlaybookProposal) : null;
}

/** POST /playbooks/learn: Fixie looks for patterns now. The api answers with the new proposals only; resolves to how many. */
export function useLearnPlaybooks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await send<{ proposals: PlaybookProposal[] }>("POST", "/playbooks/learn", {})).proposals.length,
    onSettled: () => qc.invalidateQueries({ queryKey: ["playbooks"] }),
  });
}

// ── Apartments ──────────────────────────────────────────────────────────────────────────────

export const managersQuery = queryOptions({ queryKey: ["managers"], queryFn: () => api<Manager[]>("/managers"), staleTime: Infinity });

// ── Teams ───────────────────────────────────────────────────────────────────────────────────

/** GET /teams: each team with its people's `line`, the one `word` for its open work and its `tone`. A partner asks for their own. */
export const insightsQuery = queryOptions({
  queryKey: ["insights", ME.scope ?? "all"],
  queryFn: () => api<Insights>(ME.scope ? `/insights?manager=${encodeURIComponent(ME.scope)}` : "/insights"),
  retry: retryUnlessRefused,
});

export const teamsQuery = queryOptions({
  queryKey: ["teams", ME.scope ?? "all"],
  queryFn: () => api<Team[]>(ME.scope ? `/teams?manager=${encodeURIComponent(ME.scope)}` : "/teams"),
  retry: retryUnlessRefused,
});
