import { retryDelay } from "./api";

export type ReadResult = "ok" | "gone" | "failed";

/**
 * A read that keeps trying by itself: after a failed try it waits 2 s, 4 s, 8 s … 30 s and
 * tries again until it succeeds; "gone" (a 404: the conversation no longer exists) stops it. `now()`
 * tries at once (on reconnect, "Try again") and starts the backoff over. One try at a time.
 */
export function retryingRead(read: () => Promise<ReadResult>, on: { ok: () => void; gone: () => void; failed: () => void }, delay = retryDelay) {
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let busy = false;
  const go = async () => {
    clearTimeout(timer);
    if (stopped || busy) return;
    busy = true;
    const r = await read();
    busy = false;
    if (stopped) return;
    if (r === "ok") {
      attempt = 0;
      on.ok();
    } else if (r === "gone") on.gone();
    else {
      on.failed();
      timer = setTimeout(() => void go(), delay(attempt++));
    }
  };
  return {
    now: () => {
      attempt = 0;
      void go();
    },
    /** Try again on the backoff, as after a failure (a 404 whose session still names this conversation). */
    later: () => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(() => void go(), delay(attempt++));
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
