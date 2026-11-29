import { localInstant } from "./domain/stays.js";

const LOCAL = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/;
const WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * A `Date` whose "now" (`new Date()`, `Date.now()`) is `offset()` ms away from `Real`'s; a date made
 * from a value is the same date. `instanceof Date` holds for dates made before or after it.
 */
export function shiftedDate(Real: DateConstructor, offset: () => number): DateConstructor {
  class Shifted extends Real {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [Real.now() + offset()]) as [number]));
    }
    static override now() {
      return Real.now() + offset();
    }
    static override [Symbol.hasInstance](v: unknown) {
      return v instanceof Real;
    }
  }
  return Shifted as unknown as DateConstructor;
}

/** `STAYFIX_CLOCK` as an instant: an ISO time with `Z` or an offset as written, a local one (`2026-11-28T09:55`) in `timeZone`. */
export function parseClock(value: string, timeZone: string): Date {
  const v = value.trim();
  const local = LOCAL.exec(v);
  const at = local ? new Date(localInstant(local[1]!, local[2]!, timeZone).getTime() + Number(local[3] ?? 0) * 1000) : WITH_ZONE.test(v) ? new Date(v) : null;
  if (!at || Number.isNaN(at.getTime())) throw new Error(`STAYFIX_CLOCK must be an ISO time like 2026-11-28T09:55 or 2026-11-28T09:55+01:00, not "${value}"`);
  return at;
}

/**
 * From now on the whole process reads `at` as now, running on in real time: every `new Date()` and
 * `Date.now()` in the services, reactions, timers' callbacks, the ORM and the agents. Returns the undo.
 */
export function startClockAt(at: Date): () => void {
  const Real = globalThis.Date;
  const offset = at.getTime() - Real.now();
  globalThis.Date = shiftedDate(Real, () => offset);
  return () => {
    globalThis.Date = Real;
  };
}
