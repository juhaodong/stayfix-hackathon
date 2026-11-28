import { LockIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import type { CSSProperties, ReactNode } from "react";

import { buttonClass } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";

/**
 * The group panel's own measures, taken from its design.
 * Where the design is off the 4px grid (10px gaps, 6px gaps, 13px on a paper) the code follows the
 * design.
 */

/** The design's text: 14px with a line and a half (the mock's stage), 16px for a message and a title. */
export const TEXT = "text-sm/[1.5]";
export const TEXT_BASE = "text-base/[1.5]";

/** A status mark: the shared `Status` at the group design's size (`compact`), on the line's height. */
export function Mark({ tone, className, children }: { tone: "attention" | "open" | "hold" | "done"; className?: string; children: ReactNode }) {
  return (
    <Status tone={tone} size="compact" className={cn("leading-[inherit]", className)}>
      {children}
    </Status>
  );
}
/** A row that opens something: a button that keeps the row's text as it is. */
export const ROW_BUTTON = "min-w-0 flex-1 cursor-pointer text-left leading-[inherit]";

/** The outlined button as the design draws it in the group: 36px, 12px sides, 12px radius. */
export const QB = cn(buttonClass("outlined", "compact"), "border-input");
/** The one filled button of the panel (the composer's): 36px, at least 120px wide. */
export const PB = cn(buttonClass("filled", "sm"), "h-9 min-w-[120px] rounded-lg px-4 text-[length:inherit] font-semibold");
/** A 36px square icon button (the team panel's switch, expand, close). */
export const IB = "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-input text-foreground hover:bg-muted aria-pressed:bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
/** An underlined name that opens its page (the apartment, a playbook, a team). */
export const LINKED = "underline underline-offset-[3px] cursor-pointer";
/** The surface of what only the team reads: the team panel, a private exchange's bubble and box. */
export const TEAM_SURFACE = "bg-sidebar";

/** The design's small icons: a 16px or 18px box, the glyph centred in it. */
export const ICON_16: CSSProperties = { width: 16, height: 16, minWidth: 16 };
export const ICON_18: CSSProperties = { width: 18, height: 18, minWidth: 18 };

/** "Only you" or "Team only": the lock and the words, 14px, secondary. */
export function Audience({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground", TEXT, className)}>
      <LockIcon aria-hidden="true" style={ICON_16} />
      {children}
    </span>
  );
}

/** A section of a team panel tab: its title (16px, 600) and what is under it, 10px apart. */
export function Sect({ title, children, className }: { title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-[10px]", className)}>
      {title != null && <h3 className={cn(TEXT_BASE, "font-semibold")}>{title}</h3>}
      {children}
    </section>
  );
}

/** Labelled values: a 120px label column and the value. */
export function Kv({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="my-[1em] grid grid-cols-[120px_1fr] gap-x-3 gap-y-1">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="m-0">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A row of a list in the team panel: 10px above and below, a line between rows. */
export function PRow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex items-center gap-3 border-b border-border py-[10px] last:border-b-0", className)}>{children}</div>;
}

/** A row's main text: the title in bold and a secondary line under it. */
export function RowText({ title, line, children }: { title?: ReactNode; line?: ReactNode; children?: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      {title != null && <b className="font-semibold">{title}</b>}
      {children}
      {line != null && (
        <>
          <br />
          <span className="text-muted-foreground">{line}</span>
        </>
      )}
    </span>
  );
}

/** "Only your team sees this.": the first line of every tab of the team panel. */
export const OnlyYourTeam = () => <p className="text-muted-foreground">Only your team sees this.</p>;
