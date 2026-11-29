import type { GuestDoorAction, GuestHome, GuestLock } from "@stayfix/contracts";
import { KeyIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, API_URL } from "@/lib/api";
import { locale, useT, type Key } from "@/lib/i18n";

/** Whether this api runs the demo: only then can the guest work the lock from here. */
const demoQuery = queryOptions({
  queryKey: ["demo-available"],
  queryFn: async () => {
    const res = await fetch(`${API_URL}/health`);
    return res.ok && ((await res.json()) as { demo?: boolean }).demo === true;
  },
  staleTime: 5 * 60_000,
  retry: false,
});

export const homeQuery = (conversationId: string) =>
  queryOptions({
    queryKey: ["home", conversationId],
    queryFn: () => api<GuestHome>(`/devices/conversations/${conversationId}/home`),
    refetchInterval: 5_000,
  });

type Action = GuestDoorAction["action"];
type Said = "opened" | "refused" | "failed" | null;

const ACTIONS: { action: Exclude<Action, "wrong_code">; label: Key; can: (l: GuestLock) => boolean }[] = [
  { action: "unlock", label: "lock.unlock", can: (l) => l.locked },
  { action: "open", label: "door.open", can: (l) => !l.open },
  { action: "close", label: "lock.close", can: (l) => l.open },
  { action: "lock", label: "lock.lock", can: (l) => !l.locked },
];

/** The next move a guest at the door makes: open it, close it behind them, lock it. */
const nextOf = (l: GuestLock): Action => (l.open ? "close" : l.locked ? "open" : "lock");

const when = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
};

/** The apartment door's smart lock: its state for everyone, and on a demo deployment the guest's own code works it. */
export function LockCard({ conversationId, lock }: { conversationId: string; lock: GuestLock }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { data: demo } = useQuery(demoQuery);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const press = async (action: Action) => {
    setBusy(true);
    try {
      const out = await api<{ lock: GuestLock }>(`/devices/conversations/${conversationId}/door`, { method: "POST", body: JSON.stringify({ action }) });
      queryClient.setQueryData<GuestHome>(homeQuery(conversationId).queryKey, (h) => (h ? { ...h, lock: out.lock } : h));
      setSaid(action === "wrong_code" ? "refused" : action === "open" ? "opened" : null);
    } catch {
      setSaid("failed");
    } finally {
      setBusy(false);
    }
  };
  const next = nextOf(lock);
  return (
    <section aria-label={t("lock.title")} className="flex flex-col gap-4 rounded-2xl border border-border p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <KeyIcon />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm text-muted-foreground">{t("lock.title")}</span>
          <span className="text-lg font-semibold">
            {t(lock.locked ? "lock.locked" : "lock.unlocked")} · {t(lock.open ? "lock.doorOpen" : "lock.doorClosed")}
          </span>
          <span className="text-sm text-muted-foreground">
            {[lock.online ? null : t("lock.offline"), lock.batteryLevel != null ? t("lock.battery", { level: String(lock.batteryLevel) }) : null, lock.updatedAt ? t("lock.updated", { time: when(lock.updatedAt) }) : null].filter(Boolean).join(" · ")}
          </span>
        </div>
      </div>
      {demo && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {ACTIONS.map((a) => (
              <button
                key={a.action}
                type="button"
                disabled={busy || !a.can(lock)}
                onClick={() => void press(a.action)}
                className={cn(
                  "inline-flex h-12 cursor-pointer items-center justify-center rounded-xl px-3 text-base font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-40",
                  a.action === next ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-muted hover:bg-foreground/10",
                )}
              >
                {t(a.label)}
              </button>
            ))}
          </div>
          <div className="flex min-h-11 items-center justify-between gap-3">
            <p role="status" className="text-sm text-muted-foreground">
              {said && t(`door.${said}`)}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void press("wrong_code")}
              className="inline-flex h-11 shrink-0 cursor-pointer items-center rounded-xl border border-border px-4 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
            >
              {t("door.wrong")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
