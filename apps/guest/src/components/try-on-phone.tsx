import qrcode from "qrcode-generator";
import { useMemo } from "react";
import { cn } from "@stayfix/ui/lib/utils";

/**
 * Beside the phone frame on a wide screen: a QR code to the start page, where a phone starts as a new
 * guest. It never carries the stay on screen, so whoever scans it (from a screen recording too) gets
 * their own.
 */
export function TryOnPhone({ className }: { className?: string }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(`${window.location.origin}/start`);
    qr.make();
    return qr.createSvgTag({ cellSize: 5, margin: 0, scalable: true });
  }, []);
  return (
    <aside aria-label="Try it on your phone" className={cn("hidden w-56 flex-col gap-4 xl:flex", className)}>
      <div className="rounded-2xl border border-border bg-white p-4 [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="flex flex-col gap-1">
        <p className="text-base font-semibold">You can also try this on your phone</p>
        <p className="text-sm text-muted-foreground">Scan to try StayFix as a new guest on your phone.</p>
      </div>
    </aside>
  );
}
