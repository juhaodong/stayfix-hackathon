import { cn } from "@stayfix/ui/lib/utils";
import { ChevronLeftIcon, ChevronRightIcon, CollapseIcon, ExpandIcon } from "@stayfix/ui/compound/icon";
import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

import { FOCUS_RING, LINK, OUTLINED } from "./buttons";
import type { SplitLayout } from "@/lib/split";

import { SPLIT_MIN, SPLIT_PANEL_ID, SplitHandle, splitStyle, useSplitShare } from "./split";

/**
 * A scroll area under a header with no line between them: what scrolls up fades out over its top
 * 16px instead of being cut at the edge. Its content starts at least 24px down, so nothing at rest
 * is faded.
 */
export const FADE_TOP = "[mask-image:linear-gradient(to_bottom,transparent,#000_16px)]";

/** A quiet scroll area: a thin bar on a transparent track, its gutter kept so nothing shifts. */
// A page that scrolls inside itself (the Board's lanes) marks its root `data-fills-panel`: no
// gutter is kept for a scrollbar the panel never shows.
export const SCROLL = "[scrollbar-color:var(--border)_transparent] [scrollbar-gutter:stable] [scrollbar-width:thin] has-[>[data-fills-panel]]:[scrollbar-gutter:auto]";

/**
 * A panel's one content column (DESIGN.md §3.9): everything in a panel stands in it, on one
 * left edge and one right edge. A conversation's column (the thread, the box, what belongs to a
 * case) holds 720px of content at most, a comfortable line of text; when its panel is wider, what
 * relates to it goes beside it (a group's Details and Papers), it is not left alone in the middle. A
 * page of the left panel (a list, a table: `PAGE_COLUMN`) widens with its panel up to 1200px of
 * content. Both have 40px gutters and are centred in what room is left.
 */
export const COLUMN = "mx-auto w-full max-w-[800px] px-10";
export const PAGE_COLUMN = "mx-auto w-full max-w-[1280px] px-10";
/** The one page wider than that: a playbook's lanes (flow B) take the design's 1288px of content (DESIGN.md §3.9). */
export const WIDE_PAGE_COLUMN = "mx-auto w-full max-w-[1368px] px-10";

/**
 * A panel's first row: 24px from the panel's top (16px in a window shorter than 820px), 40px high.
 * The title, what stands at its right and the panel's expand button share its centre line.
 */
export const HEAD = "flex min-h-10 shrink-0 items-center gap-3";
export const HEAD_TOP = "pt-6 [@media(max-height:820px)]:pt-4";

type PanelControls = { expanded: boolean; expandLabel: string; collapseLabel: string; onToggle: () => void; icon?: ReactNode; placed: () => () => void };
const PanelContext = createContext<PanelControls | null>(null);

/**
 * One of the shell's two white panels. The shell owns
 * the card and what its expand button does; the page inside places the button at the end of its
 * title row (`ExpandButton`, which `PanelTitle` does by itself), on the column's right edge. A page
 * without a title row gets it in the panel's corner.
 *
 * A panel that is not expanded stands beside the other one (an expanded panel's neighbour is a rail,
 * not a panel): the two share the room as the person set it (`split.tsx`), and the right one brings
 * the separator that stands in the gap before it. `split` names the layout, the same on both panels:
 * `even` (two equal panels by default) or `list` (the left one a list at a messenger's width).
 */
export function PanelCard({
  name,
  expanded,
  expandLabel,
  collapseLabel,
  onToggle,
  icon,
  className,
  split = "even",
  children,
}: {
  /** Which panel this is: the toasts are placed from it (`toaster.tsx`). */
  name: "left" | "right";
  expanded: boolean;
  expandLabel: string;
  collapseLabel: string;
  onToggle: () => void;
  /** The button's own mark instead of expand/collapse (the Cases list hides instead of expanding). */
  icon?: ReactNode;
  className?: string;
  split?: SplitLayout;
  children: ReactNode;
}) {
  const share = useSplitShare(split);
  const beside = !expanded;
  // How many title rows inside hold the button now: none, and the panel shows it in its corner.
  const [placed, setPlaced] = useState(0);
  const controls = useMemo<PanelControls>(
    () => ({
      expanded,
      expandLabel,
      collapseLabel,
      onToggle,
      icon,
      placed: () => {
        setPlaced((n) => n + 1);
        return () => setPlaced((n) => n - 1);
      },
    }),
    [expanded, expandLabel, collapseLabel, onToggle, icon],
  );
  return (
    <PanelContext.Provider value={controls}>
      {beside && name === "right" && <SplitHandle layout={split} />}
      <section
        // The left panel is what the separator sizes: its `aria-controls` names it.
        id={name === "left" ? SPLIT_PANEL_ID : undefined}
        data-panel={name}
        style={beside ? splitStyle(name, share, split) : undefined}
        className={cn("relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-background", className, beside && SPLIT_MIN[split][name])}
      >
        {children}
        {/* A header that does not place the button itself keeps the corner it always had (it leaves 56px free there). */}
        {placed === 0 && <ExpandControl controls={controls} className="absolute top-4 right-4 z-10 size-10" />}
      </section>
    </PanelContext.Provider>
  );
}

function ExpandControl({ controls: c, className }: { controls: PanelControls; className?: string }) {
  const label = c.expanded ? c.collapseLabel : c.expandLabel;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={c.onToggle}
      className={cn("flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:text-foreground", OUTLINED, FOCUS_RING, className)}
    >
      {c.icon ?? (c.expanded ? <CollapseIcon /> : <ExpandIcon />)}
    </button>
  );
}

/** The panel's expand button, at the end of a title row: an outlined 36px square on the column's right edge. */
export function ExpandButton({ className }: { className?: string }) {
  const controls = useContext(PanelContext);
  const placed = controls?.placed;
  useLayoutEffect(() => placed?.(), [placed]);
  return controls ? <ExpandControl controls={controls} className={className} /> : null;
}

/** The collapsed panel: a 60px strip with its name, which brings the two panels back. */
export function Rail({ side, name, hint, onOpen }: { side: "left" | "right"; name: string; hint: string; onOpen: () => void }) {
  const Chevron = side === "left" ? ChevronRightIcon : ChevronLeftIcon;
  return (
    <button
      type="button"
      title={hint}
      onClick={onOpen}
      className={cn("flex w-[60px] shrink-0 cursor-pointer flex-col items-center gap-4 rounded-2xl border border-border bg-background py-5 hover:bg-muted/50", FOCUS_RING)}
    >
      <Chevron className="text-muted-foreground" aria-hidden="true" />
      <span className="max-h-[70vh] truncate text-base font-medium [writing-mode:vertical-rl]">{name}</span>
      <span className="sr-only">{hint}</span>
    </button>
  );
}

/**
 * A page's title row, in the panel's column: the title 18px bold, then `children` right after it,
 * `right` at the end (a menu, an action) and the panel's expand button on the column's right edge.
 * `back` goes before the title: a link to the parent page.
 */
export function PanelTitle({ title, back, right, wide, wrap, column, children }: { title: string; back?: { label: string; onClick: () => void }; right?: ReactNode; wide?: boolean; /** A narrow page (a person's day): the way back and the title wrap instead of being cut. */ wrap?: boolean; /** A page whose design sets its own column (the Board, 24px all round). */ column?: string; children?: ReactNode }) {
  return (
    <div data-page-column="" className={cn(column ?? (wide ? WIDE_PAGE_COLUMN : PAGE_COLUMN), HEAD_TOP, "shrink-0 pb-2")}>
      <div className={HEAD}>
        {back && (
          <button type="button" onClick={back.onClick} className={cn(LINK, "-ml-1 flex items-center gap-1 text-left", wrap ? "min-h-10 min-w-0" : "h-10 shrink-0")}>
            <ChevronLeftIcon aria-hidden="true" />
            {back.label}
          </button>
        )}
        <h2 className={cn("min-w-0 text-lg font-bold tracking-[-0.015em]", !wrap && "truncate", !children && "flex-1")}>{title}</h2>
        {children}
        {/* What stands beside the title keeps to it; the actions stay at the right. */}
        {children && <span aria-hidden="true" className="flex-1" />}
        {right}
        <ExpandButton className={right || children ? undefined : "ml-auto"} />
      </div>
    </div>
  );
}
