import { CheckIcon, PauseIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import type { ReactNode } from "react";

import { ROW_OPENS, RowChevron } from "@/components/shell/rows";

/**
 * The Fix tab's steps as a timeline (DESIGN.md §3.8): where the case stands, not something to
 * press. Small marks joined by a thin line, in compact rows. None of the marks is a control's shape
 * (no ring the size of a radio button, no filled disc with a check).
 * - done: a small check in the secondary colour, the label in the text colour;
 * - now: a filled accent dot, the label at 600;
 * - on hold: the accent's pause, the label at 600;
 * - later: a small hollow dot, the label in the secondary colour.
 * What a person can do at a step are outlined buttons under it (`STEP_ACTIONS`).
 */
export type StepState = "done" | "now" | "stuck" | "todo";

/** One step: the mark's 16px column on the column's left edge, then the words. The line to the next mark hangs under the mark. */
export const stepRow = (last: boolean) =>
  cn(
    "relative grid grid-cols-[16px_minmax(0,1fr)] gap-x-3",
    !last && "before:absolute before:top-6 before:bottom-0 before:left-2 before:w-px before:-translate-x-1/2 before:bg-foreground/15",
  );

/** The words of a step; the room under them is the timeline's rhythm. */
export const stepBody = (last: boolean) => cn("flex min-w-0 flex-col gap-1", !last && "pb-4");

export const stepLabel = (state: StepState) => (state === "todo" ? "text-muted-foreground" : state === "done" ? "text-foreground" : "font-semibold text-foreground");

/** A step's time or state word: the accent while it is the state now ("arrives 17:19", "on hold 12 min"), grey once it is history. */
export const stepTime = (state: StepState) => cn("text-base", state === "now" || state === "stuck" ? "font-medium text-primary" : "text-muted-foreground");

/** The buttons of the current step, under it. */
export const STEP_ACTIONS = "flex flex-wrap gap-2 pt-2 pb-2";

/** The tab's own actions under the steps ("Add a job", "Move the guest"): on the column's left edge, like everything else. */
export const TAB_ACTIONS = "flex flex-wrap items-center gap-2";

export function StepMark({ state, children }: { state: StepState; children?: ReactNode }) {
  return (
    <span className="flex h-6 w-4 items-center justify-center">
      {state === "done" && <CheckIcon aria-hidden="true" className="-mx-1 text-muted-foreground" />}
      {state === "now" && <span aria-hidden="true" className="size-3 rounded-full bg-primary" />}
      {state === "stuck" && <PauseIcon aria-hidden="true" className="-mx-1 text-primary" />}
      {state === "todo" && <span aria-hidden="true" className="size-2 rounded-full border border-foreground/40" />}
      {children}
    </span>
  );
}

/**
 * A job after the main one: its title and its one sentence. When a person can act on it, the whole
 * row is the button that unfolds its actions (a hover surface, a chevron); otherwise plain text.
 */
export function JobRow({ title, line, open, onToggle }: { title: ReactNode; line: string; open?: boolean; onToggle: () => void }) {
  const words = (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span>{title}</span>
      <span className="text-base text-muted-foreground">{line}</span>
    </span>
  );
  if (open === undefined) return words;
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className={cn(ROW_OPENS, "flex items-start py-3 text-left")}>
      {words}
      <RowChevron down={!open} up={open} />
    </button>
  );
}
