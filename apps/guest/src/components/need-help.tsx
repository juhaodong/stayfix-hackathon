import type { GuestCaseView, GuestSnapshot } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { ChatIcon, PhoneIcon } from "@stayfix/ui/compound/icon";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { CallUs, headlineOf, openCase } from "@/components/case-status";
import { api } from "@/lib/api";
import { useT, type Key } from "@/lib/i18n";
import { outbox } from "@/lib/outbox";
import { callsQuery } from "@/lib/use-call";

const STARTERS: { label: Key; text: Key }[] = [
  { label: "chip.cantGetIn", text: "starter.cantGetIn" },
  { label: "chip.hotWater", text: "starter.hotWater" },
  { label: "chip.wifi", text: "starter.wifi" },
  { label: "chip.broken", text: "starter.broken" },
];

const ACTION = "inline-flex h-12 items-center justify-center gap-2 rounded-xl text-base font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const PRIMARY = cn(ACTION, "bg-primary text-primary-foreground hover:bg-primary/90");
const SECONDARY = cn(ACTION, "border border-foreground/20 bg-background hover:bg-muted");

/**
 * The first thing on the reservation page: how to reach us. With an open case, its status and who
 * answers, read from the conversation as the chat reads it.
 */
export function NeedHelp({ conversationId, fallback }: { conversationId: string; fallback: GuestCaseView | null }) {
  const t = useT();
  const navigate = useNavigate();
  const { data: callsOn } = useQuery(callsQuery);
  const { data: snap } = useQuery({
    queryKey: ["guest-snapshot", conversationId],
    queryFn: () => api<GuestSnapshot>(`/stream/conversations/${conversationId}/guest-snapshot`),
    refetchInterval: 30_000,
    retry: false,
  });
  const view = snap ? snap.case : fallback;
  const active = view && openCase(view) ? view : null;
  const presence = snap?.presence;
  const answering = presence && presence.mode !== "agent" ? (presence.people[0] ?? null) : null;
  const ask = (text: string) => {
    outbox.enqueue(conversationId, text, []);
    void navigate({ to: "/chat" });
  };
  const call = active?.callUs ? (
    <CallUs phone={active.callUs} className="h-12 justify-center rounded-xl text-base" />
  ) : (
    callsOn && (
      <Link to="/chat" search={{ call: 1 }} className={SECONDARY}>
        <PhoneIcon /> {t("need.call")}
      </Link>
    )
  );

  if (active) {
    const headline = headlineOf(active);
    const asked = active.stage === "confirm";
    return (
      <section aria-labelledby="need-help" className="mb-8 flex flex-col gap-4 rounded-2xl bg-muted p-4 animate-in fade-in slide-in-from-top-2">
        <div role="status" aria-live="polite" className="flex items-start gap-3">
          <headline.icon className={cn("mt-0.5 shrink-0", asked ? "text-primary" : "text-muted-foreground")} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 id="need-help" className={cn("text-lg font-semibold", asked && "text-primary")}>
              {headline.title}
            </h2>
            {(answering || active.guestStatus) && <p className="text-sm text-muted-foreground">{answering ? t("need.answering", { name: answering }) : active.guestStatus}</p>}
          </div>
        </div>
        <div className={cn("grid gap-3", call ? "grid-cols-2" : "grid-cols-1")}>
          <Link to="/chat" className={PRIMARY}>
            <ChatIcon /> {t("need.open")}
          </Link>
          {call}
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="need-help" className="mb-8 flex flex-col gap-4 rounded-2xl bg-muted p-4">
      <div className="flex flex-col gap-1">
        <h2 id="need-help" className="text-lg font-semibold">
          {t("need.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("need.sub")}</p>
      </div>
      <div className={cn("grid gap-3", call ? "grid-cols-2" : "grid-cols-1")}>
        <Link to="/chat" search={{ write: 1 }} className={PRIMARY}>
          <ChatIcon /> {t("need.message")}
        </Link>
        {call}
      </div>
      <div className="flex flex-wrap gap-2">
        {STARTERS.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => ask(t(s.text))}
            className="h-9 cursor-pointer rounded-full bg-background px-4 text-sm font-medium transition-colors outline-none hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {t(s.label)}
          </button>
        ))}
      </div>
    </section>
  );
}
