import { ChevronDownIcon, LockIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useLayoutEffect, useRef, type ReactNode } from "react";

import { FixieFace } from "./people";
import { ICON_16, PB, QB, TEAM_SURFACE } from "./ui";

/*
 * The group panel's box as the design draws it, for the design harness's team panel cards
 * (`design-frames.tsx`) and the team panel's own text boxes. The live room's box is
 * `components/messages/composer.tsx`.
 */

// ── The composer ─────────────────────────────────────────────────────────────────────────────

export type ComposerAudience = "everyone" | "private";

/**
 * The one box, two audiences. Everyone: the group, the guest too, and the button
 * names who gets it ("Send to Anna"). Only you: on the team's grey, a question to Fixie only the
 * viewer reads ("Ask Fixie privately"). The audience button opens the two-item menu. A reply Fixie
 * drafted shows Fixie's mark beside it until the viewer changes it.
 */
export function Composer({
  audience,
  text,
  onText,
  sendLabel,
  fromFixie = false,
  onAudience,
  onSend,
  extra,
  menu,
}: {
  audience: ComposerAudience;
  text: string;
  onText: (t: string) => void;
  sendLabel: string;
  fromFixie?: boolean;
  onAudience?: () => void;
  onSend?: () => void;
  /** Buttons between the audience and send ("@Tom"). */
  extra?: ReactNode;
  /** The audience menu, when open. */
  menu?: ReactNode;
}) {
  const priv = audience === "private";
  return (
    <div className={cn("relative flex flex-col gap-3 rounded-2xl border border-input p-4", priv ? TEAM_SURFACE : "bg-card")}>
      <div className="flex gap-3 text-[16px]">
        {fromFixie && !priv && <FixieFace size={24} />}
        <AutoText value={text} onChange={onText} label={priv ? "Ask Fixie privately" : sendLabel} />
      </div>
      <div className="flex items-center gap-2">
        <button type="button" className={QB} aria-haspopup="menu" onClick={onAudience}>
          {priv && <LockIcon aria-hidden="true" style={ICON_16} />}
          {priv ? "Only you" : "Everyone"}
          <ChevronDownIcon aria-hidden="true" style={ICON_16} />
        </button>
        {extra}
        <button type="button" className={cn(PB, "ml-auto")} onClick={onSend} disabled={!text.trim()}>
          {priv ? "Ask Fixie privately" : sendLabel}
        </button>
      </div>
      {menu && <div className="absolute bottom-[56px] left-4 z-10 w-[260px]">{menu}</div>}
    </div>
  );
}

/** A text box as tall as what is in it: no frame of its own (the composer's box is the frame). */
export function AutoText({ value, onChange, label, placeholder, className }: { value: string; onChange: (t: string) => void; label: string; placeholder?: string; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={cn("min-w-0 flex-1 resize-none overflow-hidden border-0 bg-transparent p-0 text-inherit outline-none placeholder:text-muted-foreground", className)}
    />
  );
}
