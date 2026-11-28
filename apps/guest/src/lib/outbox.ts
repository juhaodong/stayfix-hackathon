import type { GuestChip, GuestSnapshot, Message } from "@stayfix/contracts";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { API_URL, api, guestHeaders } from "./api";
import type { PendingPhoto } from "./photo";

/**
 * Messages the guest sent while Fixie was still answering. They live here, above the
 * routes, and go out one by one from the root layout whatever screen is open; they survive a reload
 * of the tab (session storage, per conversation) and carry on when the app loads again.
 *
 * Sent at most once: before the first try the newest stored message's time (server clock) is kept
 * as `after`, and saved before the request leaves. Any later try — "Tap to try again", or a reload
 * while a request was out — first reads the thread: a guest message stored after `after` with the
 * same text and number of photos is this one, which reached the server although its confirmation
 * (`data-guest-stored`) did not come back. Then it is marked stored, not sent again.
 */
export type OutboxItem = {
  id: string;
  text: string;
  photos: PendingPhoto[];
  /** waiting: in line; sending: the request is out; failed: it did not go; stored: the server has it. */
  state: "waiting" | "sending" | "failed" | "stored";
  storedId?: string;
  /** The newest stored message's time when the first try started (null: the thread was empty). */
  after?: string | null;
  /**
   * Tried before the thread was read: where to look is decided by the first snapshot read
   * after it (`settleAfter`), never guessed; until then no stored message is taken for it.
   */
  afterPending?: boolean;
  /** The quick reply it was tapped as: sent again with it; the api checks it is still offered. */
  chip?: GuestChip;
  /** The offered reply it was tapped as (its action id): sent again with it. */
  reply?: string;
};

/**
 * An answer on its way that no stream of this screen carries: the api read the guest's
 * message with others, and the round of message `roundOf` answers them all; or a queued message was
 * stored and its stream goes on in the background. "Thinking…" shows until an answer newer than that
 * message is stored (or a person took over, or 2 minutes passed).
 */
export type Awaiting = { roundOf: string; since: number };
/** How a round ended, as the api says on the stream of a message it read. */
export type RoundEnd = "answered" | "handed_over" | "no_answer";
/** `noAnswer`: a round that read this screen's message ended without an answer: its apology is shown. */
type Box = { items: OutboxItem[]; chatBusy: boolean; sending: boolean; awaiting: Awaiting | null; noAnswer: boolean };
const EMPTY: Box = { items: [], chatBusy: false, sending: false, awaiting: null, noAnswer: false };
/** Longer than a turn may take (the api's 90 s timeout): then nothing is shown as coming. */
export const AWAIT_MS = 120_000;
/** A message that answers the guest: not theirs, not a status update a rule posted, not a StayFix line. */
export const answers = (m: Pick<Message, "role" | "kind">) => m.role !== "guest" && m.role !== "system" && m.kind !== "update";
/** That round's own answer: Fixie's reply written by the round (`round`), or a colleague's message after the round began. */
export const answersRound = (m: Pick<Message, "role" | "kind" | "round" | "createdAt">, roundOf: string, roundAt?: string) =>
  answers(m) && (m.round === roundOf || (m.role === "staff" && !!roundAt && m.createdAt > roundAt));
const boxes = new Map<string, Box>();
const listeners = new Set<() => void>();
const key = (conv: string) => `stayfix.outbox.${conv}`;

function box(conv: string): Box {
  let b = boxes.get(conv);
  if (!b) {
    let items: OutboxItem[] = [];
    try {
      items = (JSON.parse(sessionStorage.getItem(key(conv)) ?? "[]") as OutboxItem[])
        .filter((i) => i.state !== "stored")
        // A request that was out when the tab went away: tried again, after the check above.
        .map((i) => (i.state === "sending" ? { ...i, state: "waiting" as const } : i));
    } catch {
      // storage blocked or unreadable: start empty
    }
    b = { items, chatBusy: false, sending: false, awaiting: null, noAnswer: false };
    boxes.set(conv, b);
  }
  return b;
}

function update(conv: string, change: (b: Box) => Box) {
  const next = change(box(conv));
  boxes.set(conv, next);
  const open = next.items.filter((i) => i.state !== "stored");
  try {
    sessionStorage.setItem(key(conv), JSON.stringify(open));
  } catch {
    // Too big with photos (session storage holds a few MB): keep the words at least.
    try {
      sessionStorage.setItem(key(conv), JSON.stringify(open.map((i) => ({ ...i, photos: [] }))));
    } catch {
      // storage blocked: the queue lives as long as the page
    }
  }
  for (const l of listeners) l();
  void pump(conv);
}

const setItem = (conv: string, id: string, patch: Partial<OutboxItem>) =>
  update(conv, (b) => ({ ...b, items: b.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));

export const outbox = {
  /** `chip`: the quick reply it was tapped as; it goes with the message, and the api decides what it counts for. */
  enqueue(conv: string, text: string, photos: PendingPhoto[], chip?: GuestChip, reply?: string) {
    const id = `out-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    update(conv, (b) => ({ ...b, noAnswer: false, items: [...b.items, { id, text, photos, state: "waiting", ...(chip ? { chip } : {}), ...(reply ? { reply } : {}) }] }));
  },
  retry(conv: string, id: string) {
    setItem(conv, id, { state: "waiting" });
  },
  /**
   * A message the chat screen's own turn could not deliver: no stored copy came back. It
   * joins the line as not sent ("Not sent. Tap to try again."), and a tap sends it through `send`
   * below, with its check: `after` is the newest stored message's time before it was tried (null:
   * nothing was known yet), so a copy that reached the server is found and never sent twice.
   */
  adopt(conv: string, text: string, photos: PendingPhoto[], after: string | null | "pending", chip?: GuestChip, reply?: string) {
    const id = `out-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const where = after === "pending" ? { afterPending: true } : { after };
    update(conv, (b) => ({ ...b, items: [...b.items, { id, text, photos, state: "failed", ...where, ...(chip ? { chip } : {}), ...(reply ? { reply } : {}) }] }));
  },
  /**
   * The thread was read for the first time: a message tried before that is looked for after the newest
   * message in it. A copy that reached the server would then be sent once more (a repeat, at worst);
   * an earlier message with the same words is never taken for it (it is never lost).
   */
  settleAfter(conv: string, newestStored: string | null) {
    if (!box(conv).items.some((i) => i.afterPending)) return;
    update(conv, (b) => ({ ...b, items: b.items.map((i) => (i.afterPending ? { ...i, afterPending: undefined, after: newestStored } : i)) }));
  },
  /**
   * The conversation is gone and the session started a new one (a 404, a reset): what was not
   * stored moves there as not sent, for the guest to send again with a tap. Anything in the
   * new, empty conversation is after it (`after` null).
   */
  move(from: string, to: string) {
    if (from === to) return;
    const open = box(from).items.filter((i) => i.state !== "stored");
    if (!open.length) return;
    update(from, (b) => ({ ...b, items: [] }));
    update(to, (b) => ({ ...b, items: [...b.items, ...open.map((i) => ({ ...i, state: "failed" as const, after: null, storedId: undefined }))] }));
  },
  /** The chat screen's own turn (useChat) is streaming: the next message waits for it. */
  setChatBusy(conv: string, chatBusy: boolean) {
    if (box(conv).chatBusy !== chatBusy) update(conv, (b) => ({ ...b, chatBusy }));
  },
  /**
   * The thread as stored, on screen: a queued message whose stored copy is there is done. Its copy is
   * known by the id the server sent back, or, when that answer was lost, by the same check as before
   * a retry (a guest message stored after `after`, same text and photos): it is never shown twice.
   */
  /** The round of `roundOf` answers what this screen sent (data-answered-with, or a queued message stored). */
  awaitRound(conv: string, roundOf: string) {
    const since = Date.now();
    update(conv, (b) => ({ ...b, awaiting: { roundOf, since }, noAnswer: false }));
    // A real timer: "Thinking…" never outlives a turn's time limit, whatever else happens.
    setTimeout(() => {
      if (box(conv).awaiting?.since === since) update(conv, (b) => ({ ...b, awaiting: null }));
    }, AWAIT_MS);
  },
  /**
   * The stream of a message read by another round says how that round ended: answered (wait for
   * its stored answer, if not on screen yet), handed over (nothing more comes), or no answer (its apology).
   */
  roundEnded(conv: string, roundOf: string, ended: RoundEnd) {
    if (ended === "answered") return outbox.awaitRound(conv, roundOf);
    update(conv, (b) => ({ ...b, awaiting: null, noAnswer: ended === "no_answer" }));
  },
  /** A new message from this screen: an earlier apology is old news. */
  clearNoAnswer(conv: string) {
    if (box(conv).noAnswer) update(conv, (b) => ({ ...b, noAnswer: false }));
  },
  /** The round of `roundOf` ended (answered, or with an apology or a hand-over): nothing more is coming for it. */
  settled(conv: string, roundOf: string) {
    if (box(conv).awaiting?.roundOf === roundOf) update(conv, (b) => ({ ...b, awaiting: null }));
  },
  reconcile(conv: string, stored: Pick<Message, "id" | "role" | "text" | "createdAt" | "attachments">[]) {
    // An answer newer than the message whose round answers is stored: nothing is awaited any more.
    const waited = box(conv).awaiting;
    const from = waited && stored.find((m) => m.id === waited.roundOf);
    // That round's own answer (not an answer stored after the message, which may be the round before's).
    if (waited && stored.some((m) => answersRound(m, waited.roundOf, from?.createdAt))) update(conv, (b) => ({ ...b, awaiting: null }));
    const ids = new Set(stored.map((m) => m.id));
    const taken = new Set(box(conv).items.flatMap((i) => (i.storedId ? [i.storedId] : [])));
    const copyOf = (i: OutboxItem) => {
      const after = i.after;
      if (after === undefined || i.afterPending || i.storedId) return undefined;
      return stored.find((m) => !taken.has(m.id) && m.role === "guest" && (after === null || m.createdAt > after) && m.text === i.text && m.attachments.length === i.photos.length);
    };
    const b = box(conv);
    if (!b.items.some((i) => (i.storedId && ids.has(i.storedId)) || copyOf(i))) return;
    update(conv, (x) => ({ ...x, items: x.items.filter((i) => !(i.storedId && ids.has(i.storedId)) && !copyOf(i)) }));
  },
  /** What is queued now (a read, for tests and the chat's own checks). */
  items: (conv: string) => box(conv).items,
  /** Anything still to go or going (a failed one does not hold the line). */
  active: (conv: string) => box(conv).items.some((i) => i.state === "waiting" || i.state === "sending"),
};

export function useOutbox(conv: string): Box {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => boxes.get(conv) ?? box(conv),
    () => EMPTY,
  );
}

/** Mounted once in the root layout: sends what waits, on any screen, and after a reload. */
export function useOutboxRunner(conv: string | null) {
  const last = useRef(conv);
  useEffect(() => {
    // A new conversation for this session: what the old one did not store goes along, not sent.
    if (conv && last.current && last.current !== conv) outbox.move(last.current, conv);
    if (conv) last.current = conv;
    if (conv) void pump(conv);
  }, [conv]);
}

const newest = (snap: GuestSnapshot) => snap.messages.reduce<string | null>((max, m) => (!max || m.createdAt > max ? m.createdAt : max), null);

async function pump(conv: string): Promise<void> {
  const b = box(conv);
  if (b.sending || b.chatBusy) return;
  const next = b.items.find((i) => i.state === "waiting");
  if (!next) return;
  boxes.set(conv, { ...b, sending: true });
  for (const l of listeners) l();
  try {
    await send(conv, next);
  } finally {
    boxes.set(conv, { ...box(conv), sending: false });
    for (const l of listeners) l();
    void pump(conv);
  }
}

async function send(conv: string, queued: OutboxItem): Promise<void> {
  let item = queued;
  let snap: GuestSnapshot;
  try {
    snap = await api<GuestSnapshot>(`/stream/conversations/${conv}/guest-snapshot`);
  } catch {
    setItem(conv, item.id, { state: "failed" });
    return;
  }
  // Tried before any thread was read: decided now, from this read (see `settleAfter`).
  if (item.afterPending) item = { ...item, afterPending: undefined, after: newest(snap) };
  const before = item.after;
  if (before !== undefined && !item.afterPending) {
    // Tried before: did it reach the server?
    const same = snap.messages.find((m) => m.role === "guest" && (before === null || m.createdAt > before) && m.text === item.text && m.attachments.length === item.photos.length);
    if (same) {
      setItem(conv, item.id, { state: "stored", storedId: same.id });
      return;
    }
  }
  // Saved before the request leaves, so a reload mid-request knows where to look.
  const after = item.after !== undefined ? item.after : newest(snap);
  setItem(conv, item.id, { state: "sending", after, afterPending: undefined });

  let storedId: string | null = null;
  let namedRound = false;
  try {
    const res = await fetch(`${API_URL}/conversations/${conv}/chat`, {
      method: "POST",
      // The same key on every try of this message. The chat endpoint is a stream, which the
      // api's idempotency interceptor does not replay: the stored-copy check above is what keeps a
      // message from going twice.
      headers: { "content-type": "application/json", "idempotency-key": item.id, ...guestHeaders() },
      body: JSON.stringify({
        id: conv,
        trigger: "submit-message",
        messages: [
          {
            id: item.id,
            role: "user",
            ...(item.chip || item.reply ? { metadata: { ...(item.chip ? { chip: item.chip } : {}), ...(item.reply ? { reply: item.reply } : {}) } } : {}),
            parts: [...(item.text ? [{ type: "text", text: item.text }] : []), ...item.photos.map((p) => ({ type: "file", mediaType: p.mediaType, url: p.url }))],
          },
        ],
      }),
    });
    if (!res.ok || !res.body) throw new Error(String(res.status));
    // Once the server has stored it, the next message may go: the api reads the guest's
    // waiting messages together and answers once, in order, so a burst is one answer. The reply
    // reaches the screen as a stored message on the conversation's stream; this stream is read to its
    // end in the background (a request cut short would cut the reply).
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    const stored = new Promise<void>((resolve) => {
      void (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            rest += value;
            const lines = rest.split("\n");
            rest = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              try {
                const chunk = JSON.parse(line.slice(6)) as { type?: string; data?: { messageId?: string; roundOf?: string; ended?: RoundEnd } };
                if (chunk.type === "data-guest-stored" && chunk.data?.messageId && !storedId) {
                  storedId = chunk.data.messageId;
                  setItem(conv, item.id, { state: "stored", storedId });
                  // Its answer is on its way (this round's or another's): "Thinking…" until it is stored.
                  outbox.awaitRound(conv, storedId);
                  resolve();
                }
                if (chunk.type === "data-answered-with" && chunk.data?.roundOf) {
                  namedRound = true;
                  outbox.roundEnded(conv, chunk.data.roundOf, chunk.data.ended ?? "answered");
                }
                // A hand-over: a person answers now, nothing more comes from this round.
                if (chunk.type === "data-handoff" && storedId) outbox.settled(conv, storedId);
              } catch {
                // not JSON ([DONE]): skip
              }
            }
          }
        } catch {
          // The reply broke off: the stored copy (if any) is what counts.
        }
        // Ended without naming another round (an answer, a hand-over, an error): nothing more comes for it.
        if (storedId && !namedRound) outbox.settled(conv, storedId);
        resolve();
      })();
    });
    await stored;
  } catch {
    // Stored already: the reply broke off, the message is in. Otherwise it did not go (as far as we know).
    if (!storedId) setItem(conv, item.id, { state: "failed" });
    return;
  }
  if (!storedId) setItem(conv, item.id, { state: "failed" });
}
