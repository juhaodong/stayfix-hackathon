import type { CaseApartment, CaseDocuments, CaseMessage, CaseStay, CaseView, CaseWork, CopilotSuggestion, Document } from "@stayfix/contracts";
import { queryOptions } from "@tanstack/react-query";

import { api, retryWhileUnreachable } from "@/lib/api";

/**
 * The case read model's routes: one `GET /cases/:id` for the group, its
 * messages, and the team panel's tabs on demand. Every key starts with "case", so `/stream/ops`
 * refetches them with the case (`lib/invalidation.ts`).
 */
const read = <T>(path: string) => ({ queryFn: ({ signal }: { signal: AbortSignal }) => api<T>(path, { signal }), retry: retryWhileUnreachable });

export const caseViewQuery = (id: string) => queryOptions({ queryKey: ["case", id, "view"], ...read<CaseView>(`/cases/${id}`) });
export const caseMessagesQuery = (id: string) => queryOptions({ queryKey: ["case", id, "messages"], ...read<CaseMessage[]>(`/cases/${id}/messages`) });
export const caseWorkQuery = (id: string) => queryOptions({ queryKey: ["case", id, "work"], ...read<CaseWork>(`/cases/${id}/work`) });
export const caseDocumentsQuery = (id: string) => queryOptions({ queryKey: ["case", id, "documents"], ...read<CaseDocuments>(`/cases/${id}/documents`) });
export const caseStayQuery = (id: string) => queryOptions({ queryKey: ["case", id, "stay"], ...read<CaseStay>(`/cases/${id}/stay`) });
export const caseApartmentQuery = (id: string) => queryOptions({ queryKey: ["case", id, "apartment"], ...read<CaseApartment>(`/cases/${id}/apartment`) });
export const caseCopilotQuery = (id: string) => queryOptions({ queryKey: ["case", id, "copilot"], ...read<Pick<CopilotSuggestion, "suggestedReply">>(`/cases/${id}/copilot`) });
export const documentQuery = (id: string) => queryOptions({ queryKey: ["document", id], ...read<Document>(`/documents/${id}`) });
