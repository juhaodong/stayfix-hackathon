import type { DevicePart } from "@stayfix/contracts";
import { useEffect, useRef } from "react";

import { t } from "@/lib/i18n";

const PLAY_MS = 1500;
/** A curtain drawn back, as a share of its width. */
const GATHERED = 0.16;

/** The line under the card, in the guest's language. */
export function deviceCaption(p: DevicePart): string {
  if (p.kind === "blinds") return t(p.state === "open" ? "device.blindsOpen" : "device.blindsClosed");
  if (p.kind === "lights") return t(p.state === "on" ? "device.lightsOn" : "device.lightsOff");
  return t("device.heating", { temp: p.state });
}

/**
 * What Fixie set in the apartment, in the chat. The blinds are a small window whose curtains slide
 * open (the light comes in) or closed, once, when the message is new; on a reload, or with reduced
 * motion, it is drawn as it ended. Other devices are their one line.
 */
export function DeviceCard({ part, fresh }: { part: DevicePart; fresh: boolean }) {
  const left = useRef<HTMLSpanElement>(null);
  const right = useRef<HTMLSpanElement>(null);
  const light = useRef<HTMLSpanElement>(null);
  const open = part.kind === "blinds" && part.state === "open";

  useEffect(() => {
    if (part.kind !== "blinds" || !fresh || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const from = open ? 1 : GATHERED;
    const to = open ? GATHERED : 1;
    const timing: KeyframeAnimationOptions = { duration: PLAY_MS, easing: "cubic-bezier(0.45, 0, 0.2, 1)", fill: "backwards" };
    const runs = [
      left.current?.animate([{ transform: `scaleX(${from})` }, { transform: `scaleX(${to})` }], timing),
      right.current?.animate([{ transform: `scaleX(${from})` }, { transform: `scaleX(${to})` }], timing),
      light.current?.animate([{ opacity: open ? 0 : 1 }, { opacity: open ? 1 : 0 }], timing),
    ];
    return () => runs.forEach((a) => a?.cancel());
  }, [part.kind, fresh, open]);

  if (part.kind !== "blinds") return <p className="m-0 text-base">{deviceCaption(part)}</p>;
  const curtain = "absolute inset-y-0 w-1/2 bg-[repeating-linear-gradient(90deg,var(--color-muted-foreground)_0_2px,transparent_2px_9px)] bg-muted opacity-90";
  return (
    <figure className="m-0 flex flex-col gap-2" data-device-card={part.state}>
      <span aria-hidden="true" className="relative block h-28 w-44 overflow-hidden rounded-xl border-2 border-border bg-primary/10">
        <span ref={light} className="absolute inset-0 bg-[radial-gradient(circle_at_70%_20%,var(--color-primary)_0,transparent_70%)]" style={{ opacity: open ? 1 : 0 }} />
        <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-border" />
        <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-border" />
        <span ref={left} className={`${curtain} left-0 origin-left`} style={{ transform: `scaleX(${open ? GATHERED : 1})` }} />
        <span ref={right} className={`${curtain} right-0 origin-right`} style={{ transform: `scaleX(${open ? GATHERED : 1})` }} />
        <span className="absolute inset-x-0 top-0 h-1.5 bg-border" />
      </span>
      <figcaption className="text-base">{deviceCaption(part)}</figcaption>
    </figure>
  );
}
