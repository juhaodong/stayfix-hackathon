/**
 * The last word on stopping: on SIGTERM or SIGINT the shutdown hooks run, and if anything
 * still holds the process after `ms` (a socket that does not close, a hook that hangs) it exits
 * anyway, with 1 so the log says it was not clean. `once`: the hooks' own listener stays in charge.
 * A container's stop (`docker stop`) kills after 10 s: this comes well before.
 */
export function exitWithin(ms: number, signals: NodeJS.Signals[] = ["SIGTERM", "SIGINT"]): void {
  for (const signal of signals) {
    process.once(signal, () => {
      setTimeout(() => {
        console.error(`Shutdown took longer than ${ms} ms after ${signal}: exiting now.`);
        process.exit(1);
      }, ms).unref();
    });
  }
}
