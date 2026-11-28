import { WifiOffIcon } from "@stayfix/ui/compound/icon";

import { useEffect, useSyncExternalStore } from "react";

import { clock } from "@/lib/format";
import { useServerLine } from "@/lib/reach";

/**
 * How many screens say "Can't reach the server." in their body now: while one does, its body
 * is the message and the shell's line is not said as well. One message at a time.
 */
let bodies = 0;
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((w) => w());
const useBodiesSay = () =>
  useSyncExternalStore(
    (w) => (watchers.add(w), () => void watchers.delete(w)),
    () => bodies > 0,
  );

/** The shell's line, when it is shown: no body says it already. Panels with data say their own otherwise. */
export function useShellLine() {
  const line = useServerLine();
  return useBodiesSay() ? null : line;
}

/**
 * What is on screen could not be refreshed (the server or the live stream is failing): it
 * stays, with this one line on top, until the server answers and the data was fetched again. A line,
 * not a box.
 */
export function StaleNote({ since, className }: { since: number; className?: string }) {
  return (
    <div role="status" className={className ?? "mx-10 mb-4 flex items-start gap-3 text-base leading-6 text-warning"}>
      <WifiOffIcon />
      <span>Not updated since {clock(new Date(since).toISOString())}. Trying again…</span>
    </div>
  );
}

/**
 * A screen with nothing to show yet could not be read: said in plain words, and it keeps
 * trying by itself (the query's retry with a backoff); "Try again" asks at once. `server`: the whole
 * server cannot be reached ("Can't reach the server."); else only this read failed ("This did not
 * load."). When it answers, the screen fills. A 404 is not this: it keeps its own state.
 */
export function CantReach({ onRetry, server, className }: { onRetry: () => void; server: boolean; className?: string }) {
  useEffect(() => {
    bodies++;
    changed();
    return () => {
      bodies--;
      changed();
    };
  }, []);
  return (
    <div role="status" className={className ?? "flex flex-col items-start gap-2 pt-24 pb-10"}>
      <span className="text-lg leading-tight font-bold tracking-[-0.02em]">{server ? "Can't reach the server." : "This did not load."} Trying again…</span>
      <button type="button" onClick={onRetry} className="min-h-11 cursor-pointer text-base font-medium text-foreground underline underline-offset-2">
        Try again
      </button>
    </div>
  );
}

/**
 * The console's one line when the server or the live stream is down: at the top of the
 * shell's first panel, once for every screen. A panel says its own only when its own read fails while
 * the rest is fine.
 */
export function ShellLine() {
  const line = useShellLine();
  if (!line) return null;
  return <StaleNote since={line.since} className="flex shrink-0 items-start gap-3 px-10 pt-6 text-base leading-6 text-warning" />;
}
