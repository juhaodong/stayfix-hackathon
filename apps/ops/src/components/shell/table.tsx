import { cn } from "@stayfix/ui/lib/utils";
import { Fragment, type CSSProperties, type ReactNode } from "react";

import { ROW_OPENS, RowChevron } from "./rows";

/**
 * A table of labelled values (DESIGN.md §3.5): every value stands under its column's header, one
 * kind of thing per column. In a panel too narrow for the columns (under 768px of content) each row
 * becomes labelled lines: the row's title, then every other value with its label before it. So a
 * value always says what it is, at any width.
 *
 * A row that opens something is a row of the fourth clickable shape (hover grey, a chevron); rows are
 * set apart by a thin line.
 */
export type Column<T> = {
  /** The header's word; before the value when the table is narrow. */
  label: string;
  /** The column's width when the table is wide, as a grid track: "minmax(0,2fr)", "96px". */
  track: string;
  /** The value. Nothing (null) leaves the cell empty, and leaves the line out when the table is narrow. */
  cell: (row: T) => ReactNode;
  /** The row's title: said first and without its label when the table is narrow. */
  title?: boolean;
};

/** Draws the row as a link or a button: gets the row's class and content (as `Row`'s `link`). */
type Open = (p: { className: string; children: ReactNode }) => ReactNode;

export function Table<T>({
  label,
  columns,
  rows,
  rowKey,
  open,
  groupOf,
  compact,
  wideFrom = "3xl",
}: {
  label: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  open?: (row: T) => Open | null | undefined;
  /** Rows in a row that share a key stand under one heading (a building's apartments): its key and what the heading says. */
  groupOf?: (row: T) => { key: string; heading: ReactNode };
  /** A long list read at a glance (the Playbooks catalogue, Suggestions): 14px rows, 8px apart (DESIGN.md §4: body 16 or 14). */
  compact?: boolean;
  /**
   * From what width of content the columns stand side by side: 768px (DESIGN.md §3.5), or 672px for a
   * table of short values beside a detail (Suggestions). Under it, labelled lines.
   */
  wideFrom?: "3xl" | "2xl";
}) {
  // The 672px variant's classes, written out so Tailwind generates them:
  // @2xl:grid @2xl:grid-cols-(--table-cols) @2xl:items-baseline @2xl:gap-x-4 @2xl:block @2xl:sr-only @2xl:pr-0 @2xl:border-t @2xl:pt-4 @2xl:first:border-t
  const w = (cls: string) => (wideFrom === "2xl" ? cls.replaceAll("@3xl:", "@2xl:") : cls);
  const opens = rows.map((r) => open?.(r) ?? null);
  const tracks = columns.map((c) => c.track).join(" ");
  return (
    <div className="@container" style={{ "--table-cols": tracks } as CSSProperties}>
      {/* The headers: for the eye. Each value carries its own label for a screen reader and for the narrow layout. */}
      <div aria-hidden="true" className={w("hidden gap-x-4 pb-2 text-sm text-muted-foreground @3xl:grid @3xl:grid-cols-(--table-cols)")}>
        {columns.map((c) => (
          <span key={c.label}>{c.label}</span>
        ))}
      </div>
      <ul aria-label={label} className="m-0 flex list-none flex-col p-0">
        {rows.map((row, i) => {
          const className = cn(
            w("grid w-full grid-cols-1 gap-y-1 text-left text-foreground no-underline @3xl:grid-cols-(--table-cols) @3xl:items-baseline @3xl:gap-x-4"),
            compact ? "py-2 text-sm" : "py-4 text-base",
            opens[i] && cn(ROW_OPENS, "relative"),
          );
          const children = (
            <>
              {columns.map((c) => {
                const value = c.cell(row);
                const empty = value === null || value === undefined || value === false || value === "";
                return (
                  <span key={c.label} data-cell={c.label} className={cn(w("flex min-w-0 items-baseline gap-x-4 @3xl:block"), empty && w("hidden @3xl:block"), c.title && w("pr-6 @3xl:pr-0"))}>
                    <span className={cn(w("w-28 shrink-0 text-sm text-muted-foreground @3xl:sr-only"), c.title && "sr-only")}>{c.label}</span>
                    <span className={cn("min-w-0", c.title && "font-medium tracking-[-0.01em]")}>{value}</span>
                  </span>
                );
              })}
              {opens[i] && <RowChevron className={cn("absolute right-6", compact ? "top-2" : "top-4")} />}
            </>
          );
          const group = groupOf?.(row);
          const starts = !!group && (i === 0 || groupOf!(rows[i - 1]!).key !== group.key);
          return (
            <Fragment key={rowKey(row)}>
              {starts && <li className={cn("border-t border-border pt-4 pb-1 text-sm text-muted-foreground", i === 0 && w("border-t-0 pt-0 @3xl:border-t @3xl:pt-4"))}>{group.heading}</li>}
              <li className={cn("border-t border-border", !group && w("first:border-t-0 @3xl:first:border-t"), starts && "border-t-0")}>
                {opens[i] ? opens[i]({ className, children }) : <div className={className}>{children}</div>}
              </li>
            </Fragment>
          );
        })}
      </ul>
    </div>
  );
}
