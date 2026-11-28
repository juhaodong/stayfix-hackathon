import { WHEN_WORK_DONE, type DocumentStatus, type DocumentSummary } from "@stayfix/contracts";

import type { Tone } from "./ui";

/** The one word a document row ends with, and how it reads. */
export function docWord(d: { status: DocumentStatus; kind: DocumentSummary["kind"]; line?: string; waitingFor?: DocumentSummary["waitingFor"] }): { word: string; tone: Tone } {
  // The closing papers of a case closed for the guest while its work goes on wait for the work, not the close.
  const closingPaper = d.kind === "incident_report" || d.kind === "case_file";
  const words: Record<DocumentStatus, string> = {
    planned: closingPaper ? (d.line?.endsWith(WHEN_WORK_DONE) ? "When done" : "When closed") : "Planned",
    draft: "Draft",
    needs_ok: "Needs your OK",
    // A refund above the limit: who it waits for, by first name.
    waiting_lead: d.waitingFor?.length ? `Waiting for ${d.waitingFor.map((l) => l.name.split(" ")[0]).join(" or ")}` : "Waiting for a lead",
    waiting_signature: "Waiting",
    sent: "Sent",
    accepted: "Accepted",
    signed: "Signed",
    filed: "Filed",
    dismissed: "Not needed",
    declined: "Declined",
  };
  const tone: Tone = d.status === "declined" ? "late" : d.status === "needs_ok" || d.status === "waiting_signature" || d.status === "waiting_lead" ? "waiting" : "quiet";
  // A sent refund is paid by a job: its row says which.
  if (d.kind === "compensation" && d.status === "sent") return { word: d.line?.startsWith("Paid") ? "Paid" : "Not paid yet", tone: "quiet" };
  return { word: words[d.status], tone };
}

/** Whether a document asks something of the viewer: their OK, or a signature from the other side. */
export const needsHandling = (d: Pick<DocumentSummary, "status" | "decide" | "kind" | "waitingFor">, me?: string) =>
  d.status === "needs_ok" || d.status === "waiting_signature" || (d.status === "waiting_lead" && !!d.decide?.you) || (d.kind === "compensation" && d.status === "sent" && !!me && !!d.waitingFor?.some((l) => l.id === me));


/**
 * The amount Fixie suggests, in cents: only from the sentence in which Fixie suggests one ("Fixie
 * suggests 25 percent of tonight, €30."), never from another figure in the line (an earlier refund).
 */
export function suggestedCents(line: string): number | null {
  const m = /Fixie suggests[^.€]*€\s?(\d+(?:[.,]\d{1,2})?)/.exec(line);
  return m ? Math.round(Number(m[1]!.replace(",", ".")) * 100) : null;
}

/** "30", "30.5", "30,50" → cents; anything else → null. */
export function parseEuro(text: string): number | null {
  const t = text.trim().replace(/^€\s?/, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 ? cents : null;
}


/** Who a reminder goes to, for "Remind the owner". */
export const remindLabel = (audience: DocumentSummary["audience"]) =>
  audience === "owner" ? "Remind the owner" : audience === "guest" ? "Remind the guest" : "Send a reminder";

const DAY = 86_400_000;
const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const hhmm = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/**
 * A time said the way a person says it, relative to now: "today 15:00", "tomorrow 11:00",
 * "on Saturday", "on 3 December". `until` drops the "on" ("until Sunday").
 */
export function when(iso: string, opts: { until?: boolean; now?: number } = {}): string {
  const now = opts.now ?? Date.now();
  const d = new Date(iso);
  const days = Math.round((startOfDay(d.getTime()) - startOfDay(now)) / DAY);
  const on = opts.until ? "" : "on ";
  if (days === 0) return `today ${hhmm(d)}`;
  if (days === 1) return `tomorrow ${hhmm(d)}`;
  if (days === -1) return `yesterday ${hhmm(d)}`;
  if (days > 1 && days < 7) return `${on}${d.toLocaleDateString("en-GB", { weekday: "long" })}`;
  return `${on}${d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: Math.abs(days) > 300 ? "numeric" : undefined })}`;
}

export const dayMonthYear = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const dayMonth = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
