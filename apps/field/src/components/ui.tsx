import type { TicketStatus, JobPhaseView } from "@stayfix/contracts";
import { CheckIcon, LoaderIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import type { ComponentProps, ReactNode } from "react";

import { STATUS_WORD } from "@/lib/jobs";

export const FOCUS_RING = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const base = cn("inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 font-medium whitespace-nowrap transition-colors disabled:cursor-default", FOCUS_RING);
const SIZE = { md: "h-12 rounded-xl px-5 text-base", sm: "h-9 rounded-lg px-4 text-sm" };
const FILLED = "bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-foreground/10 disabled:text-muted-foreground";
const OUTLINED = "border border-foreground/20 bg-background text-foreground hover:bg-muted disabled:border-foreground/10 disabled:text-muted-foreground";

/** `sending`: this button's action is on its way; it says so and waits. */
type ButtonProps = ComponentProps<"button"> & { size?: "md" | "sm"; sending?: boolean };

const Sending = () => (
  <>
    <LoaderIcon aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
    Sending…
  </>
);

/** The screen's one filled button (DESIGN.md §3.6). */
export function PrimaryButton({ className, size = "md", sending, disabled, children, ...props }: ButtonProps) {
  return (
    <button type="button" className={cn(base, SIZE[size], FILLED, className)} disabled={disabled || sending} aria-busy={sending || undefined} {...props}>
      {sending ? <Sending /> : children}
    </button>
  );
}

export function QuietButton({ className, size = "md", sending, disabled, children, ...props }: ButtonProps) {
  return (
    <button type="button" className={cn(base, SIZE[size], OUTLINED, className)} disabled={disabled || sending} aria-busy={sending || undefined} {...props}>
      {sending ? <Sending /> : children}
    </button>
  );
}

export const quietLink = (size: "md" | "sm" = "md") => cn(base, SIZE[size], OUTLINED);

export const ROW = cn("flex items-center gap-3 rounded-2xl border border-border px-4 py-3 hover:bg-muted", FOCUS_RING);

type Tone = "attention" | "open" | "hold" | "done";
const TONE: Record<Tone, string> = {
  attention: "bg-tint text-primary",
  open: "bg-muted text-foreground",
  hold: "bg-foreground text-background",
  done: "px-0 font-normal text-muted-foreground",
};

export function Status({ tone = "open", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-2 rounded-md px-2 text-sm font-medium whitespace-nowrap", TONE[tone])}>
      {tone === "attention" && <span aria-hidden="true" className="size-2 rounded-full bg-current" />}
      {tone === "done" && <CheckIcon aria-hidden="true" />}
      {children}
    </span>
  );
}

const STATUS_TONE: Record<TicketStatus, Tone> = { todo: "open", acknowledged: "open", in_progress: "open", blocked: "hold", done: "done", cancelled: "done" };

/** The job's phase as every surface names it (`jobPhase`), else its status. */
export function JobStatus({ status, late, phase }: { status: TicketStatus; late?: boolean; phase?: JobPhaseView }) {
  if (phase)
    return (
      <span className="flex gap-2">
        {/* The done tone draws its own check. */}
        <Status tone={phase.tone}>{phase.tone === "done" ? phase.label.replace(/^✓\s*/, "") : phase.label}</Status>
        {late && phase.phase !== "on_hold" && <Status tone="hold">Late</Status>}
      </span>
    );
  return (
    <span className="flex gap-2">
      <Status tone={STATUS_TONE[status]}>{STATUS_WORD[status]}</Status>
      {late && status !== "blocked" && <Status tone="hold">Late</Status>}
    </span>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-base">{children}</span>
    </div>
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Panel({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-4 rounded-2xl border border-border p-4">{children}</div>;
}

export function PageTitle({ title, line }: { title: string; line?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-lg font-semibold">{title}</h1>
      {line && <p className="text-sm text-muted-foreground">{line}</p>}
    </div>
  );
}
