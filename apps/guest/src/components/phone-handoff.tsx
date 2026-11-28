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
    // A code is used once and lives ten minutes: a fresh one well before that.
    refetchInterval: 4 * 60_000,
    staleTime: 4 * 60_000,
    retry: false,
  });
  // Without a code (the api did not answer) the QR opens the start page, where the guest picks this stay again.
  const target = data ? `${window.location.origin}/start?handoff=${data.code}` : isError ? `${window.location.origin}/start` : null;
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
          {data ? "Scan to open this stay there. The code works once and for ten minutes." : "Scan to open the guest app there, then choose this guest again."}
        </p>
      </div>
    </aside>
  );
}
