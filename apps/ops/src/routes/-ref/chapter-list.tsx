import type { Actor } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";

import { Status } from "@/components/shell/status";

import type { Chapter } from "./chapters";

/**
 * A playbook's chapters, numbered in the order they come; a chapter without lines is left out.
 * A line a suggested change adds carries the mark "New" (it is what the viewer reads to decide); one
 * it takes away carries "Removed" and is struck through. The word says it, not a colour alone
 * (DESIGN.md §3.7).
 */
export function ChapterList({ chapters }: { chapters: Chapter[] }) {
  return (
    <ol className="m-0 flex max-w-[640px] list-none flex-col gap-2 p-0 pt-1">
      {chapters
        .filter((c) => c.lines.length)
        .map((c, i) => (
        <li key={c.title} className="flex flex-col gap-2 py-4">
          <span className="text-base font-medium tracking-[-0.01em]">
            {i + 1}. {c.title}
          </span>
          {c.lines.map((l, j) => (
            <span key={j} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 self-start">
              {l.mark === "added" && <Status tone="attention">New</Status>}
              {l.mark === "removed" && <Status tone="open">Removed</Status>}
              <span className={cn(l.mark === "added" && "font-medium text-foreground", l.mark === "removed" && "text-muted-foreground line-through", !l.mark && "text-foreground/80")}>{l.text}</span>
            </span>
          ))}
        </li>
      ))}
    </ol>
  );
}

export const actorName = (a: Actor | null) => (!a ? "someone" : a.type === "staff" || a.type === "owner" ? a.name : a.type === "agent" ? "Fixie" : "StayFix");
