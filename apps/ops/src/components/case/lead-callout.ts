import type { PanelCase, FixCallout, FixLine } from "@stayfix/contracts";

/**
 * The Fix tab's top. The api decides the order, the callout the tab opens on (`fix.lead`)
 * and every line under it (`fix.lines`); this only takes out the line of the callout that is open
 * (the api's lead, or the one the person opened). Waiting for the owner while it is a state is a
 * status line and never the open callout.
 */
export const calloutKey = (c: FixCallout) => (c.kind === "suggestion" ? c.suggestion.id : "ticketId" in c ? `${c.kind}:${c.ticketId}` : c.kind);

const isStatusLine = (c: FixCallout) => c.kind === "owner_approval" && c.approval.status === "pending" && !!c.quiet;

export function fixTop(d: Pick<PanelCase, "fix">, chosen: string | undefined): { lead: FixCallout | undefined; lines: FixLine[] } {
  const { callouts } = d.fix;
  const byKey = (k: string | null | undefined) => (k ? callouts.find((c) => calloutKey(c) === k && !isStatusLine(c)) : undefined);
  // Fixtures without a lead or lines: every callout one line, in order.
  const lines: FixLine[] =
    d.fix.lines ?? callouts.map((c) => (isStatusLine(c) ? { kind: "owner_status", key: calloutKey(c) } : { kind: "callout", key: calloutKey(c), label: "title" in c && c.title ? c.title : "Nothing needed from you" }));
  // The api's lead may be none (the board's row is about a refund: its line comes first).
  const lead = byKey(chosen) ?? (d.fix.lines ? byKey(d.fix.lead) : callouts.find((c) => !isStatusLine(c)));
  const open = lead ? calloutKey(lead) : null;
  const rest = lines.flatMap((l): FixLine[] => {
    if (l.kind === "callout") return l.key === open ? [] : [l];
    if (l.kind === "suggestions") {
      const keys = l.keys.filter((k) => k !== open);
      return keys.length ? [{ ...l, keys }] : [];
    }
    return [l];
  });
  return { lead, lines: rest };
}

export const moreSuggestions = (n: number) => `${n} more ${n === 1 ? "suggestion" : "suggestions"}`;

/** Which callout each case had open, kept while the panel switches tabs or cases (an open callout does not fold again). */
const opened = new Map<string, string>();
export const openCalloutOf = (caseId: string) => opened.get(caseId);
export const rememberOpenCallout = (caseId: string, key: string) => void opened.set(caseId, key);
