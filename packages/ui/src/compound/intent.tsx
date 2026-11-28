import type { ComponentProps } from "react"

import { cn } from "../lib/utils"

/**
 * Controls on intent (DESIGN.md §3.6). Put `IntentRegion` (or the class `intent-region`) around a row
 * or a message, and `intentControl` on its secondary controls: with a hover pointer they appear when
 * the region is hovered, focused or `active` (being used), and stay reachable by keyboard; without
 * hover (touch) they are always visible. If the control is the only way to do something, give the
 * region another way in too. The rules are in `styles/globals.css`.
 */
export const intentRegion = "intent-region"
export const intentControl = "intent-control"

export function IntentRegion({ active, className, ...props }: ComponentProps<"div"> & { active?: boolean }) {
  return <div data-active={active || undefined} className={cn(intentRegion, className)} {...props} />
}
