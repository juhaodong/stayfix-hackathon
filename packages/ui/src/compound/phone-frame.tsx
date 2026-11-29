import qrcode from "qrcode-generator";
import { useMemo, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@stayfix/ui/lib/utils";

const FRAME_ID = "phone-frame";

/**
 * An app drawn as a phone: on a wide screen a centred phone-sized frame (with `aside` beside it), on a
 * phone the whole screen. `top` sits above the frame (the guest app's demo bar); `frameClassName` sets its height.
 */
export function PhoneFrame({ children, top, aside, frameClassName }: { children: ReactNode; top?: ReactNode; aside?: ReactNode; frameClassName?: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-muted/40">
      {top}
      <div className="relative w-full max-w-[420px]">
        <div id={FRAME_ID} className={cn("relative flex w-full max-w-[420px] flex-col overflow-hidden bg-background sm:rounded-4xl sm:border", frameClassName ?? "h-dvh sm:h-[min(860px,calc(100dvh-2rem))]")}>
          {children}
        </div>
        {aside && <div className="absolute top-1/2 left-full ml-20 -translate-y-1/2">{aside}</div>}
      </div>
    </div>
  );
}

/**
 * A full-screen layer: the whole screen on a phone, the phone frame on a wider screen. `fixed` is not
 * clipped by the frame's `overflow-hidden` (no transform on the way up), so a phone gets the full viewport.
 */
export function Overlay({ className, ...props }: ComponentProps<"div">) {
  const frame = document.getElementById(FRAME_ID);
  const layer = <div role="dialog" aria-modal="true" className={cn("fixed inset-0 z-50", frame && "sm:absolute", className)} {...props} />;
  return createPortal(layer, frame ?? document.body);
}

/** A QR code to `url`, drawn as an SVG that fills the box `className` gives it. */
export function QrCode({ url, className, ...props }: { url: string } & Omit<ComponentProps<"div">, "children" | "dangerouslySetInnerHTML">) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
  }, [url]);
  return <div className={cn("bg-white [&_svg]:h-auto [&_svg]:w-full", className)} dangerouslySetInnerHTML={{ __html: svg }} {...props} />;
}

/**
 * Beside the frame on a wide screen: a QR code to `url` alone, so whoever scans it (from a screen
 * recording too) gets what any first-time visitor gets, never what is on screen.
 */
export function TryOnPhone({ url, line }: { url: string; line: string }) {
  return (
    <aside aria-label="Try it on your phone" className="hidden w-56 flex-col gap-4 xl:flex">
      <QrCode url={url} className="rounded-2xl border border-border p-4" />
      <div className="flex flex-col gap-1">
        <p className="text-base font-semibold">You can also try this on your phone</p>
        <p className="text-sm text-muted-foreground">{line}</p>
      </div>
    </aside>
  );
}
