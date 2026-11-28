import { cn } from "../lib/utils";

/**
 * The StayFix mark: a home with a light in it. Fixed colours (the accent teal and white only, per
 * DESIGN.md) so it reads the same in light and dark mode. Source: packages/ui/brand/stayfix-logo.svg.
 */
export function StayFixMark({ className, title = "StayFix" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 48 48" role="img" aria-label={title} className={cn("size-8 shrink-0", className)}>
      <rect width="48" height="48" rx="11" fill="#007277" />
      <path d="M13.5 22.8 24 14.4l10.5 8.4V34a1.6 1.6 0 0 1-1.6 1.6H15.1a1.6 1.6 0 0 1-1.6-1.6Z" fill="#fff" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
      <circle cx="24" cy="26.4" r="3.4" fill="#007277" />
    </svg>
  );
}

/** Fixie, the teams' assistant and the guest's concierge: a face made of plain shapes. Source: packages/ui/brand/fixie-avatar.svg. */
export function FixieMark({ className, title = "Fixie" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 48 48" role="img" aria-label={title} className={cn("size-8 shrink-0", className)}>
      <rect width="48" height="48" rx="24" fill="#007277" />
      <rect x="11" y="15.5" width="26" height="22" rx="6.5" fill="#fff" />
      <circle cx="19.4" cy="25.8" r="2.7" fill="#181818" />
      <circle cx="28.6" cy="25.8" r="2.7" fill="#181818" />
      <circle cx="24" cy="9.6" r="3" fill="#fff" />
    </svg>
  );
}
