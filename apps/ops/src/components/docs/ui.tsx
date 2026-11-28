import { cn } from "@stayfix/ui/lib/utils";
import { ChevronLeftIcon } from "@stayfix/ui/compound/icon";
import type { ComponentProps, ReactNode } from "react";

import { buttonClass, FOCUS_RING, LINK } from "@/components/shell/buttons";

/**
 * What the console's pages are made of beyond the shell's pieces (components/shell: buttons, rows,
 * the table, status marks, the title row): the decision card, the fold, loading and empty states.
 * DESIGN.md: structure is visible (sections with titles, lists that look like lists, one level of
 * container), every value says what it is, one filled button per panel.
 */

export function Buttons({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-3">{children}</div>;
}

/**
 * The quiet action ("Add a job", "Ask Fixie to write another document", "All stays in this
 * apartment"): the small outlined button (DESIGN.md §3.6). New code writes `<QuietButton size="sm">`.
 */
export const QUIET_TEXT = cn(buttonClass("outlined", "sm"), "self-start");

export function QuietTextButton({ className, ...props }: ComponentProps<"button">) {
  return <button type="button" className={cn(QUIET_TEXT, className)} {...props} />;
}

/** The way back to a list ("All documents"): a link, with the chevron that says where it goes. */
export function BackLink({ children, className, ...props }: ComponentProps<"button">) {
  return (
    <button type="button" className={cn(LINK, "-ml-1 flex min-h-11 items-center gap-1 self-start", className)} {...props}>
      <ChevronLeftIcon aria-hidden />
      {children}
    </button>
  );
}

/**
 * A sentence that folds away without a jump: its height eases to zero (and back), so what is
 * below moves smoothly and what is above stays where it is.
 */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <span
      aria-hidden={!open}
      className={cn("grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}
    >
      <span className="min-h-0 overflow-hidden">{children}</span>
    </span>
  );
}

/**
 * A decision, or the one thing on a page that asks for the viewer (DESIGN.md §3.2, §3.5): a card.
 * `kind` says what it is before anything else ("Suggested change to a playbook", "Open case"), then
 * its title (18px), what it says, and its buttons. One level of container inside a panel: nothing
 * with a border goes inside it.
 */
export function FocalCard({
  kind,
  title,
  body,
  children,
  className,
}: {
  kind?: string;
  title: string;
  body?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section data-card="" className={cn("flex flex-col gap-4 rounded-2xl border border-border p-6", className)}>
      <div className="flex flex-col gap-1">
        {kind && <span className="text-sm font-medium text-muted-foreground">{kind}</span>}
        <h3 className="m-0 text-lg leading-snug font-bold tracking-[-0.01em]">{title}</h3>
        {body && <div className="m-0 pt-1 text-foreground">{body}</div>}
      </div>
      {children}
    </section>
  );
}

/** The focus ring of anything clickable in a list (the same ring as every button's). */
export const FOCUS = FOCUS_RING;

// The rows live in the shell, for every page and panel (`components/shell/rows.tsx`); kept here by name
// for the pages that import them from this file.
export { CHOICE_BUTTON, ChoiceRow, GROUP_TITLE, ROW_OPENS, ROW_SURFACE, Row, RowChevron, UnfoldRow, type Tone } from "@/components/shell/rows";

/** Loading: grey lines where the focal item and three rows go. */
export function LoadingRows({ label, card = true }: { label: string; card?: boolean }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-5">
      {card && (
        <div className="flex flex-col gap-3 py-3">
          <span className="h-5 w-1/2 rounded-lg bg-muted" />
          <span className="h-3 w-3/4 rounded-md bg-shell" />
        </div>
      )}
      {["44%", "36%", "48%"].map((w, i) => (
        <div key={w} className="flex flex-col gap-3 py-3">
          <span className="h-4 rounded-lg bg-shell" style={{ width: w }} />
          <span className="h-3 rounded-md bg-shell/70" style={{ width: ["70%", "62%", "56%"][i] }} />
        </div>
      ))}
    </div>
  );
}

/**
 * A `Row` that is still loading: the same height, two grey lines where its title and sentence will
 * be (as `LoadingRows`), never an id. `i` varies the lengths a little from row to row.
 */
export function RowLoading({ i = 0 }: { i?: number }) {
  return (
    <div aria-hidden="true" className="flex min-h-[80px] w-full flex-col justify-center gap-3 py-4">
      <span className="h-4 rounded-lg bg-shell" style={{ width: ["44%", "36%", "48%"][i % 3] }} />
      <span className="h-3 rounded-md bg-shell/70" style={{ width: ["70%", "62%", "56%"][i % 3] }} />
    </div>
  );
}

/** Empty or failed: a large title and one sentence, optionally one quiet action. */
export function Blank({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 pt-16 pb-10">
      <span className="text-lg leading-tight font-bold tracking-[-0.02em]">{title}</span>
      {children && <span className="max-w-[440px] text-muted-foreground">{children}</span>}
      {action}
    </div>
  );
}
