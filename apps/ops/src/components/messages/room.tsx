import type { GroupEvent, Message, RoomMember, TranslatedReply } from "@stayfix/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { toast } from "sonner";

import { QuietButton } from "@/components/shell/buttons";
import { actionFailed, ME, newKey, refused, send } from "@/lib/api";
import { confirmMessage, isConfirmed, readCompose, updateCompose, useCompose, type Outgoing } from "@/lib/compose";
import { clock, firstName, languageName } from "@/lib/format";
import { conversationQuery, copilotQuery, messagesQuery } from "@/lib/queries";

import { Composer } from "./composer";
import { Thread } from "./thread";

/**
 * A room: its thread and the box to write in, for a case's Chat tab and for a guest who is only
 * chatting. Being in the room is not answering: the box starts on a team note unless the viewer is
 * the one answering the guest (the assignee, or pulled in for a guest who waits for a person), and
 * a banner says who answers when it is someone else.
 */
export function Room({
  conversationId,
  guestName,
  members,
  assignee,
  aiAnswering,
  waiting,
  asked = [],
  closed,
  onReopen,
  reopening,
  events,
  decision,
  onPaper,
  onJob,
  jobTitles,
  worker = false,
  quietSend = false,
  speakToGuest = false,
  beforeComposer,
}: {
  /** A quiet line right above the box (Fixie's suggestions waiting in Work). */
  beforeComposer?: ReactNode;
  /** The box starts on everyone (the guest too) for whoever opens it: a conversation without a case. */
  speakToGuest?: boolean;
  /** A pinned card above holds the panel's filled button: Send is outlined (DESIGN.md principle 4). */
  quietSend?: boolean;
  /** The viewer has a job of this case (a technician): they speak to everyone by default. */
  worker?: boolean;
  /** The group's work events, open decisions and papers, in the thread by time. */
  events?: GroupEvent[];
  decision?: (calloutKey: string) => ReactNode;
  onPaper?: (documentId: string) => void;
  /** Opens a job's detail in Work (its key). */
  onJob?: (key: string) => void;
  conversationId: string;
  guestName: string | null;
  members: RoomMember[];
  assignee: RoomMember | null;
  aiAnswering: boolean;
  /** The guest waits for a person: Fixie's draft is offered to whoever answers. */
  waiting: boolean;
  /** The colleagues asked to answer the waiting guest who have not written yet, and when. */
  asked?: { id: string; name: string; at: string }[];
  closed: boolean;
  onReopen?: () => void;
  reopening?: boolean;
  /** The case's jobs, by title (pairing an old update with its team line). */
  jobTitles?: readonly string[];
}) {
  const qc = useQueryClient();
  const messages = useQuery(messagesQuery(conversationId));
  const compose = useCompose(conversationId);
  const guest = guestName ? firstName(guestName) : null;
  const inRoom = members.some((m) => m.id === ME.id);
  const answeringMe = assignee?.id === ME.id || (waiting && inRoom);
  const askedMe = asked.some((a) => a.id === ME.id);

  // The rules answer at once, the model's draft 10-15 s later. With a model, its draft is the one
  // shown: until it is there the box says Fixie is writing and offers no draft to send (a rules draft
  // answers the facts, not the guest's last words). The rules draft shows only without a model, or
  // when the model failed (the model's answer is then the rules draft).
  const wantDraft = !!guest && !closed && waiting && answeringMe && !compose.outgoing.length;
  const version = messages.data?.at(-1)?.id ?? "none";
  const rules = useQuery({ ...copilotQuery(conversationId, version, "rules"), enabled: wantDraft && !!messages.data });
  const model = useQuery({ ...copilotQuery(conversationId, version, "model"), enabled: wantDraft && !!messages.data });
  const ready = model.data ?? (rules.data && (!rules.data.refining || model.isError) ? rules.data : undefined);
  const writing = wantDraft && !ready && !!rules.data?.refining;
  const draft = wantDraft ? ready?.suggestedReply || undefined : undefined;
  // What a draft says in English belongs to that draft's text: kept by its text, so a newer
  // draft never changes the gloss of the one already shown; the composer shows it only where exactly
  // that text is (in the box untouched, or the draft offered beside the box).
  if (draft && ready?.suggestedReplyEnglish) keepGloss(draft, ready.suggestedReplyEnglish, ready.replyLanguage);
  // The guest writes a language the guest app speaks, not English: a reply can be translated into it.
  const room = useQuery(conversationQuery(conversationId));
  // The api says whether a reply can be translated now (no model, as in the offline demo: no action).
  const guestLang = room.data?.replyTranslation && room.data.language ? room.data.language : null;
  const translateReply = (text: string) => send<TranslatedReply>("POST", `/conversations/${conversationId}/translate`, { text });
  // The card went away: the next time it appears it may carry a newer draft.
  useEffect(() => {
    if (!wantDraft && compose.draft) updateCompose(conversationId, { draft: undefined, draftAside: false });
  }, [wantDraft, compose.draft, conversationId]);

  const refresh = () => {
    for (const key of ["messages", "case", "board-cases"]) void qc.invalidateQueries({ queryKey: [key] });
  };

  const setOutgoing = (f: (all: Outgoing[]) => Outgoing[]) => updateCompose(conversationId, (c) => ({ outgoing: f(c.outgoing) }));
  const post = async (o: Outgoing) => {
    setOutgoing((all) => [...all.filter((x) => x.key !== o.key), { ...o, sending: true, error: null }]);
    // What the room held when this try began: a message among these is not this try's.
    const before = new Set((qc.getQueryData<Message[]>(messagesQuery(conversationId).queryKey) ?? []).map((m) => m.id));
    try {
      // Writing to the guest means being in the room: join first.
      if (!o.internal && !inRoom) await send("POST", `/conversations/${conversationId}/members`, { id: ME.id, name: ME.name });
      // the box's second audience is "Only you", a private question to Fixie (`internal` on the outgoing line).
      const sent = await send<Message>("POST", `/conversations/${conversationId}/messages`, o.internal ? { text: o.text, audience: "private" } : { text: o.text, audience: "everyone", ...(o.english ? { english: o.english } : {}) }, o.act);
      confirmMessage(conversationId, sent.id);
      qc.setQueryData<Message[]>(messagesQuery(conversationId).queryKey, (old) => [...(old ?? []), sent]);
      setOutgoing((all) => all.filter((x) => x.key !== o.key));
      refresh();
    } catch (e) {
      const what = { not: "Not sent.", unsure: "We could not confirm that your message was sent." };
      if (refused(e)) {
        // A definite answer: nothing was sent, the act is over. "Try again" is a new act with a new key.
        const error = actionFailed(e, what);
        setOutgoing((all) => all.map((x) => (x.key === o.key ? { ...x, act: newKey(), sending: false, error } : x)));
        return;
      }
      // No definite answer: the stored thread is read again before anything is
      // said; the message is there: no line. Else "Try again" sends it with the same key: never twice.
      const stored = await qc.fetchQuery({ ...messagesQuery(conversationId), staleTime: 0, retry: false }).catch(() => null);
      // Ours: new since this try began, same words, same audience, by this person, and not a message
      // this page already knows as another one's. While an equal message of this page is still on its
      // way, the two cannot be told apart: nothing is taken, the line stays.
      const twin = readCompose(conversationId).outgoing.some((x) => x.key !== o.key && x.sending && x.text === o.text && x.internal === o.internal);
      const mine = twin ? undefined : stored?.find((m) => !before.has(m.id) && !isConfirmed(conversationId, m.id) && m.text === o.text && m.internal === o.internal && m.author?.id === ME.id);
      if (mine) confirmMessage(conversationId, mine.id);
      if (mine) {
        setOutgoing((all) => all.filter((x) => x.key !== o.key));
        refresh();
        return;
      }
      setOutgoing((all) => all.map((x) => (x.key === o.key ? { ...x, sending: false, error: actionFailed(e, what) } : x)));
    }
  };

  // "Answer Mei": offered only while Fixie answers (nobody assigned), the viewer is in the room and
  // their box is on "Team only". It turns the box to the guest and takes the cursor; each audience
  // keeps its own words, so a half-typed note stays a note. Sending is what it always is: writing to
  // the guest makes the AI step back. With a colleague answering the line has no action.
  const root = useRef<HTMLDivElement>(null);
  // The box starts on everyone (the guest too) for whoever answers the guest and for someone with a
  // job of the case; for anyone else on a team note (the lead's decision): transparent means
  // the group sees everything said in it, not that every keystroke goes to the guest.
  const defaultTeam = !(answeringMe || worker || speakToGuest);
  // A colleague was asked to answer and nobody has written yet: said as it is, never "Fixie is
  // answering". The one action: "Take it" (join if needed, answer the guest from now on).
  const pending = !!guest && asked.length > 0 && waiting && aiAnswering && !assignee;
  // "You were asked…" when the viewer is among them; else their names: "Lena was", "Lena and Tom were".
  const others = asked.filter((a) => a.id !== ME.id).map((a) => firstName(a.name));
  const named = others.length <= 1 ? (others[0] ?? "") : `${others.slice(0, -1).join(", ")} and ${others.at(-1)}`;
  const who = askedMe ? "You were" : others.length > 1 ? `${named} were` : `${named} was`;
  const askedText = pending ? `${who} asked to answer ${guest} at ${clock(asked[0]!.at)}. Nobody has answered yet.` : "";
  // Who answers the guest, when it is not the viewer: a fact on a line of its own, not a box. A room
  // without a guest says nothing: its box writes team notes only, with the lock (Composer).
  const handBack = useHandBack(conversationId);
  const takeIt = useTakeIt(conversationId, inRoom);
  const banner = closed
    ? { text: "This case is closed.", action: onReopen ? "Reopen" : undefined, run: onReopen, busy: !!reopening }
    : pending
      ? { text: askedText, action: "Take it", run: () => takeIt.mutate(), busy: takeIt.isPending }
      : !!guest && !aiAnswering && !!assignee
        ? { text: `${assignee.id === ME.id ? "You answer" : `${firstName(assignee.name)} answers`} ${guest}. Fixie stays quiet until handed back.`, action: "Hand back to Fixie", run: () => handBack.mutate(), busy: handBack.isPending }
        : null;
  const mentions = ["Fixie", ...members.filter((m) => m.id !== "fixie" && m.id !== ME.id).map((m) => firstName(m.name))];

  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col">
      {messages.data ? (
        <Thread
          messages={messages.data}
          outgoing={compose.outgoing}
          guestName={guestName}
          onRetry={(o) => void post(o)}
          events={events}
          decision={decision}
          onPaper={onPaper}
          onJob={onJob}
          jobTitles={jobTitles}
          onShare={(text) => {
            // Into the box, to everyone: the person reads it, edits it if they like, and sends it.
            updateCompose(conversationId, { toTeam: false, text, editing: true });
            requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("form textarea")?.focus());
          }}
        />
      ) : (
        <div className="min-h-0 flex-1 px-10 pt-6">
          {messages.error ? (
            <p role="alert" className="text-base text-destructive">
              The conversation did not load: {messages.error.message}{" "}
              <QuietButton size="sm" className="ml-2" onClick={() => void messages.refetch()}>
                Try again
              </QuietButton>
            </p>
          ) : (
            <span role="status" aria-label="Loading the conversation" className="flex flex-col gap-3">
              <span className="h-4 w-2/5 rounded-lg bg-muted" />
              <span className="h-4 w-3/5 rounded-md bg-shell" />
            </span>
          )}
        </div>
      )}
      {/* Who answers the guest, when it is not the viewer: the line above the box, on the box's left
          edge and width, its action on the column's right edge. */}
      {banner && (
        <div className={`flex w-full shrink-0 items-center gap-x-4 px-10 pt-2 text-base text-muted-foreground ${closed ? "pb-8 [@media(max-height:820px)]:pb-6" : ""}`}>
          <span className="min-w-0 flex-1">{banner.text}</span>
          {banner.action && (
            <QuietButton size="sm" onClick={banner.run} disabled={banner.busy}>
              {banner.action}
            </QuietButton>
          )}
        </div>
      )}
      {beforeComposer && <div className="flex shrink-0 px-10 pt-2">{beforeComposer}</div>}
      {!closed && (
        <Composer
          key={conversationId}
          storeKey={conversationId}
          mode={guest ? "write" : "team"}
          name={guest}
          draft={draft}
          draftFor={version}
          writing={writing}
          defaultTeam={defaultTeam}
          quietSend={quietSend}
          inRoom={inRoom}
          mentions={mentions}
          glossOf={glossOf}
          translateTo={guestLang ? languageName(guestLang) : undefined}
          onTranslate={guestLang ? translateReply : undefined}
          onSend={(text, internal, translated) => {
            // What is sent is what the box shows; a translation of their words (edited or not) or a draft
            // sent as it is keeps its English beside it.
            const english = internal ? undefined : (translated ?? englishOf(text));
            void post({ key: `out_${Date.now()}`, act: newKey(), text, internal, error: null, sending: true, at: new Date().toISOString(), ...(english ? { english } : {}) });
          }}
        />
      )}
    </div>
  );
}

/**
 * What a text in the guest's language says in English, by its exact text: Fixie's
 * drafts and the person's own translated replies; the newest 200 are kept for this tab.
 */
const glosses = new Map<string, { english: string; lang?: string }>();
function keepGloss(text: string, english: string, lang?: string) {
  const key = text.trim();
  if (glosses.has(key)) return;
  glosses.set(key, { english, ...(lang ? { lang } : {}) });
  if (glosses.size > 200) glosses.delete(glosses.keys().next().value!);
}
const glossOf = (text: string | undefined) => (text ? glosses.get(text.trim())?.english : undefined);
const englishOf = (text: string) => {
  const g = glosses.get(text.trim());
  return g?.lang ? { text: g.english, lang: g.lang } : undefined;
};

/** Fixie answers the guest again: the colleague who held the chat lets go, the guest reads once that Fixie is back. */
export function useHandBack(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => send("PATCH", `/conversations/${conversationId}/mode`, { mode: "agent", assigneeId: null }),
    onSuccess: () => {
      toast.success("Fixie answers the guest again");
      for (const key of ["case", "board-cases", "conversation", "messages"]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e) => toast.error(`Fixie was not handed the chat: ${(e as Error).message}`),
  });
}

/** "Take it": the colleague joins if they are not in the room and answers the guest from now on; Fixie steps back. */
export function useTakeIt(conversationId: string, inRoom: boolean) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!inRoom) await send("POST", `/conversations/${conversationId}/members`, { id: ME.id, name: ME.name });
      return send("PATCH", `/conversations/${conversationId}/mode`, { mode: "human", assigneeId: ME.id });
    },
    onSuccess: () => {
      toast.success("It is yours: you answer the guest now");
      for (const key of ["case", "board-cases", "conversation", "messages"]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e) => toast.error(`You did not get the case: ${(e as Error).message}`),
  });
}
