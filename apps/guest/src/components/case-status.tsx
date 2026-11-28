import type { GuestCaseView } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";
import { t, useT, type Key } from "@/lib/i18n";
import { CheckCircleIcon, ClockIcon, HouseIcon, LifebuoyIcon, PhoneIcon, RepairIcon, TruckIcon } from "@stayfix/ui/compound/icon";

// Titles are keys, said in the guest's language.
const look = {
  working: { icon: LifebuoyIcon, title: "status.working" },
  visit: { icon: TruckIcon, title: "status.visit" },
  confirm: { icon: CheckCircleIcon, title: "status.confirm" },
  fixed: { icon: CheckCircleIcon, title: "status.fixed" },
  // Closed by a colleague without the guest's yes: never "Fixed".
  closed: { icon: CheckCircleIcon, title: "status.closed" },
  // Moved to another apartment: the case is over for the guest, the old apartment's repair is not.
  moved: { icon: HouseIcon, title: "status.moved" },
} as const;

const delayed = { icon: ClockIcon, title: "status.delayed" } as const;
const started = { icon: RepairIcon, title: "status.started" } as const;

/**
 * The headline: a short state label from the same state as the line, which never repeats the
 * line's words (the line is also said in the chat and stands alone): before anyone has
 * taken it "We're on it"; accepted, or a time holds, "Help is on the way" (someone comes; work done
 * in the chat says "We're on it" until it is taken); started "Work has started"; on hold or late
 * "Delayed". Older servers send no `progress`: then the stage alone, as before.
 */
export function headlineOf(view: GuestCaseView): { icon: (typeof look)[keyof typeof look]["icon"]; title: string } {
  const h = headlineKey(view);
  return { icon: h.icon, title: t(h.title) };
}

function headlineKey(view: GuestCaseView): { icon: (typeof look)[keyof typeof look]["icon"]; title: Key } {
  const { stage, progress } = view;
  if (stage === "fixed" && view.closedUnconfirmed) return look.closed;
  if (stage !== "working" && stage !== "visit") return look[stage];
  if (progress === "on_hold" || progress === "late") return delayed;
  if (progress === "started") return started;
  if (progress === "coming") return stage === "visit" ? look.visit : look.working;
  if (progress === "waiting") return look.working;
  return look[stage];
}

/** "Call us": the on-duty number while an urgent problem is open. A quiet action. */
export function CallUs({ phone, className }: { phone: string; className?: string }) {
  return (
    <a
      href={`tel:${phone.replace(/[^+\d]/g, "")}`}
      className={cn(
        "inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-foreground/20 bg-background px-4 text-sm font-medium text-foreground transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
        className,
      )}
    >
      <PhoneIcon /> {t("callUs")}
    </a>
  );
}

/**
 * The case's state in one line under the header: who answers or was asked, then the server's status
 * sentence (or, without one, the headline). One line until tapped, then the whole of it. The accent
 * only when something is asked of the guest (confirming the fix).
 */
export function StatusLine({ view, people, asked }: { view: GuestCaseView; people: string | null; asked: string | null }) {
  useT();
  const [open, setOpen] = useState(false);
  const { icon: Icon, title } = headlineOf(view);
  const confirm = view.stage === "confirm";
  const text = [people ?? asked, view.guestStatus ?? title].filter(Boolean).join(" · ");
  return (
    <div role="status" aria-live="polite" className="mt-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn("flex w-full cursor-pointer items-start gap-1.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50", confirm ? "text-primary" : "text-foreground")}
      >
        <Icon className={cn("mt-0.5 size-4 shrink-0", confirm ? "text-primary" : "text-muted-foreground")} />
        <span className={cn("min-w-0 flex-1 leading-5", open ? "whitespace-normal" : "truncate")}>{text}</span>
      </button>
    </div>
  );
}
