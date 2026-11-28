import type { GuestHandoff } from "@stayfix/contracts";
import { useQuery } from "@tanstack/react-query";
import qrcode from "qrcode-generator";
import { useMemo } from "react";
import { cn } from "@stayfix/ui/lib/utils";

import { api } from "@/lib/api";

/** Beside the phone frame on a wide screen: a QR code that opens this same stay on a phone, by a one-time code. */
export function PhoneHandoff({ conversationId, className }: { conversationId: string; className?: string }) {
  const { data, isError } = useQuery({
    queryKey: ["guest-handoff", conversationId],
    queryFn: () => api<GuestHandoff>(`/guest/conversations/${conversationId}/handoff`, { method: "POST" }),
    // A code works once and for ten minutes: a fresh one every minute, also in a tab in the background,
    // so a code someone just used is soon replaced and the one on screen is never out of date.
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    staleTime: 60_000,
    retry: false,
  });
  // A code still good is shown; without one (the api did not answer) the QR opens the start page,
  // where the guest picks this stay again.
  const live = data && Date.parse(data.expiresAt) > Date.now() ? data : null;
  const target = live ? `${window.location.origin}/start?handoff=${live.code}` : isError || data ? `${window.location.origin}/start` : null;
  const svg = useMemo(() => {
    if (!target) return null;
    const qr = qrcode(0, "M");
    qr.addData(target);
    qr.make();
    return qr.createSvgTag({ cellSize: 5, margin: 0, scalable: true });
  }, [target]);
  if (!svg) return null;
  return (
    <aside aria-label="Open on your phone" className={cn("hidden w-56 flex-col gap-4 xl:flex", className)}>
      <div className="rounded-2xl border border-border bg-white p-4 [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="flex flex-col gap-1">
        <p className="text-base font-semibold">You can also try this on your phone</p>
        <p className="text-sm text-muted-foreground">
          {live ? "Scan to continue this stay on your phone." : "Scan to open the guest app there, then choose this guest again."}
        </p>
      </div>
    </aside>
  );
}
