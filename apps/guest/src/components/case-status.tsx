import type { GuestCaseView } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { useLayoutEffect, useRef, useState } from "react";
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
 * The case's headline (from the api's stage and progress) and the server's status line (the
 * sentence), nothing written here. The strip sits in the page's flow between the header and the
 * thread, so it never lies over a message. The sentence is left out so it does not say the same
 * thing twice: when it is word for word a message in the thread or inside Fixie's newest message,
 * and when it is the escalation's line (`statusIsEscalation`; else while the case is
 * escalated), which Fixie has just said in the thread in its own words. In the confirm stage it stays: there the line is the
 * question, which after a takeover is not posted in the chat.
 */
export function CaseStatus({ view, shown, fixieSaid = null }: { view: GuestCaseView; shown: string[]; fixieSaid?: string | null }) {
  useT();
  const kind = view.stage; // decided by the api
  const { icon: Icon, title } = headlineOf(view);
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  const same = (a: string, b: string) => flat(a) === flat(b);
  const said = (line: string) => shown.some((m) => same(line, m)) || (!!fixieSaid && flat(fixieSaid).includes(flat(line)));
  // A finished stage is its title alone: the message below and the Stay tab say the rest.
  const finished = kind === "fixed" || kind === "moved";
  // The api says when the line is the escalation's: a delay on work nobody took yet is not
  // and must show. Without that, a guess from the status.
  const escalationLine = view.statusIsEscalation ?? (view.status === "escalated" && kind !== "confirm");
  const sentence = !finished && !escalationLine && view.guestStatus && !said(view.guestStatus) ? view.guestStatus : null;

  // Under the header, in the page's flow (never over a message). The accent only when something is
  // asked of the guest: confirming the fix. The headline (one line) and the status line (up to two)
  // always have the full width; "Call us" sits on the headline's row only when both fit on it,
  // otherwise on its own row under the status line, the same button (German and French were
  // squeezed into a narrow column beside it).
  const asked = kind === "confirm";
  const row = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLSpanElement>(null);
  const call = useRef<HTMLDivElement>(null);
  const [besideHead, setBesideHead] = useState(true);
  useLayoutEffect(() => {
    const measure = () => {
      if (!row.current || !head.current || !call.current) return;
      // The headline's own width (it never wraps), the icon and gaps, and the button.
      const needed = head.current.offsetWidth + 24 + 8 + 16 + call.current.offsetWidth;
      setBesideHead(needed <= row.current.clientWidth);
    };
    measure();
    // Again when the font has loaded: the headline's width is the font's.
    void document.fonts?.ready.then(measure);
    if (!row.current) return;
    const ro = new ResizeObserver(measure);
    ro.observe(row.current);
    return () => ro.disconnect();
  }, [title, view.callUs]);
  const callUs = view.callUs ? (
    <div ref={call} className="shrink-0">
      <CallUs phone={view.callUs} />
    </div>
  ) : null;
  return (
    <div key={`${kind}-${title}`} className="flex shrink-0 flex-col gap-1 border-b border-border px-4 pb-2 text-sm animate-in fade-in duration-500" role="status" aria-live="polite">
      <div ref={row} className="flex items-center gap-2">
        <Icon className={cn("size-4 shrink-0", asked ? "text-primary" : "text-muted-foreground")} />
        <span className={cn("min-w-0 flex-1 truncate leading-6 font-medium whitespace-nowrap", asked && "text-primary")}>
          {/* The inner span is the headline's own width, whatever room its row gives it. */}
          <span ref={head}>{title}</span>
        </span>
        {besideHead && callUs}
      </div>
      {sentence && <p className="truncate pl-6 leading-5 text-muted-foreground">{sentence}</p>}
      {!besideHead && callUs && <div className="flex pt-1 pl-6">{callUs}</div>}
    </div>
  );
}
