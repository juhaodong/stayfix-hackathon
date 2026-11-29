import { useEffect } from "react";

import { TextButton } from "./buttons";
import { dismissMoney, rereadMoney, retryMoney, undoMoney, undoNewestMoney, useMoneyHolds, useSecondsLeft, type MoneyHold } from "@/lib/money-hold";

/**
 * A refund or a move that is held: "€60 goes to Mei in 7 s · Undo", floating over the top edge of
 * the panels so nothing below it moves. It stays wherever the person goes in the console; when its
 * time ends the store sends it, and a failure stays here with "Try again". The seconds are not read
 * out each second (the line is announced once, and when its state changes). ⌘Z / Ctrl+Z outside a
 * text field undoes the newest one, also from inside a dialog.
 */
export function MoneyHolds() {
  const holds = useMoneyHolds();
  useEffect(() => {
    if (!holds.some((h) => h.state === "held")) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (undoNewestMoney()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [holds]);
  if (!holds.length) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-1 z-50 flex flex-col items-center gap-2">
      {holds.map((h) => (
        <HoldLine key={h.key} h={h} />
      ))}
    </div>
  );
}

function HoldLine({ h }: { h: MoneyHold }) {
  const left = useSecondsLeft(h.until);
  return (
    <div className="pointer-events-auto flex min-h-12 max-w-full flex-wrap items-center gap-x-4 rounded-2xl border border-border bg-background px-5 py-2 text-base shadow-lg">
      {/* Announced once per state: the countdown's number is hidden from the screen reader. */}
      <p role="status" aria-live="polite" className="m-0">
        {h.state === "held" && (
          <>
            <span className="sr-only">{h.label} in 10 seconds.</span>
            <span aria-hidden="true">
              {h.label} in {left} s
            </span>
          </>
        )}
        {h.state === "sending" && <span className="text-muted-foreground">{h.sendingLabel}</span>}
        {h.state === "failed" && <span className="text-destructive">{h.stale ? "Not sent: held too long." : `${h.failedLabel}: ${h.error}`}</span>}
      </p>
      {h.state === "held" && (
        <TextButton aria-keyshortcuts="Control+Z Meta+Z" onClick={() => undoMoney(h.key)}>
          Undo
        </TextButton>
      )}
      {h.state === "failed" && (
        <>
          {h.reread ? <TextButton onClick={() => rereadMoney(h.key)}>Read it again</TextButton> : <TextButton onClick={() => retryMoney(h.key)}>{h.stale ? "Send it again" : "Try again"}</TextButton>}
          <TextButton onClick={() => dismissMoney(h.key)}>Close</TextButton>
        </>
      )}
    </div>
  );
}
