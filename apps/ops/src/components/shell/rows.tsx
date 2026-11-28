import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import type { ComponentProps, ReactNode } from "react";

import { FOCUS_RING } from "./buttons";

/**
 * Rows (DESIGN.md §3.6 and §3.5): the fourth clickable shape and the list
 * pieces built on it, for every page and panel.
 * - `Row`: a title, one sentence and one word; the whole row is the button when it opens something;
 * - `ROW_OPENS` + `RowChevron`: the same look for a row a page draws itself (a group in a list, a card);
 * - `UnfoldRow`: a line that opens what it names, here or elsewhere;
 * - `ChoiceRow` + `CHOICE_BUTTON`: a list whose rows each carry their own button;
 * - `GROUP_TITLE`: the title of a group of rows.
 */

/**
 * A row that opens something (DESIGN.md §3.6): the whole row is the button. Its surface (the grey of
 * hover, kept while it is the open one) reaches 24px past the column on both sides, so the words
 * stay on the column's edges and the chevron stands in the right gutter, after the row's word.
 * The row whose thing is open now says so with `aria-current="true"` (the current item of a list, not
 * a toggle: not `aria-pressed`), and keeps the grey.
 */
export const ROW_SURFACE = "-mx-6 w-[calc(100%+48px)] rounded-2xl px-6";
export const ROW_OPENS = cn(ROW_SURFACE, "cursor-pointer hover:bg-muted/60 aria-[current=true]:bg-muted", FOCUS_RING);

/** The chevron at the right end of a row that opens something; `down` for one that unfolds in place. */
export function RowChevron({ down, up, className }: { down?: boolean; up?: boolean; className?: string }) {
  const C = up ? ChevronUpIcon : down ? ChevronDownIcon : ChevronRightIcon;
  return <C data-row-chevron="" className={cn("-mr-6 shrink-0 text-muted-foreground", className)} />;
}

/**
 * A line that opens what it names: a row, so the whole line is the button. It unfolds here ("1 closed
 * today", "3 more need you": the chevron points down), or `there` (another decision of the case, a
 * paper: the chevron points right).
 */
export function UnfoldRow({ className, children, there = false, ...props }: ComponentProps<"button"> & { there?: boolean }) {
  return (
    <button type="button" className={cn(ROW_OPENS, "flex min-h-12 items-center gap-4 text-left text-base font-medium text-foreground", className)} {...props}>
      <span className="min-w-0 flex-1">{children}</span>
      <RowChevron down={!there} />
    </button>
  );
}

/**
 * One of a list's choices, each with its own button (who takes a job): the name, one line, and the
 * button at the right. The rows share one minimum height and the buttons one width, so the buttons
 * stand on one vertical line, centred in their rows, their right edges on the column's.
 */
export function ChoiceRow({ title, line, children }: { title: string; line?: string | null; children: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-4 py-1">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{title}</span>
        {line && <span className="text-base text-muted-foreground">{line}</span>}
      </span>
      {children}
    </div>
  );
}
/** The width the buttons of a list of choices share ("Assign", "Take it"). */
export const CHOICE_BUTTON = "min-w-24";

/** A group's title ("Needs you now", "Next jobs"): said once for the group, in the text colour. The accent is a state, never a title. */
export const GROUP_TITLE = "text-base font-semibold text-foreground";

type RowProps = {
  title: string;
  /** Quiet words after the title: an address, "partner". */
  tag?: string;
  line: string;
  word?: string;
  tone?: Tone;
  /** A button row. For a row that navigates, use `link` instead, so it opens in a new tab too. */
  onClick?: () => void;
  /**
   * Draws the row as a link: gets the row's class and content, returns e.g.
   * `<Link to=… className={className}>{children}</Link>`.
   */
  link?: (p: { className: string; children: ReactNode }) => ReactNode;
  /** Marks the row (data-row) so focus can return to it. */
  rowKey?: string;
  /** What this row opens is open now: it keeps the grey (`aria-current`). */
  current?: boolean;
};

/**
 * A row: a title, one plain sentence, one word. Each wraps rather than being cut. The word stands on
 * the title's line, on the column's right edge. A row that opens something is the button as a whole:
 * a hover surface and a chevron after its word; one that opens nothing has neither.
 */
export function Row({ title, tag, line, word, tone, onClick, link, rowKey, current }: RowProps) {
  const opens = !!(onClick || link);
  const className = cn(
    "grid min-h-[80px] w-full grid-cols-[minmax(0,1fr)_fit-content(40%)] content-center items-start gap-x-6 py-4 text-left text-foreground no-underline",
    opens && cn(ROW_OPENS, "grid-cols-[minmax(0,1fr)_fit-content(40%)_auto] gap-x-0"),
  );
  const children = (
    <>
      <span className={cn("flex min-w-0 flex-col gap-1", opens && "pr-6")}>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <span className="min-w-0 text-base font-medium tracking-[-0.01em]">{title}</span>
          {tag && <span className="shrink-0 text-base text-muted-foreground">{tag}</span>}
        </span>
        <span className="text-base text-muted-foreground">{line}</span>
      </span>
      {word ? <span className={cn("text-right text-base", TONE[tone ?? "quiet"])}>{word}</span> : opens && <span />}
      {opens && <RowChevron />}
    </>
  );
  if (link) return link({ className, children });
  if (onClick)
    return (
      <button type="button" data-row={rowKey} aria-current={current ? "true" : undefined} className={className} onClick={onClick}>
        {children}
      </button>
    );
  return (
    <div data-row={rowKey} className={className}>
      {children}
    </div>
  );
}

/** How the one word of a row reads. Colour only for waiting and late. */
export type Tone = "quiet" | "strong" | "accent" | "waiting" | "late";
const TONE: Record<Tone, string> = {
  quiet: "text-muted-foreground",
  strong: "font-medium text-foreground",
  accent: "font-medium text-primary",
  waiting: "font-medium text-warning",
  late: "font-medium text-primary",
};
