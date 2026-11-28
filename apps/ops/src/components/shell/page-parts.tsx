import { cn } from "@stayfix/ui/lib/utils";
import type { ComponentProps, ReactNode } from "react";

import { buttonClass } from "@/components/shell/buttons";

/**
 * What the console's pages are made of beyond buttons, rows and the table: the decision card,
 * loading and empty states (DESIGN.md: one level of container, one filled button per panel).
 */

export function Buttons({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-3">{children}</div>;
}

/** The quiet action ("Add a job"): the small outlined button (DESIGN.md §3.6). */
export function QuietTextButton({ className, ...props }: ComponentProps<"button">) {
  return <button type="button" className={cn(buttonClass("outlined", "sm"), "self-start", className)} {...props} />;
}

/**
 * A decision, or the one thing on a page that asks for the viewer (DESIGN.md §3.2, §3.5): a card.
 * `kind` says what it is, then its title, what it says, and its buttons. Nothing with a border goes inside it.
 */
export function FocalCard({ kind, title, body, children, className }: { kind?: string; title: string; body?: ReactNode; children?: ReactNode; className?: string }) {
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

/** A `Row` that is still loading: the same height, two grey lines. `i` varies the lengths from row to row. */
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
