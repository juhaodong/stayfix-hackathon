import { MicrophoneIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useEffect, useState } from "react";

import type { TalkState } from "@/lib/hold-to-talk";
import { useT } from "@/lib/i18n";
import type { HoldToTalkHandle } from "@/lib/use-hold-to-talk";

/**
 * The composer's parts for hold to talk: the microphone where send stands while the box is
 * empty, the words as they are heard in place of the field, a calm level beside them, and one line
 * above the box (how to let go, how to hold, how to allow the microphone).
 */

/** The microphone beside send: a quiet round button like the camera's; send stays the one filled button. */
export function TalkButton({ talk }: { talk: HoldToTalkHandle }) {
  const t = useT();
  const held = talk.state.phase !== "idle";
  return (
    <button
      type="button"
      aria-label={t("talk.hold")}
      data-slot="talk"
      data-held={held || undefined}
      className={cn(
        "flex size-10 shrink-0 touch-none items-center justify-center rounded-full bg-background text-foreground transition-colors outline-none select-none [-webkit-touch-callout:none] hover:bg-background/70 focus-visible:ring-3 focus-visible:ring-ring/50",
        held && "bg-primary/15 text-primary hover:bg-primary/15",
      )}
      {...talk.bind}
    >
      <MicrophoneIcon />
    </button>
  );
}

/** Three short bars in the camera's place: still when it is quiet, moving gently while someone speaks. */
export function TalkLevel({ speaking }: { speaking: boolean }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!speaking || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setTick((n) => n + 1), 180);
    return () => clearInterval(id);
  }, [speaking]);
  const heights = speaking ? LEVELS[tick % LEVELS.length]! : [4, 4, 4];
  return (
    <span aria-hidden className="flex size-10 shrink-0 items-center justify-center gap-1">
      {heights.map((h, i) => (
        <span key={i} className="w-1 rounded-full bg-foreground transition-[height] duration-150 ease-out" style={{ height: h }} />
      ))}
    </span>
  );
}
const LEVELS = [
  [8, 16, 12],
  [12, 20, 8],
  [16, 12, 16],
  [8, 20, 12],
  [12, 16, 8],
];

/** The one line above the box: how to finish while held; afterwards what happened, if anything needs saying. */
export function TalkLine({ state }: { state: TalkState }) {
  const t = useT();
  const line =
    state.phase === "listening"
      ? t("talk.release")
      : state.notice === "hint"
        ? t("talk.hold")
        : state.notice === "denied"
          ? t("talk.denied")
          : state.notice === "nothing"
            ? t("talk.nothing")
            : state.notice === "failed"
              ? t("talk.failed")
              : null;
  if (!line) return null;
  return (
    <p role={state.phase === "listening" ? undefined : "status"} className="mb-2 text-sm text-muted-foreground animate-in fade-in">
      {line}
    </p>
  );
}
