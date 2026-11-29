import { queryOptions, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, API_URL } from "@/lib/api";
import { useT } from "@/lib/i18n";

/** Whether this api runs the demo: only then does the guide carry the stand-in for the real keypad. */
const demoQuery = queryOptions({
  queryKey: ["demo-available"],
  queryFn: async () => {
    const res = await fetch(`${API_URL}/health`);
    return res.ok && ((await res.json()) as { demo?: boolean }).demo === true;
  },
  staleTime: 5 * 60_000,
  retry: false,
});

type Said = "opened" | "refused" | "failed" | null;

/** The apartment door's keypad, on a demo deployment: the guest's own code opens it, or a wrong one is typed. */
export function DemoDoor({ conversationId }: { conversationId: string }) {
  const t = useT();
  const { data: demo } = useQuery(demoQuery);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  if (!demo) return null;
  const press = async (action: "open" | "wrong_code") => {
    setBusy(true);
    try {
      await api(`/devices/conversations/${conversationId}/door`, { method: "POST", body: JSON.stringify({ action }) });
      setSaid(action === "open" ? "opened" : "refused");
    } catch {
      setSaid("failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label={t("door.kicker")} className="mt-8 flex flex-col gap-3 rounded-2xl border border-dashed border-border p-4">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("door.kicker")}</span>
      <button
        type="button"
        disabled={busy}
        onClick={() => void press("open")}
        className="inline-flex h-12 w-full cursor-pointer items-center justify-center rounded-xl bg-primary text-base font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
      >
        {t("door.open")}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void press("wrong_code")}
        className="inline-flex h-11 w-full cursor-pointer items-center justify-center rounded-xl bg-muted text-base font-medium outline-none hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
      >
        {t("door.wrong")}
      </button>
      {said && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(`door.${said}`)}
        </p>
      )}
    </section>
  );
}
