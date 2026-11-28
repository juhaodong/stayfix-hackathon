import type { OwnerTicketView } from "@stayfix/contracts";
import { ChevronDownIcon } from "@stayfix/ui/compound/icon";
import { Card, CardContent } from "@stayfix/ui/core/components/ui/card";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";

import { eur, namesPlace, STATUS_WORD } from "./words";

/** Recent work's plain second line: the place (unless the title names it), the cost, the owner's answer. */
function recentLine(t: OwnerTicketView): string {
  const answer = t.approval && t.approval.status !== "pending" ? (t.approval.status === "approved" ? "You approved" : "You declined") : null;
  return [namesPlace(t.title, t.unitCode) ? null : t.unitCode, t.costEstimateEur ? eur(t.costEstimateEur) : null, answer].filter(Boolean).join(" · ");
}

/**
 * The row's one sentence (a row is a title, one sentence and one word): why it is on hold, else what
 * happens after the owner's decision, else the place, cost and answer.
 */
export const secondLine = (t: OwnerTicketView) => (t.status === "blocked" && t.onHold ? t.onHold : (t.outcome ?? recentLine(t)));

/**
 * "Recent work": each row opens in place, one at a time, to the job's short history in the owner's
 * terms, the warranty claim's status in one line, and the papers sent to this owner.
 */
export function RecentWork({ rows, onPaper }: { rows: OwnerTicketView[]; onPaper: (id: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 px-4 sm:px-4">
        {rows.length === 0 && <p className="px-2 text-sm text-muted-foreground">Nothing in the last 30 days.</p>}
        {rows.map((t) => {
          const expanded = open === t.id;
          const line = secondLine(t);
          return (
            <div key={t.id} data-row className="flex flex-col">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={expanded ? `row-${t.id}` : undefined}
                onClick={() => setOpen(expanded ? null : t.id)}
                className="group flex items-start gap-6 rounded-lg p-2 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span>{t.title}</span>
                  {line && <span className="text-muted-foreground">{line}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
                  {STATUS_WORD[t.status]}
                  <ChevronDownIcon className={cn("transition-transform motion-reduce:transition-none", expanded && "rotate-180")} />
                </span>
              </button>
              {expanded && (
                <div id={`row-${t.id}`} className="flex flex-col gap-4 px-2 pt-2 pb-4 text-sm">
                  <ol className="flex flex-col gap-2">
                    {(t.history ?? []).map((h) => (
                      <li key={`${h.at}${h.text}`} className="grid grid-cols-[8rem_1fr] gap-4 max-sm:grid-cols-1 max-sm:gap-0">
                        <span className="text-muted-foreground tabular-nums">{h.when}</span>
                        <span>{h.text}</span>
                      </li>
                    ))}
                  </ol>
                  {t.claim && <p className="text-muted-foreground">{t.claim}</p>}
                  {(t.papers ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {t.papers!.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => onPaper(p.id)}
                          className="h-9 rounded-lg bg-muted px-4 text-sm font-medium outline-none hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          {p.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
