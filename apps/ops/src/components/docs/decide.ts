import type { DocumentSummary } from "@stayfix/contracts";
import { useSyncExternalStore } from "react";

import { ApiError } from "@/lib/api";
import { firstName } from "@/lib/format";

/**
 * What a person can do with a document, as the api allows it (apps/api/src/documents): nothing
 * leaves the team without a person. `send` from needs_ok, and from a draft only for a refund, an
 * incident report and an apartment change; `dismiss` from needs_ok, planned and draft; `remind` from
 * waiting_signature. Anything else would be refused (409), so it is not offered.
 */
const SENDS_FROM_DRAFT = new Set<DocumentSummary["kind"]>(["compensation", "incident_report", "apartment_change"]);

export const canSend = (d: Pick<DocumentSummary, "status" | "kind">) => d.status === "needs_ok" || (d.status === "draft" && SENDS_FROM_DRAFT.has(d.kind));
export const canDismiss = (d: Pick<DocumentSummary, "status">) => d.status === "needs_ok" || d.status === "planned" || d.status === "draft" || d.status === "waiting_lead";

/** "Send to Anna", "Send to the owner": who it goes to, from the paper. */
export function sendLabel(d: Pick<DocumentSummary, "audience" | "kind">, toName: string | null): string {
  if (d.kind === "building_notice") return "Send to the guests";
  switch (d.audience) {
    case "guest":
      return toName ? `Send to ${firstName(toName)}` : "Send to the guest";
    case "owner":
      return "Send to the owner";
    case "supplier":
      return "Send to the supplier";
    case "insurer":
      return "Send to the insurer";
    default:
      return "Send";
  }
}

/** The api wrote the paper again because the record changed: it was not sent, the person reads it again. */
export const recordChanged = (e: unknown) => e instanceof ApiError && e.status === 409 && e.message.startsWith("The record changed");

// Papers written again since the person opened them, until they send one (the viewer says so).
const rewritten = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const bump = () => {
  version += 1;
  listeners.forEach((l) => l());
};
export const markRewritten = (id: string) => (rewritten.add(id), bump());
export const clearRewritten = (id: string) => rewritten.delete(id) && bump();
export function useRewritten(id: string): boolean {
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => version,
  );
  return rewritten.has(id);
}
