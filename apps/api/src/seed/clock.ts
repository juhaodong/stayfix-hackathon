import { shiftedDate } from "../clock.js";

/**
 * Runs `work` on a clock set to `when` (and running on from there), then puts back the clock it found (the real one, or STAYFIX_CLOCK's): every
 * `new Date()` and `Date.now()` in the services, the ORM and the reactions it settles reads that day.
 * Only for the seed: while it runs (a second or so, also in a demo reset) the whole process reads that
 * day, the sweepers too; nothing it writes is due in the window.
 */
export async function onDay<T>(when: Date, work: () => Promise<T>): Promise<T> {
  const Real = globalThis.Date;
  const offset = when.getTime() - Real.now();
  globalThis.Date = shiftedDate(Real, () => offset);
  try {
    return await work();
  } finally {
    globalThis.Date = Real;
  }
}
