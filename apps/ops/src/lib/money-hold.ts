import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * A refund or a move, held for a moment before it really goes. It belongs to the console, not
 * to the component that started it: the line above the panels ("€60 goes to Mei in 7 s · Undo") stays
 * wherever the person goes, and the timer here is the only thing that sends, once, when its time ends.
 * Leaving the panel, closing a dialog, going to another case sends nothing early. Closing or reloading
 * the tab before the time ends sends nothing at all: there is no request on `pagehide`, so the paper
 * is still a draft and the move never happened. A failure afterwards is said in the same line.
 */
export const MONEY_HOLD_MS = 10_000;
/** A timer that fires this late (the computer slept) sends nothing: "Not sent: held too long." */
export const MONEY_LATE_MS = 5_000;
/** "Sending…" that has no answer after this ends in the failure line. */
export const MONEY_SENDING_MS = 30_000;

export type MoneyHold = {
  key: string;
  /** "€60 goes to Mei" (the line adds "in 7 s"). */
  label: string;
  /** "Sending €60 to Mei…" */
  sendingLabel: string;
  /** "€60 to Mei was not sent" (the line adds why). */
  failedLabel: string;
  until: number;
  state: "held" | "sending" | "failed";
  error?: string;
  /** Not sent because the hold outlived its time (the computer slept): "Send it again" holds it anew. */
  stale?: boolean;
  /**
   * Refused because what it rests on changed meanwhile (the stay's refunds): sending the same
   * again would be refused again, so the line offers "Read it again" (`reread`), not "Try again".
   */
  reread?: boolean;
};

/** A failure that asks the person to read the paper again before they decide (409 with `reread`). */
export class RereadError extends Error {
  readonly reread = true;
}

type Args = { key: string; label: string; sendingLabel: string; failedLabel: string; run: () => Promise<unknown>; ms?: number; reread?: () => void };
type Entry = MoneyHold & { run: () => Promise<unknown>; timer: ReturnType<typeof setTimeout> | null; args: Args };

let entries: Entry[] = [];
let snapshot: readonly MoneyHold[] = [];
const listeners = new Set<() => void>();
const publish = () => {
  snapshot = entries.map(({ run: _run, timer: _timer, args: _args, ...h }) => h);
  listeners.forEach((l) => l());
};

/** Hold `run` for `ms`; then it runs once. Holding the same key again while it is held does nothing. */
export function holdMoney(h: Args, now = Date.now()) {
  if (entries.some((e) => e.key === h.key && e.state !== "failed")) return;
  entries = entries.filter((e) => e.key !== h.key);
  const ms = h.ms ?? MONEY_HOLD_MS;
  const entry: Entry = { key: h.key, label: h.label, sendingLabel: h.sendingLabel, failedLabel: h.failedLabel, run: h.run, until: now + ms, state: "held", timer: null, args: h };
  entry.timer = setTimeout(() => void send(h.key), ms);
  entries = [...entries, entry];
  publish();
}

async function send(key: string) {
  const e = entries.find((x) => x.key === key);
  if (!e || e.state !== "held") return;
  e.timer = null;
  // The timer fired long after its time (the computer slept): nothing is sent.
  if (Date.now() > e.until + MONEY_LATE_MS) {
    e.state = "failed";
    e.stale = true;
    e.error = "held too long";
    publish();
    return;
  }
  e.state = "sending";
  publish();
  let answered = false;
  const timeout = setTimeout(() => {
    if (answered || e.state !== "sending") return;
    e.state = "failed";
    e.error = "no answer in 30 seconds. It may still go through: check before you try again";
    publish();
  }, MONEY_SENDING_MS);
  try {
    await e.run();
    answered = true;
    entries = entries.filter((x) => x !== e);
  } catch (err) {
    answered = true;
    e.state = "failed";
    e.error = err instanceof Error ? err.message : String(err);
    e.reread = err instanceof RereadError && !!e.args.reread;
  }
  clearTimeout(timeout);
  publish();
}

/** "Try again" / "Send it again": the same action, held anew for its 10 seconds. */
export function retryMoney(key: string) {
  const e = entries.find((x) => x.key === key && x.state === "failed");
  if (!e) return;
  entries = entries.filter((x) => x !== e);
  holdMoney(e.args);
}

/** Undo the newest held one (the keyboard's way, also from inside a dialog). */
export function undoNewestMoney(): boolean {
  const e = [...entries].reverse().find((x) => x.state === "held");
  if (!e) return false;
  undoMoney(e.key);
  return true;
}

/** Undo: nothing is sent. */
export function undoMoney(key: string) {
  const e = entries.find((x) => x.key === key);
  if (!e || e.state !== "held") return;
  if (e.timer) clearTimeout(e.timer);
  entries = entries.filter((x) => x !== e);
  publish();
}

/** "Read it again": the paper it was about opens, and the line goes (the person decides anew there). */
export function rereadMoney(key: string) {
  const e = entries.find((x) => x.key === key && x.state === "failed" && x.reread);
  if (!e) return;
  entries = entries.filter((x) => x !== e);
  publish();
  e.args.reread?.();
}

/** Close a failure's line once it was read. */
export function dismissMoney(key: string) {
  entries = entries.filter((x) => !(x.key === key && x.state === "failed"));
  publish();
}

export function useMoneyHolds(): readonly MoneyHold[] {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => snapshot,
    () => snapshot,
  );
}

/** Whether `key` is held or being sent (a component hides its button meanwhile). */
export function useMoneyHeld(key: string): boolean {
  return useMoneyHolds().some((h) => h.key === key && h.state !== "failed");
}

/** Seconds left, ticking while anything is held. */
export function useSecondsLeft(until: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** What is held now (outside React). */
export const currentMoneyHolds = (): readonly MoneyHold[] => snapshot;

/** For tests: forget everything without sending. */
export function resetMoneyHolds() {
  for (const e of entries) if (e.timer) clearTimeout(e.timer);
  entries = [];
  publish();
}
