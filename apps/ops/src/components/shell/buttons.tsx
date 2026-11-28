import { cn } from "@stayfix/ui/lib/utils";
import type { ComponentProps } from "react";

/**
 * What can be clicked in the console (DESIGN.md §3.6) has one of four shapes: the filled button (one
 * per panel), the outlined button (every other action), the link (underlined, in the text colour,
 * for going to another object inside a sentence or a header) and the row that opens something
 * (`Row`, the board's rows: a hover surface and a chevron). Nothing else looks like any of them: no
 * action is bare text, and the accent in text is a state, never something to click.
 *
 * Two sizes: 44px with 16px text (a panel's decisions), and `size="sm"`, 36px with 14px text, inside
 * lists and bars. A disabled button is neutral (grey, muted text), never a washed-out accent.
 */
type Props = ComponentProps<"button"> & { size?: "md" | "sm" | "compact" };

/** The focus ring of every button, link and row: the accent, 3px, outside the shape. */
export const FOCUS_RING = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

const base = cn("inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 font-medium whitespace-nowrap transition-colors disabled:cursor-default motion-reduce:transition-none", FOCUS_RING);
/** `compact`: the group panel's design: 36px, 12px sides, 6px between an icon and the word. */
const SIZE = { md: "h-11 rounded-xl px-5 text-base", sm: "h-9 rounded-lg px-4 text-sm", compact: "h-9 rounded-lg px-3 text-sm gap-[6px]" };

/** The filled button's look, for a kit control that draws its own element (an alert dialog's action). */
export const FILLED = "bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-foreground/10 disabled:text-muted-foreground";
/** The outlined button's look, for a control that draws its own element (a menu's trigger). */
export const OUTLINED = "border border-foreground/20 bg-background text-foreground hover:bg-muted aria-expanded:bg-muted disabled:border-foreground/10 disabled:text-muted-foreground disabled:hover:bg-background";

/** The classes of a button, for an element that is not one of the components below (a menu's trigger). */
export const buttonClass = (kind: "filled" | "outlined", size: "md" | "sm" | "compact" = "md") => cn(base, SIZE[size], kind === "filled" ? FILLED : OUTLINED);

export function PrimaryButton({ className, size = "md", ...props }: Props) {
  return <button type="button" className={cn(base, SIZE[size], FILLED, className)} {...props} />;
}

export function QuietButton({ className, size = "md", ...props }: Props) {
  return <button type="button" className={cn(base, SIZE[size], OUTLINED, className)} {...props} />;
}

/**
 * The small outlined button under another name (DESIGN.md §3.6). New code writes `<QuietButton size="sm">`.
 * As wide as its words (`w-fit`), so it does not stretch in a column; its place across a row is the
 * row's own.
 */
export function TextButton({ className, ...props }: ComponentProps<"button">) {
  return <QuietButton size="sm" className={cn("w-fit", className)} {...props} />;
}

/**
 * A link: for going to another object or page, inside a sentence or a header (an apartment's code, a
 * ticket's key, "All documents"). Underlined, in the text colour; never the accent.
 */
export const LINK = cn("cursor-pointer rounded-sm text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground", FOCUS_RING);
