import type {
  BoardQuery,
  BoardView,
  CaseDocuments,
  CaseList,
  CaseView,
  CaseWork,
  Conversation,
  CopilotSuggestion,
  Message,
  RelocationOption,
  Ticket,
} from "@stayfix/contracts";
import { queryOptions } from "@tanstack/react-query";
import { api, retryUnlessRefused, retryWhileUnreachable } from "./api";
import { toPanelCase } from "@/components/case-group/panel-case";

const params = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]);

/** The list's rows by their section, as the page's groups read them. */
export function toBoardView(l: CaseList): BoardView {
  const of = (g: CaseList["items"][number]["group"]) => l.items.filter((x) => x.group === g).map(({ group: _g, ...card }) => card);
  return {
    now: l.now,
    needsYou: of("needs_you"),
    waitingForOthers: of("waiting"),
    onTrack: of("on_track"),
    closedToday: of("closed"),
    chatting: l.chats,
    ...(l.team !== undefined ? { team: l.team } : {}),
    ...(l.untaken !== undefined ? { untaken: l.untaken } : {}),
  };
}

/**
 * The board of cases: what needs the viewer, what is on track, what closed today. Another scope is
 * another list: it loads anew rather than showing the previous scope's cases meanwhile.
 */
export const boardCasesQuery = (q: BoardQuery) =>
  queryOptions({
    queryKey: ["board-cases", q],
    // The case read model's list: its rows' sections give the board's groups.
    queryFn: async ({ signal }) => toBoardView(await api<CaseList>(`/cases?${params(q)}`, { signal })),
    // The board keeps trying while the server cannot be reached.
    retry: retryWhileUnreachable,
    refetchInterval: 30_000,
    // The chime and the tab's unread count read it while the tab is in the background.
    refetchIntervalInBackground: true,
  });

/**
 * One case for the right panel. The board's query goes along, but the key is the case alone: the
 * detail does not change with the board's scope, so switching Mine / Everything on the left does
 * not reload (and remount) the case on the right.
 */
export const caseQuery = (caseId: string, q: BoardQuery) =>
  queryOptions({
    queryKey: ["case", caseId],
    // The case read model: the view, its Work and its papers, in the shape the panel's pieces read.
    queryFn: async ({ signal }) => {
      const qs = params({ team: q.team, manager: q.manager });
      const [view, work, docs] = await Promise.all([
        api<CaseView>(`/cases/${caseId}?${qs}`, { signal }),
        api<CaseWork>(`/cases/${caseId}/work?${qs}`, { signal }),
        api<CaseDocuments>(`/cases/${caseId}/documents`, { signal }),
      ]);
      return toPanelCase(view, work, docs.documents);
    },
    retry: retryWhileUnreachable,
  });

/** A room, team-only notes included. */
export const messagesQuery = (conversationId: string) =>
  queryOptions({
    queryKey: ["messages", conversationId],
    queryFn: ({ signal }) => api<Message[]>(`/conversations/${conversationId}/messages?internal=1`, { signal }),
    retry: retryWhileUnreachable,
    // The live stream refreshes it at once; this catches what a stream that went quiet missed.
    refetchInterval: 15_000,
  });

/** A conversation's room: who is in it and who answers (for a guest who is only chatting). */
export const conversationQuery = (conversationId: string) =>
  queryOptions({ queryKey: ["messages", conversationId, "room"], queryFn: ({ signal }) => api<Conversation>(`/conversations/${conversationId}`, { signal }), retry: retryWhileUnreachable });

/**
 * The draft reply. Keyed by the newest message, so it refetches exactly when the room changed.
 * `rules` answers at once; `model` waits for the AI refinement (falls back to rules without a model).
 * The model's is not retried: a failed request shows the rules draft at once instead of "Fixie is
 * writing" for three more attempts.
 */
export const copilotQuery = (conversationId: string, version: string, source: "rules" | "model") =>
  queryOptions({
    queryKey: ["copilot", conversationId, version, source],
    queryFn: () => api<CopilotSuggestion>(`/conversations/${conversationId}/copilot${source === "rules" ? "?source=rules" : ""}`),
    staleTime: Infinity,
    ...(source === "model" ? { retry: false } : {}),
  });

/** Free apartments the case's guest could move to. */
export const relocationQuery = (caseId: string) =>
  queryOptions({ queryKey: ["relocation", caseId], queryFn: () => api<RelocationOption[]>(`/cases/${caseId}/move-options`), retry: retryUnlessRefused });

/** A conversation or a ticket key → its case (a link by either, and a chat that became a case). */
export const caseIdForConversation = async (conversationId: string) => (await api<CaseList>(`/cases?${params({ conversationId })}`)).items[0]?.caseId ?? null;
export const caseIdForTicket = async (key: string) => (await api<Ticket>(`/jobs/${encodeURIComponent(key)}`)).caseId;
