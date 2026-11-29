import { cn } from "@stayfix/ui/lib/utils";
import type { ComponentProps } from "react";
import { createPortal } from "react-dom";

/** The phone-sized shell the app draws in (`__root.tsx`). */
export const FRAME_ID = "guest-frame";

/**
 * A full-screen layer: the whole screen on a phone, the phone frame on a wider screen. `fixed` is not
 * clipped by the frame's `overflow-hidden` (no transform on the way up), so a phone gets the full viewport.
 */
export function Overlay({ className, ...props }: ComponentProps<"div">) {
  const frame = typeof document === "undefined" ? null : document.getElementById(FRAME_ID);
  const layer = <div role="dialog" aria-modal="true" className={cn("fixed inset-0 z-50", frame && "sm:absolute", className)} {...props} />;
  return createPortal(layer, frame ?? document.body);
}
