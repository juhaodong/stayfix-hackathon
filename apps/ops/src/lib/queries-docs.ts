import type {
  DecideDecision,
  DecidedDecision,
  DecideDocument,
  SendDocument,
  DecideProposal,
  DecideSuggestion,
  DraftResult,
  Me,
  OpenDraft,
  PatchDraft,
  PlaybookCatalogue,
  Document,
  DocumentSummary,
  Manager,
  PlaybookDetail,
  PlaybookProposal,
  RequestDocument,
  Team,
} from "@stayfix/contracts";
import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { actionFailed, api, ApiError, ME, reasonSentence, retryUnlessRefused, send } from "./api";
import { isUnreachable } from "./reach";

/**
 * Queries and mutations for documents, playbooks and the reference pages. They
 * call the api; with VITE_FIXTURES=1 `api()` answers from the `fixtureRoutes` in `src/fixtures`.
 * Every key starts with its area (`documents`, `playbooks`, `apartments`, `teams`), which is what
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


// ── Documents ───────────────────────────────────────────────────────────────────────────────


export const documentsQuery = (caseId: string) =>
  queryOptions({ queryKey: ["documents", "case", caseId], queryFn: async () => (await api<{ documents: DocumentSummary[] }>(`/cases/${caseId}/documents`)).documents, retry: retryUnlessRefused });

export const documentQuery = (id: string) => queryOptions({ queryKey: ["documents", "one", id], queryFn: () => api<Document>(`/documents/${id}`), retry: retryUnlessRefused });

/** A document changes the case's list, the case itself (its tab's dot, the Fix tab) and the apartment's papers. */
const TOUCHED_BY_DOCUMENTS = new Set(["documents", "case", "board-cases", "apartments"]);
const invalidateAfterDocument = (qc: QueryClient) => qc.invalidateQueries({ predicate: (q) => TOUCHED_BY_DOCUMENTS.has(String(q.queryKey[0])) });

export function useDecideDocument() {
  const qc = useQueryClient();
  return useMutation({
    // Documents as verbs: send with its amount, dismiss, remind, resend. A lead's approve or decline is the
    // paper's decision (POST /decisions/:id/decide), which answers with the paper as the caller reads it now.
    mutationFn: async ({ id, decision, decisionId, ...body }: { id: string; decisionId?: string | null } & DecideDocument) => {
      if (decision === "approve" || decision === "decline") {
        if (!decisionId) throw new Error("This refund is not waiting for a lead.");
        const r = await send<DecidedDecision>("POST", `/decisions/${decisionId}/decide`, { outcome: decision, ...(body.note ? { note: body.note } : {}) } satisfies DecideDecision);
        return r.document as Document;
      }
      return send<Document>("POST", `/documents/${id}/${decision}`, decision === "send" ? (body satisfies SendDocument) : {});
    },
    // What the answer says is shown at once (no flash of the old status while the lists refetch).
    onSuccess: (d) => {
      const { body: _body, ...summary } = d;
      qc.setQueryData(documentQuery(d.id).queryKey, d);
      qc.setQueriesData<DocumentSummary[]>({ queryKey: ["documents", "case"] }, (old) => old?.map((x) => (x.id === d.id ? summary : x)));
    },
    onSettled: () => invalidateAfterDocument(qc),
  });
}

/** Ask Fixie for a document; also "Write it again" for one that was dismissed. */
export function useRequestDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ caseId, kind }: { caseId: string } & RequestDocument) => send<Document>("POST", `/cases/${caseId}/documents`, { kind } satisfies RequestDocument),
    onSettled: () => invalidateAfterDocument(qc),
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
export const teamsQuery = queryOptions({
  queryKey: ["teams", ME.scope ?? "all"],
  queryFn: () => api<Team[]>(ME.scope ? `/teams?manager=${encodeURIComponent(ME.scope)}` : "/teams"),
  retry: retryUnlessRefused,
});
