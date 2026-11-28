import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { actionFailed, type Outcome } from "./api";

/**
 * An action that is final once sent (dismissing a proposal, marking work as fixed) is held back for
 * a few seconds with an Undo, then sent: when the time is up, when another one is held, when the
 * component goes (the panel is left) or the page is left (with `keepalive`). One at a time.
 *
 *   held → sending → done        (no Undo once sent; the item stays as "sending" until `run` settles)
 *               ↘ failed          (`error` says why; the item is back as it was)
 *   held → dropped                (`stillOffered` says no at send time: dropped, and said so)
 */
export const UNDO_MS = 6000;

export type HeldRun = (opts: { keepalive: boolean }) => Promise<unknown>;
type Held<K> = { key: K; timer: number; run: HeldRun; stillOffered?: () => boolean; onDone?: () => void; dropped?: string; failed?: Outcome };

/** Changes to a playbook hold their Undo longer: the page is read before deciding. */
export const PLAYBOOK_UNDO_MS = 10_000;

export function useHeldAction<K = string>(ms: number = UNDO_MS) {
  const held = useRef<Held<K> | null>(null);
  const [heldKey, setHeldKey] = useState<K | null>(null);
  const [sending, setSending] = useState<ReadonlySet<K>>(new Set());
  const [errors, setErrors] = useState<ReadonlyMap<K, string>>(new Map());

  const flush = useCallback((keepalive = false) => {
    const h = held.current;
    if (!h) return;
    window.clearTimeout(h.timer);
    held.current = null;
    setHeldKey((cur) => (cur === h.key ? null : cur));
    // The work may have moved on meanwhile (blocked, finished elsewhere): then nothing is sent.
    if (h.stillOffered && !h.stillOffered()) {
      if (h.dropped) toast(h.dropped);
      return;
    }
    setSending((s) => new Set(s).add(h.key));
    void h
      .run({ keepalive })
      .then(
        () => h.onDone?.(),
        (e: unknown) => {
          // Said once, where the person acted (the caller shows `error(key)`): a sentence, never the
          // exception's text.
          setErrors((m) => new Map(m).set(h.key, actionFailed(e, h.failed)));
        },
      )
      .finally(() =>
        setSending((s) => {
          const next = new Set(s);
          next.delete(h.key);
          return next;
        }),
      );
  }, []);

  const hold = (key: K, run: HeldRun, opts: { stillOffered?: () => boolean; onDone?: () => void; dropped?: string; failed?: Outcome } = {}) => {
    if (held.current?.key === key || sending.has(key)) return;
    flush();
    setErrors((m) => {
      if (!m.has(key)) return m;
      const next = new Map(m);
      next.delete(key);
      return next;
    });
    held.current = { key, run, ...opts, timer: window.setTimeout(() => flush(), ms) };
    setHeldKey(key);
  };

  const undo = () => {
    if (!held.current) return;
    window.clearTimeout(held.current.timer);
    held.current = null;
    setHeldKey(null);
  };

  useEffect(() => {
    const leave = () => flush(true);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      flush();
    };
  }, [flush]);

  return {
    heldKey,
    isHeld: (key: K) => heldKey === key,
    isSending: (key: K) => sending.has(key),
    error: (key: K) => errors.get(key) ?? null,
    hold,
    undo,
  };
}
