/**
 * Runs `work` on a clock set to `when` (and running on from there), then puts the real clock back: every
 * `new Date()` and `Date.now()` in the services, the ORM and the reactions it settles reads that day.
 * Only for the seed: while it runs (a second or so, also in a demo reset) the whole process reads that
 * day, the sweepers too; nothing it writes is due in the window.
 */
export async function onDay<T>(when: Date, work: () => Promise<T>): Promise<T> {
  const Real = Date;
  const offset = when.getTime() - Real.now();
  class Shifted extends Real {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [Real.now() + offset]) as [number]));
    }
    static override now() {
      return Real.now() + offset;
    }
    // A date made before the window is still a date (`v instanceof Date` in the ORM and the pg driver).
    static override [Symbol.hasInstance](v: unknown) {
      return v instanceof Real;
    }
  }
  globalThis.Date = Shifted as unknown as DateConstructor;
  try {
    return await work();
  } finally {
    globalThis.Date = Real;
  }
}
