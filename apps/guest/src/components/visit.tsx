import type { GuestVisit, QuickReply, VisitSlot } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";

/**
 * The guest's side of a visit: the times Fixie offers as quick
 * replies, the visit pinned on the chat once it is booked, and other times when the guest asks to
 * change it. The guest reads the person's first name and role, never a team, a ticket or another
 * guest's visit. Measurements are the design's. The concierge sends them.
 */

const FOCUS = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** Fixie's quick replies under its message: one column of buttons; the one tapped is outlined dark until the answer comes. */
export function QuickReplies({ replies, picked, onPick }: { replies: QuickReply[]; picked?: string | null; onPick?: (r: QuickReply) => void }) {
  return (
    <div role="group" aria-label="Answers you can tap" className="flex flex-col gap-2 self-stretch">
      {replies.map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => onPick?.(r)}
          disabled={!onPick}
          aria-pressed={picked === r.id || undefined}
          className={cn(
            "flex cursor-pointer items-center disabled:cursor-default disabled:hover:bg-background justify-between gap-2 rounded-2xl border bg-background px-[14px] py-[10px] text-left text-[15px] leading-[1.45] hover:bg-muted/60",
            picked === r.id ? "border-foreground" : "border-border",
            FOCUS,
          )}
        >
          {r.label}
          {r.note && <span className="text-[13px] text-muted-foreground">{r.note}</span>}
        </button>
      ))}
    </div>
  );
}

/** The booked visit, pinned on top of the chat: when, who comes, what for, whether the key may be used; "Change the time" stays there. */
export function PinnedVisit({ visit, onChange, words }: { visit: GuestVisit; onChange?: () => void; words?: { title: string; change: string; mayUseKey: string; youLetIn: string } }) {
  const w = words ?? { title: "Visit", change: "Change the time", mayUseKey: "may use the key if you're out", youLetIn: "you let them in" };
  const entry = visit.entry === "key" ? ` · ${w.mayUseKey}` : visit.entry === "guest_in" ? ` · ${w.youLetIn}` : "";
  return (
    <section aria-label="Your visit" className="mx-4 mt-3 flex flex-col gap-2 rounded-[20px] border border-border px-4 py-[14px]">
      <span className="text-sm text-muted-foreground">{w.title}</span>
      <span className="text-base font-semibold">{visit.when}</span>
      <span className="text-sm">
        {visit.firstName ? `${visit.firstName}, a ${visit.role}` : `A ${visit.role}`} · {visit.what}
        {entry}
      </span>
      {/* Only with somewhere to go: a button that does nothing is never drawn. */}
      {onChange && (
        <span className="flex gap-2">
          <button type="button" onClick={onChange} className={cn("inline-flex h-9 cursor-pointer items-center rounded-xl border border-border bg-background px-[14px] text-sm whitespace-nowrap hover:bg-muted/60", FOCUS)}>
            {w.change}
          </button>
        </span>
      )}
    </section>
  );
}

/** Other times when the guest wants to move the visit: before they leave, marked so; "None of these work" hands it to a person. */
export function ChangeTime({ slots, picked, onPick }: { slots: (VisitSlot & { label: string })[]; picked?: string | null; onPick?: (r: QuickReply) => void }) {
  const replies: QuickReply[] = [...slots.map((s, i): QuickReply => ({ id: `slot${i}`, label: s.label, note: s.note ?? null, kind: "slot" })), { id: "none", label: "None of these work", kind: "none" }];
  return <QuickReplies replies={replies} picked={picked} onPick={onPick} />;
}

/** A line in the chat about the work, not said by anyone: "Visit booked · Sat 28 Nov, 10:00–11:00 · 14:12". */
export function EventLine({ children }: { children: React.ReactNode }) {
  return <div className="self-center text-center text-[13px] leading-[1.45] text-muted-foreground">{children}</div>;
}
