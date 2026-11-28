import { CheckIcon, LockIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import type { ReactNode } from "react";

/**
 * A status: a small mark with a word (DESIGN.md §3.7). Four named styles, nothing else:
 * - `attention`: it is the viewer's move now ("Waiting for you", "1 suggested change"). The accent's
 *   only use among the marks; the fewer on a panel the better;
 * - `open`: in motion, or waiting for someone else ("To do", "In progress", "Waiting for the owner");
 * - `hold`: on hold or late: a fact, whoever's move it is ("On hold", "Late");
 * - `done`: over ("Done", "Closed", "Sent"): no surface, a check and the secondary colour.
 * A mark is not a button: 24px high, no border (a border is the outlined button's look), no hover.
 * A priority is not a status: it is a value under its label or column header.
 */
export type StatusTone = "attention" | "open" | "hold" | "done";

const TONE: Record<StatusTone, string> = {
  attention: "bg-tint text-primary",
  open: "bg-muted text-foreground",
  hold: "bg-foreground text-background",
  done: "px-0 font-normal text-muted-foreground",
};

/**
 * `size="sm"`: the same mark set tighter and at regular weight, for a mark inside a line of text or a
 * dense card (the Playbook pages). `size="compact"`: the group panel's design:
 * a 6px dot 6px from the word, "✓" before a done word. The default stays as every other screen draws it.
 */
export function Status({ tone = "open", size = "md", className, children }: { tone?: StatusTone; size?: "md" | "sm" | "compact"; className?: string; children: ReactNode }) {
  return (
    <span
      data-status={tone}
      className={cn("inline-flex h-6 shrink-0 items-center rounded-md px-2 text-sm whitespace-nowrap", size === "sm" ? "gap-1 font-normal" : size === "compact" ? "gap-[6px] font-medium" : "gap-2 font-medium", TONE[tone], className)}
    >
      {tone === "attention" && <span aria-hidden="true" className={cn("rounded-full bg-current", size === "compact" ? "size-[6px]" : "size-2")} />}
      {tone === "done" && (size === "compact" ? "✓" : <CheckIcon aria-hidden="true" className="-mx-1" />)}
      {children}
    </span>
  );
}

/**
 * The mark of what only the team sees (DESIGN.md §3.3): the lock and "Team only", on the title row
 * of an internal view (Details, Papers) or a team note. Internal things are marked, not hidden.
 */
export function TeamOnly({ className, what }: { className?: string; /** What it is, after the mark: "staff tip". */ what?: string }) {
  return (
    <span data-team-only="" className={cn("inline-flex h-6 shrink-0 items-center gap-1 text-sm text-muted-foreground", className)}>
      <LockIcon aria-hidden="true" />
      {what ? `Team only · ${what}` : "Team only"}
    </span>
  );
}

/** The very light grey behind what only the team sees (a team note's box, an internal view). */
export const TEAM_ONLY_SURFACE = "bg-muted/70";
