import { useChat } from "@ai-sdk/react";
import type { GuestCaseView, GuestChip, GuestPresence, GuestSnapshot, GuestStreamEvent, GuestMessage as Message } from "@stayfix/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API_URL, api, ApiError, guestHeaders, withGuestToken } from "./api";
import { outbox, type RoundEnd } from "./outbox";
import { retryingRead, type ReadResult } from "./retry";
import { setLanguage, t } from "./i18n";
import type { PendingPhoto } from "./photo";
import { streamMissed } from "./stream-health";

type ChatData =
  | { type: "data-guest-stored"; data: { messageId: string } }
  | { type: "data-answered-with"; data: { roundOf: string; ended?: RoundEnd } }
  | { type: "data-agent-stored"; data: { messageId: string } }
  | { type: "data-handoff"; data: { mode: string } }
  | { type: "data-activity"; data: { label: string } }
  /** The reply in flight is dropped: a danger came in, its safety messages arrive on the stream. */
  | { type: "data-drop-reply"; data: Record<string, never> };

/** How often a shown page reads the conversation again besides its stream. */
const RECHECK_MS = 30_000;

type PresenceNote = { at: string; text: string; who: string | null; joined: boolean };

/**
 * A note's time is when this app heard of it, which can be the same millisecond as, or later than,
 * the message that brought the colleague in (writing to the guest makes them a member, and the
 * presence is read and sent after the message is stored). "Lena joined" belongs before Lena's first
 * message since she came in: a joined note moves to just before her first visible message
 * after her last "left" note, unless it is already earlier.
 */
function placeNotes(notes: PresenceNote[], thread: Message[]): { at: string; text: string }[] {
  const firstName = (m: Message) => m.author?.name.split(" ")[0] ?? null;
  return notes.map((n) => {
    if (!n.joined || !n.who) return { at: n.at, text: n.text };
    const since = notes.filter((x) => x.who === n.who && !x.joined && x.at < n.at).at(-1)?.at ?? "";
    const first = thread.find((m) => m.role === "staff" && !m.internal && firstName(m) === n.who && m.createdAt > since);
    const at = first && first.createdAt <= n.at ? new Date(Date.parse(first.createdAt) - 1).toISOString() : n.at;
    return { at, text: n.text };
  });
}

/**
 * One conversation as the guest sees it. Two sources, one list:
 * - stored messages: snapshot on (re)connect + the guest stream (staff replies, follow-ups);
 * - the turn in flight: useChat's streaming reply, dropped once its stored copy arrives.
 */

export function useGuestConversation(conversationId: string) {
  const qc = useQueryClient();
  const [stored, setStored] = useState<Map<string, Message>>(new Map());
  const storedMap = useRef(stored);
  storedMap.current = stored;
  /** Set while a stream is open: reopens it when a snapshot shows it missed messages. */
  const reopenStream = useRef<(() => void) | null>(null);
  const [caseView, setCaseView] = useState<GuestCaseView | null>(null);
  const [handedOff, setHandedOff] = useState(false);
  /** What the concierge is doing right now ("Checking your apartment…"), from the server. */
  const [activity, setActivity] = useState<string | null>(null);
  const [presence, setPresence] = useState<GuestPresence>({ mode: "agent", staffName: null, people: [], asked: [] });
  // Fixie writing an answer asked in the group by a colleague: shown until it arrives (90 s at most).
  const [fixieTyping, setFixieTyping] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const typing = (on: boolean) => {
    clearTimeout(typingTimer.current);
    setFixieTyping(on);
    if (on) typingTimer.current = setTimeout(() => setFixieTyping(false), 90_000);
  };
  const presenceRef = useRef(presence);
  /** Presence changes seen live, to show "Lena joined" in the thread (`who`: the colleague it is about). */
  const [notesSeen, setNotesSeen] = useState<PresenceNote[]>([]);
  /** The stream is open, and the last snapshot read succeeded: together, the page is current. */
  const [streamOpen, setStreamOpen] = useState(true);
  const [snapOk, setSnapOk] = useState(true);
  const online = streamOpen && snapOk;
  /** The first snapshot is in: until then an empty thread is not "nothing said yet". */
  const [loaded, setLoaded] = useState(false);
  /** When the page was last known to be current: the last snapshot or stream event, or the moment the stream went down. */
  const fresh = useRef(Date.now());
  /** Not current for longer than a moment: the page says it may be out of date. */
  const [offlineLong, setOfflineLong] = useState(false);
  const loader = useRef<ReturnType<typeof retryingRead> | null>(null);
  /** useChat message id → stored message id */
  const storedIdOf = useRef(new Map<string, string>());
  /** Replies the api dropped: never shown. */
  const dropped = useRef(new Set<string>());

  /** Bumped on every streamed case update, so a slower snapshot can't overwrite a newer one. */
  const caseSeq = useRef(0);

  /**
   * The conversation as stored now: "ok", "gone" (a 404: the conversation no longer exists, as after a
   * demo reset: a new session) or "failed" (tried again by itself, `retryingRead`).
   */
  const readSnapshot = useCallback(async (): Promise<ReadResult> => {
    const seq = caseSeq.current;
    let snap: GuestSnapshot;
    try {
      snap = await api<GuestSnapshot>(`/stream/conversations/${conversationId}/guest-snapshot`);
    } catch (e) {
      return e instanceof ApiError && e.status === 404 ? "gone" : "failed";
    }
    fresh.current = Date.now();
    // Messages the open stream should have carried a while ago and did not: it is attached to a server
    // that no longer sees what happens (an older deploy). A new stream reaches the current one.
    if (streamMissed(snap.messages, storedMap.current, Date.now())) reopenStream.current?.();
    setLoaded(true);
    // A message tried before the thread was read is looked for after the newest one in it.
    outbox.settleAfter(conversationId, snap.messages.reduce<string | null>((max, m) => (!max || m.createdAt > max ? m.createdAt : max), null));
    // Merge, never replace: a message streamed while the snapshot was in flight must stay.
    setStored((prev) => {
      const next = new Map(prev);
      for (const m of snap.messages) next.set(m.id, m);
      return next;
    });
    if (caseSeq.current === seq) setCaseView(snap.case);
    if (snap.language) setLanguage(snap.language);
    setPresence(snap.presence);
    presenceRef.current = snap.presence;
    return "ok";
  }, [conversationId]);

  /**
   * The conversation's stream. The browser reconnects a dropped stream by itself but gives up after an
   * HTTP error (a 5xx): then a new one is opened, waiting longer each time (1 s, 2 s, 4 s … 30 s). Back
   * online only once what was missed is fetched again, so the "Not updated since" line goes with
   * current data under it.
   */
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wait = 1000;
    let stopped = false;
    let open = false;
    // The snapshot keeps trying by itself until it succeeds. A 404 asks the session again: a new
    // conversation remounts this screen (what was not stored moves along, lib/outbox); a session that
    // still names this one means it is there after all, and the read goes on trying.
    const snapshot = retryingRead(readSnapshot, {
      ok: () => setSnapOk(true),
      failed: () => setSnapOk(false),
      gone: () => {
        setSnapOk(false);
        void qc
          .refetchQueries({ queryKey: ["guest-session"] })
          .catch(() => undefined)
          .then(() => {
            const now = qc.getQueriesData<{ conversationId?: string }>({ queryKey: ["guest-session"] }).find(([, d]) => d)?.[1];
            if (!now || now.conversationId === conversationId) snapshot.later();
          });
      },
    });
    loader.current = snapshot;
    snapshot.now();
    const connect = () => {
      es = new EventSource(withGuestToken(`${API_URL}/stream/conversations/${conversationId}`));
      es.onopen = () => {
        wait = 1000;
        open = true;
        setStreamOpen(true);
        // Catch up on whatever happened while we were away.
        snapshot.now();
      };
      es.onerror = () => {
        // The page was current until this moment.
        if (open) fresh.current = Date.now();
        open = false;
        setStreamOpen(false);
        if (stopped || es?.readyState !== EventSource.CLOSED) return;
        retry = setTimeout(connect, wait);
        wait = Math.min(wait * 2, 30_000);
      };
      es.onmessage = onEvent;
      reopenStream.current = () => {
        if (stopped || !open) return;
        es?.close();
        open = false;
        connect();
      };
    };
    const onEvent = (ev: MessageEvent) => {
      fresh.current = Date.now();
      const e = JSON.parse(ev.data) as GuestStreamEvent;
      if (e.type === "message") {
        setStored((prev) => new Map(prev).set(e.message.id, e.message));
        if (e.message.role === "agent") typing(false);
      } else if (e.type === "fixie_typing") typing(e.typing);
      else if (e.type === "presence") {
        // The room, as the guest sees it: who came in, who left, who answers now.
        const before = presenceRef.current;
        presenceRef.current = e.presence;
        setPresence(e.presence);
        const notes: Omit<PresenceNote, "at">[] = [
          ...e.presence.people.filter((p) => !before.people.includes(p)).map((p) => ({ text: t("presence.joined", { name: p }), who: p, joined: true })),
          ...before.people.filter((p) => !e.presence.people.includes(p)).map((p) => ({ text: t("presence.left", { name: p }), who: p, joined: false })),
          ...(before.mode !== "agent" && e.presence.mode === "agent" ? [{ text: t("presence.back"), who: null, joined: false }] : []),
        ];
        const at = Date.now();
        setNotesSeen((n) => [...n, ...notes.map((note, i) => ({ ...note, at: new Date(at + i).toISOString() }))]);
      } else if (e.type === "on_the_way") {
        caseSeq.current += 1;
        setCaseView((v) => (v && v.caseId === e.caseId ? { ...v, onTheWay: e.onTheWay } : v));
        // A snapshot in flight is now stale and is dropped: read the case again.
        snapshot.later();
      } else if (e.type === "language") {
        setLanguage(e.language);
      } else if (e.type === "reset" || e.type === "stay") {
        // Demo data was reset: this conversation is gone. A new session remounts the chat.
        void qc.invalidateQueries({ queryKey: ["guest-session"] });
      } else {
        caseSeq.current += 1;
        setCaseView(e.case);
      }
    };
    connect();
    // The page reads the conversation again now and then while it is shown: a stream that went quiet
    // without an error (see `reopenStream`) is found out within a minute.
    const recheck = setInterval(() => {
      if (document.visibilityState === "visible") snapshot.now();
    }, RECHECK_MS);
    return () => {
      clearInterval(recheck);
      reopenStream.current = null;
      stopped = true;
      snapshot.stop();
      clearTimeout(retry);
      es?.close();
    };
  }, [conversationId, readSnapshot, qc]);
  useEffect(() => {
    if (online) return setOfflineLong(false);
    const t = setTimeout(() => setOfflineLong(true), 5_000);
    return () => clearTimeout(t);
  }, [online]);

  // The screen's own message of this turn is stored: what the guest writes next may go now,
  // and the api reads it together with this one when it arrives before the reply starts.
  const [turnStored, setTurnStored] = useState(false);
  const transport = useMemo(() => new DefaultChatTransport({ api: `${API_URL}/conversations/${conversationId}/chat`, headers: () => guestHeaders() }), [conversationId]);
  const chat = useChat({
    id: conversationId,
    transport,
    onData: (part) => {
      const p = part as unknown as ChatData;
      const latest = (role: UIMessage["role"]) => [...chatRef.current].reverse().find((m) => m.role === role);
      if (p.type === "data-handoff") setHandedOff(true);
      // Read with other messages: another round answers. This stream ends empty.
      if (p.type === "data-answered-with") outbox.roundEnded(conversationId, p.data.roundOf, p.data.ended ?? "answered");
      if (p.type === "data-activity") setActivity(p.data.label);
      if (p.type === "data-guest-stored") {
        setTurnStored(true);
        const m = latest("user");
        if (m) storedIdOf.current.set(m.id, p.data.messageId);
      }
      if (p.type === "data-drop-reply") {
        const m = latest("assistant");
        if (m) dropped.current.add(m.id);
        setActivity(null);
      }
      if (p.type === "data-agent-stored") {
        const m = latest("assistant");
        if (m) storedIdOf.current.set(m.id, p.data.messageId);
      }
    },
  });
  const chatRef = useRef<UIMessage[]>([]);
  chatRef.current = chat.messages;

  const storedList = useMemo(() => [...stored.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [stored]);
  const presenceNotes = useMemo(() => placeNotes(notesSeen, storedList), [notesSeen, storedList]);
  const inFlight = chat.messages.filter((m) => {
    if (dropped.current.has(m.id)) return false;
    // A reply that ended with nothing in it (its message was answered in another round): gone.
    const last = chat.messages.at(-1) === m;
    if (m.role === "assistant" && !(last && (chat.status === "submitted" || chat.status === "streaming")) && !m.parts.some((p) => p.type === "text" || p.type === "file")) return false;
    const id = storedIdOf.current.get(m.id);
    if (id) return !stored.has(id);
    // Fallback if the stream broke before the id arrived: a stored guest message with the same text.
    if (m.role === "user") {
      const text = m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
      return !storedList.some((s) => s.role === "guest" && s.text === text);
    }
    return true;
  });

  /** The turn this screen sent last, as typed: moved to the outbox when it was not stored. */
  const lastTurn = useRef<{ text: string; photos: PendingPhoto[]; after: string | null | "pending"; chip?: GuestChip; reply?: string } | null>(null);
  const storedRef = useRef(storedList);
  storedRef.current = storedList;
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const send = useCallback(
    (text: string, photos: PendingPhoto[] = [], chip?: GuestChip, reply?: string) => {
      setActivity(null);
      setTurnStored(false);
      outbox.clearNoAnswer(conversationId);
      // The newest stored message before it is tried: where to look for its copy later (null: none known).
      const list = storedRef.current;
      // Not read yet: where to look for its copy is decided by the first read, not guessed.
      lastTurn.current = { text, photos, after: !loadedRef.current ? "pending" : list.length ? list[list.length - 1]!.createdAt : null, chip, reply };
      // A tapped quick reply carries its id: the api reads the answer, not the words.
      void chat.sendMessage({ text, files: photos.map((p) => ({ type: "file" as const, mediaType: p.mediaType, url: p.url })), ...(chip || reply ? { metadata: { ...(chip ? { chip } : {}), ...(reply ? { reply } : {}) } } : {}) });
    },
    [chat],
  );
  const busy = chat.status === "submitted" || chat.status === "streaming";
  // This screen's turn ended (an answer, an apology, a hand-over): messages read in its round wait no more.
  useEffect(() => {
    if (busy) return;
    const own = [...chat.messages].reverse().find((m) => m.role === "user");
    const id = own ? storedIdOf.current.get(own.id) : undefined;
    if (id) outbox.settled(conversationId, id);
  }, [busy, chat.messages, conversationId]);

  // An error belongs to its turn: once anything newer is stored, it's old news. The apology is only
  // for a turn whose message we have (Fixie could not answer it): a message that was not stored is not
  // in the thread at all; it goes to the outbox as not sent, on its own bubble, to be sent again
  // through the outbox with its check.
  const [errorAt, setErrorAt] = useState<string | null>(null);
  useEffect(() => {
    if (!chat.error) return setErrorAt(null);
    const mine = [...chatRef.current].reverse().find((m) => m.role === "user");
    const kept = mine && storedIdOf.current.has(mine.id);
    const turn = lastTurn.current;
    if (!kept && mine && turn) {
      lastTurn.current = null;
      chat.setMessages(chatRef.current.filter((m) => m.id !== mine.id && !(m.role === "assistant" && chatRef.current.indexOf(m) > chatRef.current.indexOf(mine))));
      chat.clearError();
      outbox.adopt(conversationId, turn.text, turn.photos, turn.after, turn.chip, turn.reply);
      return;
    }
    setErrorAt(new Date().toISOString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.error]);
  const showError = !!errorAt && !storedList.some((m) => m.createdAt > errorAt);

  return {
    fixieTyping,
    stored: storedList,
    inFlight,
    caseView,
    handedOff: handedOff && presence.mode !== "agent",
    presence,
    presenceNotes,
    online,
    loaded,
    /** "Try again": read the conversation now (the stream reconnects by itself). */
    retry: () => loader.current?.now(),
    /** What is on screen is from then and cannot be refreshed now: null while current. */
    staleSince: loaded && !online && offlineLong ? fresh.current : null,
    busy,
    turnStored,
    status: chat.status,
    activity: busy ? activity : null,
    waiting: chat.status === "submitted",
    error: showError,
    send,
  };
}
