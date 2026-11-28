import { cva, type VariantProps } from "class-variance-authority"

import { Badge } from "@stayfix/ui/core/components/ui/badge"
import { cn } from "@stayfix/ui/lib/utils"

/**
 * One badge for every status enum in @stayfix/contracts.
 * Keep these lists in step with the zod enums there.
 */
export const STATUS_TONES = {
  // DESIGN.md: neutrals and one accent, and no filled accent shape (that is the primary button's
  // look). Tones differ by outline and text: danger (late or stuck) = accent outline and text,
  // warning (waiting on someone) = grey outline, accent text, success (done) = dark outline,
  // info (in motion) = grey outline, grey text. Everything else is neutral.
  ticket: {
    todo: "neutral",
    acknowledged: "info",
    in_progress: "info",
    blocked: "danger",
    done: "success",
    cancelled: "muted",
  },
  case: {
    triage: "neutral",
    self_serve: "neutral",
    escalated: "warning",
    in_progress: "info",
    resolved: "success",
    closed: "muted",
  },
  priority: {
    p1: "danger",
    p2: "warning",
    p3: "neutral",
    p4: "muted",
  },
  severity: {
    critical: "danger",
    high: "warning",
    medium: "neutral",
    low: "muted",
  },
} as const satisfies Record<string, Record<string, Tone>>

type Tone = NonNullable<VariantProps<typeof statusBadgeVariants>["tone"]>

export type StatusKind = keyof typeof STATUS_TONES
export type StatusOf<K extends StatusKind> = keyof (typeof STATUS_TONES)[K] & string

export type TicketStatusKey = StatusOf<"ticket">
export type CaseStatusKey = StatusOf<"case">

/** The statuses for a kind, in workflow order. Handy for filters and selects. */
export function statusesOf<K extends StatusKind>(kind: K): StatusOf<K>[] {
  return Object.keys(STATUS_TONES[kind]) as StatusOf<K>[]
}

/** Labels that aren't just the value capitalised. */
const LABELS: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  self_serve: "Self-serve",
  p1: "P1",
  p2: "P2",
  p3: "P3",
  p4: "P4",
}

export function statusLabel(status: string) {
  return LABELS[status] ?? status.charAt(0).toUpperCase() + status.slice(1)
}

const statusBadgeVariants = cva("gap-2 border font-medium", {
  variants: {
    tone: {
      info: "border-border bg-transparent text-muted-foreground",
      warning: "border-border bg-transparent text-primary",
      success: "border-foreground/40 bg-transparent text-foreground",
      danger: "border-primary bg-transparent text-primary",
      neutral: "border-border bg-muted text-foreground",
      muted: "border-border bg-transparent text-muted-foreground",
    },
  },
  defaultVariants: { tone: "neutral" },
})

export type StatusBadgeProps<K extends StatusKind> = {
  kind: K
  status: StatusOf<K>
  /** Hide the leading dot, e.g. in dense tables. */
  hideDot?: boolean
  /** The word to show instead of the status's own (an audience's plain words, e.g. the owner's). */
  label?: string
  className?: string
}

export function StatusBadge<K extends StatusKind>({
  kind,
  status,
  hideDot,
  label,
  className,
}: StatusBadgeProps<K>) {
  const tones = STATUS_TONES[kind] as Record<string, Tone>
  const tone = tones[status] ?? "neutral"
  return (
    <Badge
      variant="outline"
      data-status={status}
      className={cn(statusBadgeVariants({ tone }), className)}
    >
      {/* The dot is a signal: only coloured tones get one. */}
      {!hideDot && tone !== "neutral" && tone !== "muted" && (
        <span aria-hidden className="size-2 rounded-full bg-current" />
      )}
      {label ?? statusLabel(status)}
    </Badge>
  )
}
