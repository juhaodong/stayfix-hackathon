import { cn } from "@stayfix/ui/lib/utils";

/** Fixie in the console: a teal circle with two eyes (the design's mark). */
export function FixieAvatar({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("flex size-7 shrink-0 items-center justify-center gap-1 rounded-full bg-primary", className)}>
      <span className="size-1 rounded-full bg-white" />
      <span className="size-1 rounded-full bg-white" />
    </span>
  );
}
