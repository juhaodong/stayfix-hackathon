import { STARTER_CHIPS, type GuestCaseView, type GuestChip, type GuestSession } from "@stayfix/contracts";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { Button } from "@stayfix/ui/core/components/ui/button";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowUpIcon, CameraIcon, CloseIcon } from "@stayfix/ui/compound/icon";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Bubble, LiveBubble, speakerOf, StoredBubble, Thinking } from "@/components/bubbles";
import { TalkButton, TalkLevel, TalkLine } from "@/components/hold-to-talk";
import { CallButton, CallRecord, CallScreen, callsIn } from "@/components/call-screen";
import { CaseStatus } from "@/components/case-status";
import { PinnedVisit, QuickReplies } from "@/components/visit";
import { NobodyHere } from "@/components/nobody-here";
import { OnTheWay } from "@/components/on-the-way";
import { CantReach, StaleLine } from "@/components/unreachable";
import { useReadFailure } from "@/lib/failing";
import { Thread, type ThreadHandle } from "@/components/thread";
import { shrinkPhoto, type PendingPhoto } from "@/lib/photo";
import { threadChannel } from "@/lib/channel";
import { sessionQuery } from "@/lib/session";
import type { ThreadItem } from "@/lib/thread-news";
import { answersRound, outbox, useOutbox } from "@/lib/outbox";
import { joinNames, t, tActivity, useT, type Key } from "@/lib/i18n";
import { callsQuery, useCall } from "@/lib/use-call";
import { useGuestConversation } from "@/lib/use-guest-conversation";
import { useHoldToTalk } from "@/lib/use-hold-to-talk";

export const Route = createFileRoute("/chat")({
  validateSearch: (s: Record<string, unknown>): { call?: 1 } => (s.call ? { call: 1 } : {}),
  component: ChatPage,
});

function ChatPage() {
  const { data: session, error, failureCount, failureReason, dataUpdatedAt, refetch } = useQuery(sessionQuery);
  const t = useT();
  const read = useReadFailure({ failureCount, failureReason, dataUpdatedAt });
  // We cannot connect and there is no stay yet: said plainly, and it keeps trying.
  if (!session && read.failing) return <CantReach onRetry={() => void refetch()} />;
  // Refused (a 4xx other than "nobody here"): a sentence from the dictionary, never the error's text.
  if (error && !session) return <p className="p-6 text-base text-muted-foreground">{t("reach.cantOpen")}</p>;
  if (session === null) return <NobodyHere />;
  if (!session) return <ChatSkeleton />;
  // Keyed by conversation: after a demo reset the new conversation starts with fresh state.
  return <Chat key={session.conversationId} session={session} />;
}

const MAX_PHOTOS = 3;
/** Quick replies that ask for news: offered until the guest used them once in this case. */
const ONCE_PER_CASE = new Set<GuestChip>(["how_long"]);
type Reply = { id: GuestChip; text: string };

/** A quick reply's words in the guest's language; the confirm answers as the api sends them. */
function labelOf(id: GuestChip, view: GuestCaseView | null): string {
  switch (id) {
    case "worked": return t("chip.worked");
    case "not_working": return t("chip.notWorking");
    case "person": return t("chip.person");
    case "how_long": return t("chip.howLong");
    case "confirm_yes": return view?.confirmReplies?.[0] ?? t("chip.yes");
    case "confirm_no": return view?.confirmReplies?.[1] ?? t("chip.no");
    case "start_hot_water": return t("starter.hotWater");
    case "start_cant_get_in": return t("starter.cantGetIn");
    case "start_wifi": return t("starter.wifi");
    case "start_not_clean": return t("starter.notClean");
  }
}

/**
 * Quick replies answer what the last visible message asks, never something nobody asked:
 * a colleague's message (a question, a move) gets none; the "is it fixed?" question its two answers
 * in its own terms (the api sends them); steps to try get "worked / not / a person"; waiting for
 * someone to come gets "how long / a person"; anything else none. The facts come from the api
 * (stage, `tryingSteps`, `confirmReplies`), never from reading the text.
 */
function quickReplies(view: GuestCaseView | null, lastSpeaker: string | null, personAsked: boolean): GuestChip[] {
  if (!view || view.stage === "fixed" || view.stage === "moved") return [];
  // The api says which it offers; without that, the same rule here.
  if (view.chips) return view.chips;
  if (view.stage === "confirm") return ["confirm_yes", "confirm_no"]; // open until answered
  if (lastSpeaker?.startsWith("staff:")) return [];
  const person: GuestChip[] = personAsked ? [] : ["person"];
  if (view.tryingSteps ?? (view.status === "triage" || view.status === "self_serve")) return ["worked", "not_working", ...person];
  if (view.stage === "visit") return ["how_long", ...person];
  return [];
}

function Chat({ session }: { session: GuestSession }) {
  const t = useT();
  const c = useGuestConversation(session.conversationId);
  const phone = useCall(session.conversationId);
  const { data: callsOn } = useQuery(callsQuery);
  // "Call" on the reservation page lands here with `?call=1`: the call starts once calls are known to work.
  const { call: callAsked } = Route.useSearch();
  const navigate = useNavigate({ from: "/chat" });
  const startCall = phone.start;
  useEffect(() => {
    if (!callAsked || !callsOn) return;
    startCall();
    void navigate({ search: {}, replace: true });
  }, [callAsked, callsOn, startCall, navigate]);
  const [draft, setDraft] = useState("");
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  /**
   * What the guest sent while Fixie was still answering: shown at once, sent one by one when
   * the answer is in, from the root layout (`lib/outbox`), so leaving this screen or reloading the
   * tab does not lose it.
   */
  const conv = session.conversationId;
  const box = useOutbox(conv);
  const queued = box.items.filter((i) => !(i.storedId && c.stored.some((m) => m.id === i.storedId)));
  const threadBox = useRef<ThreadHandle>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // The box grows with what is typed, up to six lines (max-h-40), then scrolls inside, so a long
  // message can be read back before it is sent. Measured, not `field-sizing`: Safari on the
  // phone does not have it. Measured again when the text changes, when the box's width changes (a
  // rotation, a resize) and when the font has loaded, so the height always fits the words.
  const fit = useCallback(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  // Hold to talk: the words go in the box when the guest lets go (after what is typed); they read them and send.
  const talk = useHoldToTalk((text, byKeyboard) => {
    setDraft((before) => (before.trim() ? `${before.trimEnd()} ${text}` : text));
    // A keyboard user goes on in the box; on a phone the keyboard stays closed so send is in reach.
    if (byKeyboard) requestAnimationFrame(() => field.current?.focus());
  }, draft);
  const talking = talk.state.phase !== "idle";
  // While held, the box shows what is typed and then the words as they are heard (read only); it stays in
  // place so a phone keyboard that is open does not close and move the bar under the finger.
  const shownText = talking && talk.state.text ? (draft.trim() ? `${draft.trimEnd()} ${talk.state.text}` : talk.state.text) : draft;
  useLayoutEffect(fit, [shownText, fit]);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        fit();
      }
    });
    watch.observe(el);
    void document.fonts?.ready.then(fit);
    return () => watch.disconnect();
  }, [fit]);
  const fileInput = useRef<HTMLInputElement>(null);
  const empty = c.stored.length === 0 && c.inFlight.length === 0 && queued.length === 0;
  // The thread in order; what the guest said since the last answer (Fixie's or a colleague's) is not
  // offered again as a quick reply. Earlier replies come back with the next answer.
  const thread = [...c.stored].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
  const visible = thread.filter((m) => !m.internal);
  const lastAnswer = thread.findLastIndex((m) => m.role !== "guest" && !m.internal);
  const said = new Set(thread.slice(lastAnswer + 1).filter((m) => m.role === "guest").map((m) => m.text.trim().toLowerCase()));
  // A message on its way counts too (it is stored a moment later).
  for (const m of c.inFlight) if (m.role === "user") for (const p of m.parts) if (p.type === "text" && p.text.trim()) said.add(p.text.trim().toLowerCase());
  for (const q of queued) if (q.text) said.add(q.text.toLowerCase());
  const shown = visible.map((m) => m.text);
  // Fixie's newest message (the reply on its way first): when it carries the status line, the strip leaves it out.
  const streaming = c.inFlight.findLast((m) => m.role === "assistant");
  // Until the reply's first words arrive (the api waits for the guest to stop typing), "Thinking…".
  const replyStarted = !!streaming?.parts.some((p) => p.type === "text" && p.text.trim());
  const fixieSaid = streaming ? streaming.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("") : (thread.findLast((m) => m.role === "agent" && !m.internal)?.text ?? null);
  // Asking for news is offered once per case: the strip above carries the news, and the question
  // asked again would only get the same answer.
  const openedAt = c.caseView?.openedAt ?? null;
  const askedInCase = new Set(thread.filter((m) => m.role === "guest" && openedAt && m.createdAt >= openedAt).map((m) => m.text.trim().toLowerCase()));
  // Who spoke last to the guest (a notice asks nothing): the quick replies answer that message.
  const lastToGuest = visible.findLast((m) => m.role === "agent" || m.role === "staff");
  const lastSpeaker = streaming ? "fixie" : lastToGuest ? speakerOf(lastToGuest) : null;
  // A person was asked for this problem, or one is answering now: "I'd like a person" asks nothing new.
  const personAsked = (c.presence.asked?.length ?? 0) > 0 || (c.presence.mode !== "agent" && c.presence.people.length > 0);
  // An answer on its way that no stream of this screen carries (read with other messages).
  // Answered already when an answer newer than the round's message is on screen (the stream may name the
  // round after its answer arrived).
  const roundMsg = box.awaiting ? c.stored.find((m) => m.id === box.awaiting!.roundOf) : undefined;
  // That round's own answer: an answer stored after the message may be the round before's.
  const answeredAlready = !!box.awaiting && c.stored.some((m) => answersRound(m, box.awaiting!.roundOf, roundMsg?.createdAt));
  // Ends when that answer is stored, when the round ended without one (apology, hand-over) or after 2 minutes (outbox's timer).
  const awaited = !!box.awaiting && !answeredAlready && !c.handedOff;
  const tapped = new Set(thread.filter((m) => m.role === "guest" && openedAt && m.createdAt >= openedAt && m.chip).map((m) => m.chip));
  // Not loaded yet (we cannot connect): no starters under the can't-connect state.
  const replies: Reply[] = (c.busy || awaited || outbox.active(conv) || (empty && !c.loaded && !c.online) ? [] : empty ? STARTER_CHIPS : quickReplies(c.caseView, lastSpeaker, personAsked))
    .map((id) => ({ id, text: labelOf(id, c.caseView) }))
    .filter((r) => !said.has(r.text.toLowerCase()) && !(ONCE_PER_CASE.has(r.id) && (tapped.has(r.id) || askedInCase.has(r.text.toLowerCase()))));
  const firstName = session.stay.reservation.guestName.split(" ")[0];
  const channel = threadChannel(visible, session.booking?.channel);
  // Asked, not here yet: the header says so; "joined" is said in the thread when they write.
  const askedLine = c.presence.people.length === 0 && c.presence.asked?.length ? t("presence.asked", { names: joinNames(c.presence.asked) }) : null;

  // The outbox waits until this screen's own message is stored (not for the whole reply: the api reads
  // what waits together), and not once the screen is left.
  const holdsLine = c.busy && !c.turnStored;
  useEffect(() => {
    outbox.setChatBusy(conv, holdsLine);
  }, [conv, holdsLine]);
  useEffect(() => () => outbox.setChatBusy(conv, false), [conv]);
  // Queued messages whose stored copies are on screen are done.
  useEffect(() => {
    outbox.reconcile(conv, c.stored);
  }, [conv, c.stored, box.items]);

  const submit = (text: string, chip?: GuestChip, reply?: string) => {
    // Not while the guest holds the microphone: the words still coming would land in an emptied box.
    if (talking) return;
    const t = text.trim();
    if (!t && !photos.length) return;
    // While Fixie answers (or earlier messages wait), the message waits its turn, out of the box
    // (a visit's button then counts as the guest's words, which the api reads too).
    if (c.busy || outbox.active(conv)) outbox.enqueue(conv, t, photos, chip);
    else c.send(t, photos, chip, reply);
    // The guest's own message always goes to the bottom, wherever they were reading.
    threadBox.current?.toEnd();
    setDraft("");
    setPhotos([]);
  };

  const addPhotos = async (files: FileList | null) => {
    setPhotoError(null);
    for (const f of [...(files ?? [])].slice(0, MAX_PHOTOS - photos.length)) {
      try {
        const p = await shrinkPhoto(f);
        setPhotos((prev) => [...prev, p].slice(0, MAX_PHOTOS));
      } catch (e) {
        setPhotoError((e as Error).message);
      }
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  // Who does what in the group, by first name: a colleague's label says their role.
  const roles = new Map((c.caseView?.group?.members ?? []).filter((m) => m.side === "team").map((m) => [m.name, m.role] as const));
  // One list in time order; a label above a bubble only when the speaker changes.
  type Row = { at: string; key: string; speaker: string | null; render: (labelled: boolean) => React.ReactNode };
  const rows: Row[] = [
    ...visible.filter((m) => !m.callId).map((m): Row => ({ at: m.createdAt, key: m.id, speaker: m.role === "guest" ? "guest" : (speakerOf(m) ?? "notice"), render: (l) => <StoredBubble key={m.id} m={m} labelled={l} roles={roles} accent={channel.accent} /> })),
    // A phone call: its lines as one block where it happened, closed until the guest opens it.
    ...callsIn(visible).map((lines): Row => ({ at: lines[0]!.createdAt, key: `call-${lines[0]!.callId}`, speaker: "note", render: () => <CallRecord key={`call-${lines[0]!.callId}`} lines={lines} roles={roles} /> })),
    // What happened in the work the guest waits for: a quiet line where it happened.
    ...(c.caseView?.group?.events ?? []).map(
      (e): Row => ({ at: e.at, key: `event-${e.kind}-${e.at}`, speaker: "note", render: () => <p key={`event-${e.kind}-${e.at}`} className="py-1 text-center text-sm text-muted-foreground">{eventLine(e)}</p> }),
    ),
    ...c.presenceNotes.map(
      (n): Row => ({ at: n.at, key: `note-${n.at}`, speaker: "note", render: () => <p key={`note-${n.at}`} className="py-1 text-center text-sm text-muted-foreground">{n.text}</p> }),
    ),
  ].sort((a, b) => a.at.localeCompare(b.at));
  // A visit's buttons: under Fixie's latest message that has them; once the guest answered,
  // the one they tapped stays outlined and nothing more can be tapped.
  let visitButtonsOpen = false;
  const offerAt = visible.findLastIndex((m) => m.role !== "guest" && (m.replies?.length ?? 0) > 0);
  if (offerAt >= 0) {
    const offer = visible[offerAt]!;
    const answer = visible.slice(offerAt + 1).find((m) => m.role === "guest");
    const later = visible.slice(offerAt + 1).some((m) => m.role !== "guest");
    if (!later) {
      visitButtonsOpen = !answer;
      const picked = answer ? (offer.replies!.find((r) => r.label === answer.text.trim())?.id ?? null) : null;
      rows.push({
        at: offer.createdAt,
        key: `replies-${offer.id}`,
        speaker: speakerOf(offer) ?? "fixie",
        render: () => <QuickReplies key={`replies-${offer.id}`} replies={offer.replies!} picked={picked} onPick={answer || talking || c.busy || outbox.active(conv) ? undefined : (r) => submit(r.label, undefined, r.id)} />,
      });
      rows.sort((a, b) => a.at.localeCompare(b.at));
    }
  }
  const live: Row[] = c.inFlight.map((m) => ({ at: "", key: m.id, speaker: m.role === "user" ? "guest" : "fixie", render: (l) => <LiveBubble key={m.id} m={m} labelled={l} /> }));
  const waiting: Row[] = queued.map((q) => ({
    at: "",
    key: q.id,
    speaker: "guest",
    render: () => (
      <Bubble
        key={q.id}
        from="guest"
        photos={q.photos.map((p) => p.url)}
        note={
          q.state === "failed" ? (
            <button type="button" className="min-h-6 text-sm text-destructive underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50" onClick={() => outbox.retry(conv, q.id)}>
              {t("notSent")}
            </button>
          ) : q.state === "stored" ? null : (
            <span className="text-sm text-muted-foreground">{t("sending")}</span>
          )
        }
      >
        {q.text || null}
      </Bubble>
    ),
  }));
  let previous: string | null = null;
  const labelled = (speaker: string | null) => {
    const show = speaker !== previous;
    previous = speaker;
    return show;
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 px-6 pt-8 pb-4">
        {/* Who is with the guest is said in the thread (the joined line, the name on each message); who was asked, here. */}
        <div className="min-w-0 flex-1">
          <h1 className="text-lg leading-tight font-semibold">{t("tab.messages")}</h1>
          <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            <span aria-hidden className="size-2.5 rounded-full bg-foreground" style={channel.accent ? { backgroundColor: channel.accent } : undefined} />
            {t("msg.via", { channel: channel.name })}
          </p>
          {askedLine && <p className="mt-1 text-sm text-muted-foreground animate-in fade-in">{askedLine}</p>}
        </div>
        {callsOn && <CallButton call={phone} />}
      </header>
      <CallScreen call={phone} />
      {/* The stream has been down for a moment: what is shown stays, said to be from then; it goes once
          the conversation is current again. One behaviour with the Stay screen's line. */}
      {c.staleSince && <StaleLine since={c.staleSince} className="flex shrink-0 items-start gap-2 px-6 pb-4 text-sm text-warning" />}

      {/* Everyone in the group, by first name and role. */}
      {c.caseView?.group && c.caseView.group.members.length > 1 && <Members name={c.caseView.group.name} members={c.caseView.group.members} />}

      {c.caseView && <CaseStatus view={c.caseView} shown={shown} fixieSaid={fixieSaid} />}
      {/* The visit booked with the guest, pinned; "Change the time" asks Fixie for other times. */}
      {c.caseView?.visit && (
        <PinnedVisit
          visit={c.caseView.visit}
          words={{ title: t("visit.title"), change: t("visit.change"), mayUseKey: t("visit.mayUseKey"), youLetIn: t("visit.youLetIn") }}
          onChange={c.busy ? undefined : () => submit(t("visit.askChange"), undefined, "change")}
        />
      )}
      {c.caseView?.onTheWay && <OnTheWay way={c.caseView.onTheWay} etaLocal={c.caseView.etaLocal} />}

      <Thread
        ref={threadBox}
        rows={c.stored.length + c.inFlight.length + queued.length}
        items={[
          ...c.stored.map((m): ThreadItem => ({ id: m.id, kind: m.role === "guest" ? "own" : m.role === "agent" ? "reply" : "message" })),
          ...c.inFlight.map((m): ThreadItem => ({ id: m.id, kind: m.role === "user" ? "own" : "live-reply" })),
          ...queued.map((q): ThreadItem => ({ id: q.id, kind: "own" })),
        ]}
        onJumpByKeyboard={() => field.current?.focus()}
      >
        {/* Not loaded yet and the server cannot be reached: not "nothing said yet". */}
        {empty && !c.loaded && !c.online && <CantReach onRetry={c.retry} />}
        {empty && (c.loaded || c.online) && <p className="py-16 text-center text-lg font-semibold">{t("greeting", { name: firstName ?? "" })}</p>}
        {rows.map((r) => r.render(labelled(r.speaker)))}
        {live.map((r) => r.render(labelled(r.speaker)))}
        {c.busy && (c.activity || c.waiting || !replyStarted) && <Thinking label={c.activity ? tActivity(c.activity) : t("thinking")} />}
        {/* The failed turn's apology, where it happened: before anything queued after it. */}
        {(c.error || (box.noAnswer && !c.busy)) && (
          <Bubble from="agent" who={labelled("fixie") ? t("fixie") : undefined}>
            {t("apology")}
          </Bubble>
        )}
        {waiting.map((r) => r.render(labelled(r.speaker)))}
        {/* A queued message's reply is on its way (it arrives as a stored message). */}
        {!c.busy && (awaited || (box.sending && queued.some((q) => q.state === "stored"))) && <Thinking label={t("thinking")} />}
        {c.handedOff && !c.busy && <p className="text-center text-sm text-muted-foreground">{t("handedOff")}</p>}
      </Thread>

      <div className="bg-background px-6 pt-2 pb-4">
        {replies.length > 0 && !visitButtonsOpen && (
          <div className="mb-4 flex flex-wrap gap-2">
            {/* Every answer the same neutral pill: the guest is not pushed toward one. */}
            {replies.map((r) => (
              <button
                key={r.id}
                type="button"
                className="h-9 shrink-0 rounded-full bg-muted px-4 text-sm font-medium text-foreground transition-colors outline-none hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-foreground/15 disabled:opacity-50"
                disabled={talking}
                onClick={() => submit(r.text, r.id)}
              >
                {r.text}
              </button>
            ))}
          </div>
        )}
        {photos.length > 0 && (
          <div className="mb-4 flex gap-4 pt-2">
            {photos.map((p, i) => (
              <div key={p.url.slice(-32)} className="relative animate-in fade-in zoom-in-95">
                <img src={p.url} alt={`Photo ${i + 1} to send`} className="size-16 rounded-xl object-cover" />
                <button
                  type="button"
                  onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}
                  className="absolute -right-2 -top-2 flex size-6 items-center justify-center rounded-full bg-foreground text-background"
                  aria-label={t("removePhoto")}
                >
                  <CloseIcon />
                </button>
              </div>
            ))}
          </div>
        )}
        {photoError && <p className="mb-2 text-sm text-destructive">{photoError}</p>}
        {talk.supported && <TalkLine state={talk.state} />}
        <form
          className="flex items-end gap-1 rounded-3xl bg-muted p-1 focus-within:ring-2 focus-within:ring-ring/40"
          onSubmit={(e) => {
            e.preventDefault();
            submit(draft);
          }}
        >
          <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => void addPhotos(e.target.files)} />
          {talking ? (
            <TalkLevel speaking={talk.state.speaking} />
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-10 shrink-0 rounded-full bg-background text-foreground hover:bg-background/70"
              onClick={() => fileInput.current?.click()}
              disabled={photos.length >= MAX_PHOTOS}
              aria-label={t("addPhoto")}
            >
              <CameraIcon />
            </Button>
          )}
          <textarea
            ref={field}
            value={shownText}
            readOnly={talking}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, also while Fixie answers (queued); not while an input method composes a word.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit(draft);
              }
            }}
            rows={1}
            placeholder={talking ? t("talk.listening") : talk.supported ? t("talk.placeholder") : t("message")}
            aria-label={t("message")}
            className="max-h-40 min-h-10 flex-1 resize-none overflow-y-auto bg-transparent px-1 py-2 text-base leading-6 outline-none placeholder:truncate placeholder:text-muted-foreground"
          />
          {/* The microphone beside send, where the browser can listen: hold it to talk. */}
          {talk.supported && <TalkButton talk={talk} />}
          <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full" disabled={talking || (!draft.trim() && !photos.length)} aria-label={t("send")}>
            <ArrowUpIcon />
          </Button>
        </form>
      </div>
    </div>
  );
}

type GroupOf = NonNullable<GuestCaseView["group"]>;

/** One work event in the guest's words and language: "Tom arrives around 17:22". */
function eventLine(e: GroupOf["events"][number]): string {
  const who = e.who ?? t(`the.${e.role}` as Key);
  return t(`event.${e.kind}` as Key, { who, time: e.time ?? "" });
}

/**
 * The group: its name, where and which case ("Linienstraße 112 · C-142": the street the
 * guest knows, not the apartment's code), then who is in it, each by first name and role.
 */
function Members({ name, members }: { name?: string; members: GroupOf["members"] }) {
  return (
    <div className="px-6 pb-4">
      {name && <p className="pb-2 text-sm font-medium">{name}</p>}
    <ul aria-label={t("group.members")} className="m-0 flex list-none flex-wrap gap-x-4 gap-y-2 p-0">
      {members.map((m) => (
        <li key={`${m.side}:${m.name}`} className="flex items-center gap-2 text-sm">
          {m.side === "fixie" ? (
            <span aria-hidden="true" className="flex size-6 items-center justify-center gap-1 rounded-full bg-primary">
              <span className="size-1 rounded-full bg-white" />
              <span className="size-1 rounded-full bg-white" />
            </span>
          ) : (
            // The same illustrated face the team sees for this person.
            <PersonAvatar name={m.name} className="size-6" />
          )}
          <span>
            {m.side === "guest" ? null : <span className="font-medium">{m.name} </span>}
            <span className="text-muted-foreground">{m.side === "guest" ? t("role.guest") : `· ${t(`role.${m.role}` as Key)}`}</span>
          </span>
        </li>
      ))}
    </ul>
    </div>
  );
}

function ChatSkeleton() {
  return (
    <div className="space-y-4 px-6 pt-12">
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-16 w-full rounded-2xl" />
      <Skeleton className="ml-auto h-10 w-40 rounded-2xl" />
    </div>
  );
}
