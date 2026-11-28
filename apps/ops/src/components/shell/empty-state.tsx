import { cn } from "@stayfix/ui/lib/utils";
import type { ReactNode } from "react";

/**
 * Nothing to show here: a centred block with a small mark, a short title, one muted sentence and
 * what can be done about it. `compact` for a section inside a panel (team notes), not a whole page.
 */
export function EmptyState({ mark, title, body, actions, compact = false, className }: { mark?: ReactNode; title: string; body?: ReactNode; actions?: ReactNode; compact?: boolean; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-3 text-center", compact ? "py-6" : "py-16", className)}>
      {mark && (
        <span aria-hidden="true" className={cn("flex items-center justify-center rounded-full bg-muted text-muted-foreground", compact ? "size-9" : "size-12")}>
          {mark}
        </span>
      )}
      <span className={cn("font-semibold text-foreground", compact ? "text-base" : "text-lg tracking-[-0.01em]")}>{title}</span>
      {body && <span className={cn("max-w-[380px] text-muted-foreground", compact ? "text-sm" : "text-base")}>{body}</span>}
      {actions && <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{actions}</div>}
    </div>
  );
}
