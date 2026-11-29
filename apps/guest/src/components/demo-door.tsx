import { queryOptions, useQuery } from "@tanstack/react-query";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";

import { api, API_URL } from "@/lib/api";
import { useT } from "@/lib/i18n";

/** Whether this api runs the demo: only then does the page carry the stand-in for the real keypad. */
const demoQuery = queryOptions({
  queryKey: ["demo-available"],
  queryFn: async () => {
    const res = await fetch(`${API_URL}/health`);
    return res.ok && ((await res.json()) as { demo?: boolean }).demo === true;
  },
  staleTime: 5 * 60_000,
  retry: false,
});

export function useDemoDoor(): boolean {
  return useQuery(demoQuery).data === true;
}

type Said = "opened" | "refused" | "failed" | null;

/** The apartment door's keypad, on a demo deployment: the guest's own code opens it, or a wrong one is typed. */
export function DemoDoor({ conversationId }: { conversationId: string }) {
  const t = useT();
  const demo = useDemoDoor();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const [opened, setOpened] = useState(false);
  if (!demo) return null;
  const press = async (action: "open" | "wrong_code") => {
    setBusy(true);
    try {
      await api(`/devices/conversations/${conversationId}/door`, { method: "POST", body: JSON.stringify({ action }) });
      setSaid(action === "open" ? "opened" : "refused");
      if (action === "open") setOpened(true);
    } catch {
      setSaid("failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="group" aria-label={t("door.kicker")} className="flex flex-col gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() => void press("open")}
        className={cn(
          "inline-flex h-12 w-full cursor-pointer items-center justify-center rounded-xl text-base font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60",
          opened ? "bg-muted hover:bg-foreground/10" : "bg-primary text-primary-foreground hover:bg-primary/90",
        )}
      >
        {t(opened ? "door.again" : "door.open")}
      </button>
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
    </div>
  );
}
