import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";
import type { ComponentProps, ReactNode } from "react";

import { FOCUS_RING, OUTLINED, FILLED } from "@/components/shell/buttons";

/**
 * The apartment page's shared pieces (the design's sizes): its buttons (44px
 * with 16px words, 36px and 28px small ones), a section's title row, labelled facts, the boxes.
 */
const BASE = cn("inline-flex shrink-0 cursor-pointer items-center justify-center font-medium whitespace-nowrap select-none disabled:cursor-default", FOCUS_RING);
const SIZE = { md: "h-11 gap-2 rounded-2xl px-4 text-base", sm: "h-9 gap-2 rounded-lg px-3 text-sm", xs: "h-7 gap-2 rounded-lg px-3 text-sm" };
type BtnProps = ComponentProps<"button"> & { size?: keyof typeof SIZE; icon?: boolean };

export function Btn({ size = "md", icon, className, ...props }: BtnProps) {
  return <button type="button" className={cn(BASE, SIZE[size], OUTLINED, "border-input", icon && (size === "md" ? "w-11 px-0" : "w-9 px-0"), className)} {...props} />;
}
export function FilledBtn({ size = "md", className, ...props }: BtnProps) {
  return <button type="button" className={cn(BASE, SIZE[size], FILLED, "border border-primary", className)} {...props} />;
}

/** A section's title row: 16px title, then what stands at its right. `bare`: the title only holds the row's height (a tab already names it). */
export function SectionHead({ title, bare, children }: { title: string; bare?: boolean; children?: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-3">
      <h3 className={cn("m-0 flex-1 text-base font-semibold", bare && "invisible")}>{title}</h3>
      {children}
    </div>
  );
}

/** Facts as labelled lines: the label's column, then the value. */
export function Facts({ rows, labelWidth }: { rows: { label: string; value: ReactNode }[]; labelWidth: number }) {
  return (
    <dl className="m-0 grid items-baseline gap-x-4 gap-y-2" style={{ gridTemplateColumns: `${labelWidth}px 1fr` }}>
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="text-muted-foreground">{r.label}</dt>
          <dd className="m-0 min-w-0">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export const BOX = "rounded-[20px] border border-border p-6";
export const BOX_TIGHT = "rounded-[20px] border border-border p-2";
export const LINK_TEXT = "cursor-pointer text-foreground underline decoration-foreground underline-offset-[3px] hover:decoration-foreground/40";

/** A person: their face and name, and a second line under the name. */
/** `label`: what stands beside the face when it is more than the name ("James Haddad, 3 guests"). */
export function Person({ name, label, avatarUrl, line, size = 28, strong }: { name: string; label?: string; avatarUrl?: string; line?: string; size?: 28 | 36; strong?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <PersonAvatar name={name} avatarUrl={avatarUrl} className={size === 36 ? "size-9" : "size-7"} />
      <span className="grid">
        <span className={strong ? "text-base font-semibold" : undefined}>{label ?? name}</span>
        {line && <small className="text-sm text-muted-foreground">{line}</small>}
      </span>
    </span>
  );
}

/** Faces side by side, each over the one before. */
export function Faces({ people }: { people: { id: string; name: string; avatarUrl?: string }[] }) {
  return (
    <span className="flex">
      {people.map((p, i) => (
        <PersonAvatar key={p.id} name={p.name} avatarUrl={p.avatarUrl} className={cn("size-7 shadow-[0_0_0_2px_var(--color-background)]", i > 0 && "-ml-[6px]")} />
      ))}
    </span>
  );
}
