import { PlanMessageCard } from "@/components/apartments/plan-message-card";
import type { AttachmentRef, GroupEvent, Message } from "@stayfix/contracts";
import { Status, TEAM_ONLY_SURFACE, TeamOnly } from "@/components/shell/status";
import { FixieLine } from "./fixie-line";
import { ChatText } from "./rich-text";
import { cn } from "@stayfix/ui/lib/utils";
import { BroomIcon, ChevronDownIcon, DocumentIcon, ImageIcon, LockIcon, RepairIcon } from "@stayfix/ui/compound/icon";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";

import { Citation, FileViewer } from "@/components/apartments/files-tab";
import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { QuietButton } from "@/components/shell/buttons";
import { FADE_TOP, SCROLL } from "@/components/shell/panel";
import { API_URL, ME } from "@/lib/api";
import type { Outgoing } from "@/lib/compose";
import { chatLines } from "@/lib/chat-lines";
import { clock, firstName, languageName, quoteLine } from "@/lib/format";

import { pairUpdates } from "./pair-updates";

/**
 * A case's room as one thread: the guest and Fixie on the left in bubbles, you on the right, events
 * as a quiet line in the middle. What the guest never sees is told apart without a box or a
 * sentence: no bubble, indented, in the secondary colour, each note behind a lock ("Team only").
 */
/** A bubble's most: the timeline is the panel's width, a message stays readable. */
const BUBBLE_MAX = "max-w-[min(86%,680px)]";
/** Within this many pixels of the end the reader counts as at the newest message. */
const NEAR_BOTTOM = 120;

export function Thread({
  messages,
  outgoing,
  guestName,
  onRetry,
  before,
  events = [],
  decision,
  onPaper,
  onJob,
  jobTitles,
  onShare,
}: {
  /** Opens a job's detail in Work (its key). */
  onJob?: (key: string) => void;
  messages: Message[];
  /** The group's work events, placed among the messages by time. */
  events?: GroupEvent[];
  /** The card of an open decision, by its callout key, drawn where it arose. */
  decision?: (calloutKey: string) => ReactNode;
  /** Opens a paper (its A4 view). */
  onPaper?: (documentId: string) => void;
  outgoing: Outgoing[];
  /** null for a case no guest reported. */
  guestName: string | null;
  onRetry: (o: Outgoing) => void;
  /** Shown above the first message (a note that the room could not load). */
  before?: ReactNode;
  /** The case's jobs, by title: an update without a cause pairs only under a line that quotes one. */
  jobTitles?: readonly string[];
  /** puts a private exchange with Fixie into the box, to everyone, for the person to read and send. */
  onShare?: (text: string) => void;
}) {
  // Opens at the newest message. A new one is followed only by a reader who was at the bottom;
  // what you send yourself always scrolls into view.
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const seen = useRef({ messages: -1, outgoing: 0 });
  // New messages that arrived while the reader was further up: the "New message" pill.
  const [unseen, setUnseen] = useState(0);
  const toBottom = () => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    atBottom.current = true;
    setUnseen(0);
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const first = seen.current.messages < 0;
    const sentMore = outgoing.length > seen.current.outgoing;
    const arrived = first ? 0 : Math.max(0, messages.length - seen.current.messages);
    if (first || sentMore || atBottom.current) toBottom();
    else if (arrived) setUnseen((n) => n + arrived);
    // Shown again (the Chat tab after Fix): once the room has its final size, at the newest message.
    if (first) requestAnimationFrame(() => (el.scrollTop = el.scrollHeight));
    seen.current = { messages: messages.length, outgoing: outgoing.length };
  }, [messages.length, outgoing.length]);
  // The box or its content changes size (photos load, the composer grows): stay at the bottom if there.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const stick = () => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    };
    const ro = new ResizeObserver(stick);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  const guest = guestName ? firstName(guestName) : null;

  const items: ({ kind: "one"; m: Message; meta: boolean } | { kind: "team"; notes: Message[] } | { kind: "private"; m: Message; question?: Message } | { kind: "event"; e: GroupEvent } | { kind: "jobs"; events: GroupEvent[] })[] = [];
  // A guest's group never shows the team's lines (they are in the Work drawer); see `chatLines`.
  const inGroup = chatLines(messages, !!guestName);
  // Fixie's team-only lines that only retell a job's move are said once, as the event; the
  // update the guest got for that move then stands as Fixie's own message (nothing to pair it under).
  const said = events.length ? inGroup.filter((m) => !retold(m)) : inGroup;
  // One line per event: the update the guest got is told under the team's line of the same event.
  const { told, hidden } = pairUpdates(said, jobTitles);
  const shown = said.filter((m) => !hidden.has(m.id));
  const timeline: ({ at: string; m: Message } | { at: string; e: GroupEvent })[] = [...shown.map((m) => ({ at: m.createdAt, m })), ...events.map((e) => ({ at: e.at, e }))].sort((a, b) =>
    a.at.localeCompare(b.at),
  );
  timeline.forEach((x) => {
    if ("e" in x) {
      if (x.e.kind === "paper" && /^Repair order/i.test(x.e.text)) return;
      const last = items.at(-1);
      if (x.e.job && last?.kind === "jobs" && last.events[0]!.job!.ticketId === x.e.job.ticketId) last.events.push(x.e);
      else if (x.e.job) items.push({ kind: "jobs", events: [x.e] });
      else items.push({ kind: "event", e: x.e });
      return;
    }
    const m = x.m;
    const i = shown.indexOf(m);
    const last = items.at(-1);
    // A private exchange with Fixie: only the viewer reads it; Fixie's answer can be shared.
    if (m.privateTo) {
      const question = m.role === "agent" ? [...shown.slice(0, i)].reverse().find((q) => q.privateTo && q.role === "staff") : undefined;
      items.push({ kind: "private", m, question });
      return;
    }
    // Everything the guest does not see is a team note, events (system lines) too.
    if (m.internal) {
      if (last?.kind === "team") last.notes.push(m);
      else items.push({ kind: "team", notes: [m] });
      return;
    }
    const prev = last?.kind === "one" ? shown[i - 1] : undefined;
    const sameVoice = !!prev && (!prev.internal || prev.role === "system") && m.role !== "system" && prev.role === m.role && prev.author?.id === m.author?.id && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
    items.push({ kind: "one", m, meta: !sameVoice });
  });

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
        if (atBottom.current) setUnseen(0);
      }}
      className={cn("min-h-0 flex-1 overflow-y-auto", SCROLL, FADE_TOP)}
    >
    {/* Messenger style: the timeline is the panel's whole width; only the bubbles have a maximum. */}
    <div className="flex w-full flex-col gap-6 px-10 pt-6 pb-6 max-md:px-4">
      {before}
      {items.map((it) =>
        it.kind === "private" ? (
          <PrivateNote key={it.m.id} m={it.m} onShare={it.m.role === "agent" && onShare ? () => onShare(shareText(it.question, it.m)) : undefined} />
        ) : it.kind === "team" ? (
          <TeamNotes key={it.notes[0]!.id} notes={it.notes} told={told} guest={guest} />
        ) : it.kind === "jobs" ? (
          <JobUpdates key={`${it.events[0]!.job!.ticketId}:${it.events[0]!.at}`} events={it.events} guest={guest} told={(e) => guestSaw(said, e, events.find((x) => x.job?.ticketId === e.job?.ticketId && x.at > e.at)?.at)} onJob={onJob} />
        ) : it.kind === "event" ? (
          <Event key={`${it.e.kind}:${it.e.at}:${it.e.text}`} e={it.e} decision={decision} onPaper={onPaper} />
        ) : (
          <One key={it.m.id} m={it.m} meta={it.meta} guest={guest} guestName={guestName} />
        ),
      )}
      {outgoing.map((o) =>
        o.internal ? (
          <PrivateNote key={o.key} pending={o} onRetry={() => onRetry(o)} />
        ) : (
          <Mine key={o.key} meta={`You · ${clock(o.at)}`} text={o.text} pending={o.sending} error={o.error} onRetry={() => onRetry(o)} />
        ),
      )}
      {/* Fixie working on a team-only "@Fixie" of this room: one line in its place, for everyone looking. */}
      <FixieLine conversationId={messages[0]?.conversationId} messages={messages} />
    </div>
    </div>
    {unseen > 0 && (
      <button
        type="button"
        onClick={toBottom}
        className="absolute bottom-3 left-1/2 -translate-x-1/2 cursor-pointer rounded-full border border-border bg-background px-4 py-1.5 text-sm font-medium shadow-md outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {unseen === 1 ? "New message ↓" : `${unseen} new messages ↓`}
      </button>
    )}
    </div>
  );
}

function One({ m, meta, guest, guestName }: { m: Message; meta: boolean; guest: string | null; guestName: string | null }) {
  const time = m.communicationType === "phone" ? `${clock(m.createdAt)} · on the phone` : clock(m.createdAt);
  // A line the guest saw from StayFix: a notice (several lines, a building notice) as the card they got.
  if (m.role === "system")
    return m.text.includes("\n") ? (
      <div className="max-w-[92%] self-center rounded-2xl border border-border px-4 py-3 text-base whitespace-pre-wrap text-foreground/80">
        <span className="mb-1 block text-muted-foreground">Notice to the guests · {time}</span>
        <ChatText text={m.text} />
      </div>
    ) : (
      <p className="max-w-[92%] self-center text-center text-base text-muted-foreground">
        <ChatText text={m.text} />
      </p>
    );
  if (m.role === "staff" && m.author?.id === ME.id)
    return isPaper(m) ? (
      // A paper the viewer sent (a confirmation, a refund): on their side, drawn as the paper.
      <div className={cn(BUBBLE_MAX, "flex flex-col items-end gap-1 self-end")}>
        <span className="text-sm text-muted-foreground">{`You · ${time}`}</span>
        <Paper text={m.text} />
      </div>
    ) : (
      <Mine meta={`You · ${time}`} text={m.text} english={m.textEn ? { text: m.textEn, lang: m.lang } : undefined} />
    );
  const who = m.role === "guest" ? (guest ?? "Guest") : m.isAutomation && m.sentBy ? m.sentBy : m.role === "agent" || m.author?.id === "fixie" ? "Fixie" : firstName(m.author?.name ?? "A colleague");
  const fixie = m.role === "agent" || m.author?.id === "fixie";
  return (
    // The sender's avatar beside the first message of a run; later ones keep its room.
    <div className={cn(BUBBLE_MAX, "flex gap-3")}>
      <span className="w-8 shrink-0">{meta && (fixie ? <FixieAvatar className="size-8" /> : <PersonAvatar name={m.role === "guest" ? (guestName ?? who) : (m.author?.name ?? who)} />)}</span>
      <div className="flex min-w-0 flex-col items-start gap-1">
      {meta && <span className="text-sm text-muted-foreground">{`${who} · ${time}`}</span>}
      {m.attachments.length > 0 && <Photos refs={m.attachments} />}
      {m.text &&
        (isPaper(m) ? (
          // A paper posted for the guest (a confirmation, a refund), by Fixie or a person. The guest
          // app shows it as that sender's message; here it is drawn as a paper, not mistaken for talk.
          <Paper text={m.text} />
        ) : (
          <div className={cn("rounded-2xl rounded-bl-md px-4 py-3 whitespace-pre-wrap", m.role === "guest" ? "bg-shell" : "bg-muted")}>
            <ChatText text={m.text} />
          </div>
        ))}
      {m.textEn && <English text={m.textEn} lang={m.lang} sent={m.role === "staff"} />}
      {m.sources?.length ? <SourcesLine sources={m.sources} /> : null}
      {m.parts?.map((p) => (p.type === "plan" ? <PlanMessageCard key={p.markerId} markerId={p.markerId} /> : null))}
      </div>
    </div>
  );
}

/** Where Fixie's answer came from, team only: the guest's app never gets the sources. */
function SourcesLine({ sources }: { sources: NonNullable<Message["sources"]> }) {
  const [open, setOpen] = useState(false);
  const first = sources[0]!;
  const title = first.title ?? "apartment's file";
  return (
    <div className="w-full">
      <Citation title={title} page={first.page ?? null} onOpen={() => setOpen(true)} />
      {open && <FileViewer file={{ id: first.fileId, title, mediaType: "application/pdf" }} page={first.page} onClose={() => setOpen(false)} />}
    </div>
  );
}

/**
 * What a message in another language says, for a colleague: under the bubble, in the
 * secondary colour. A colleague's reply sent translated says it the other way round: it went
 * out in the guest's language, and this is what they wrote.
 */
function English({ text, lang, sent = false, align = "start" }: { text: string; lang?: string; sent?: boolean; align?: "start" | "end" }) {
  const label = sent ? (lang ? `Sent in ${languageName(lang)}. Written in English:` : "Sent translated. Written in English:") : lang ? `Translated from ${languageName(lang)}` : "Translated";
  return (
    <div className={cn("flex flex-col gap-1 px-4 text-sm whitespace-pre-wrap text-muted-foreground", align === "end" && "items-end text-right")}>
      <span>{label}</span>
      <ChatText text={text} />
    </div>
  );
}

function Mine({ meta, text, pending, error, onRetry, english }: { meta: string; text: string; pending?: boolean; error?: string | null; onRetry?: () => void; english?: { text: string; lang?: string } }) {
  return (
    <div className={cn(BUBBLE_MAX, "flex flex-col items-end gap-1 self-end")}>
      <span className="text-sm text-muted-foreground">{meta}</span>
      <div className={cn("rounded-2xl rounded-br-md px-4 py-3 whitespace-pre-wrap", error ? "bg-muted text-foreground" : "bg-primary text-primary-foreground", pending && "opacity-70")}>
        <ChatText text={text} />
      </div>
      {english && <English text={english.text} lang={english.lang} sent align="end" />}
      {error && <NotSent error={error} onRetry={onRetry!} />}
    </div>
  );
}

function NotSent({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-base text-destructive">
      {error}
      <QuietButton size="sm" onClick={onRetry}>
        Try again
      </QuietButton>
    </span>
  );
}

/**
 * Team-only notes (DESIGN.md, and a safety matter: the guest never sees them). No bubble and no
 * box: indented past the guest's bubbles' edge, secondary colour, a lock before each note named
 * "Team only" for screen readers. Your own pending note shows the same way.
 */
function TeamNotes({
  notes,
  pending,
  onRetry,
  told,
  guest,
}: {
  notes: Message[];
  pending?: Outgoing;
  onRetry?: (o: Outgoing) => void;
  /** The update the guest got for a team line's event, by the team line's id. */
  told?: Map<string, Message>;
  guest?: string | null;
}) {
  const who = (m: Message) =>
    m.role === "system" ? "StayFix" : m.author?.id === ME.id ? "You" : m.author?.id === "fixie" ? "Fixie" : firstName(m.author?.name ?? "A colleague");
  return (
    <div className="flex flex-col gap-4 self-stretch text-base">
      {notes.map((m) => (
        <TeamNote key={m.id} who={who(m)} at={m.createdAt} person={m.role === "system" ? null : m.author?.id === "fixie" ? "fixie" : (m.author?.name ?? null)}>
          <ChatText text={m.text} />
          {told?.get(m.id) && (
            // What the guest read for this event: a quiet mark under the team's line, not a line of its own.
            // Its own label: this is what the guest read, not a team-only note.
            <span role="group" aria-label={`What ${guest ?? "the guest"} read`} className="mt-1 block text-sm">
              {/* What the guest was shown (in their language when it was translated), the English beside it. */}
              {guest ?? "The guest"} was told: “{told.get(m.id)!.guestText ?? told.get(m.id)!.text}”
              {told.get(m.id)!.guestText && told.get(m.id)!.guestText !== told.get(m.id)!.text && <span className="block">In English: “{told.get(m.id)!.text}”</span>}
            </span>
          )}
        </TeamNote>
      ))}
      {pending && (
        <TeamNote who="You" at={pending.at} pending={pending.sending} person={ME.name}>
          {pending.text}
          {pending.error && <NotSent error={pending.error} onRetry={() => onRetry?.(pending)} />}
        </TeamNote>
      )}
    </div>
  );
}

/**
 * A team note in the group: the marked exception to "everyone sees it". The lock and the
 * tint tell it apart; the guest never sees it.
 */
function TeamNote({ who, at, pending, person, children }: { who: string; at: string; pending?: boolean; /** Whose avatar: a name, "fixie", or null for StayFix's own line. */ person: string | null; children: ReactNode }) {
  return (
    <div className={cn(BUBBLE_MAX, "flex gap-3", pending && "opacity-70")}>
    <span className="w-8 shrink-0">{person === "fixie" ? <FixieAvatar className="size-8" /> : person ? <PersonAvatar name={person} /> : null}</span>
    <div className="flex min-w-0 flex-col items-start gap-1">
      {/* The meta line is as tall as the lock's 24px box, so the two sit on one line. */}
      <span className="flex min-h-6 items-center gap-2 text-sm text-muted-foreground">
        <span className="font-medium">{who}</span> · {clock(at)}
        <TeamOnly />
      </span>
      {/* The team-only surface (DESIGN.md §3.3): lock + "Team only" on its title row, the light grey. */}
      <div className={cn("rounded-2xl rounded-bl-md px-4 py-3 whitespace-pre-wrap text-foreground", TEAM_ONLY_SURFACE)}>{children}</div>
    </div>
    </div>
  );
}

/**
 * Something that happened in the work, where it happened: a compact centred line ("Tom
 * Weber accepted the job · 14:02"); a paper as an attachment that opens its A4 view; an open
 * decision as its card, with its buttons.
 */
function Event({ e, decision, onPaper }: { e: GroupEvent; decision?: (key: string) => ReactNode; onPaper?: (id: string) => void }) {
  if (e.kind === "decision" && e.calloutKey && decision) {
    const card = decision(e.calloutKey);
    if (card) return <div className="self-stretch rounded-2xl border border-border px-5 py-5">{card}</div>;
  }
  if (e.kind === "paper" && e.documentId)
    return (
      <button
        type="button"
        onClick={() => onPaper?.(e.documentId!)}
        className="flex max-w-[86%] cursor-pointer items-center gap-3 self-center rounded-2xl border border-border px-4 py-3 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <DocumentIcon className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-base font-medium">{e.text}</span>
          <span className="text-sm text-muted-foreground">Written by Fixie · {clock(e.at)}</span>
        </span>
      </button>
    );
  return (
    <p className="m-0 max-w-[92%] self-center text-center text-sm text-muted-foreground">
      {e.text} · {clock(e.at)}
    </p>
  );
}

/** What the guest read right after a job's update: the first message to everyone within three minutes. */
export function guestSaw(messages: readonly Message[], e: GroupEvent, until?: string): Message | undefined {
  const at = Date.parse(e.at);
  const end = Math.min(at + 3 * 60_000, until ? Date.parse(until) - 1 : Infinity);
  return messages.find((m) => !m.internal && !m.privateTo && (m.role === "agent" || m.role === "staff") && Date.parse(m.createdAt) >= at - 1_000 && Date.parse(m.createdAt) < end);
}

/**
 * A job's updates in the group, team only: one line per phase change (icon, key, title, phase,
 * time) with what the guest read under it. Updates of the same job in a row fold into one line.
 */
function JobUpdates({ events, guest, told, onJob }: { events: GroupEvent[]; guest: string | null; told: (e: GroupEvent) => Message | undefined; onJob?: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const [first, ...rest] = events;
  return (
    <div className="ml-11 flex max-w-[680px] flex-col gap-2 self-stretch">
      <JobLine e={first!} guest={guest} told={told(first!)} onJob={onJob} />
      {rest.length > 0 &&
        (open ? (
          rest.map((e) => <JobLine key={e.at} e={e} guest={guest} told={told(e)} onJob={onJob} />)
        ) : (
          <button type="button" onClick={() => setOpen(true)} className="flex cursor-pointer items-center gap-2 self-start rounded-lg text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
            <ChevronDownIcon aria-hidden="true" />
            {first!.job!.key} · {rest.length === 1 ? "1 more update" : `${rest.length} more updates`} · {rest.map((e) => `${e.job!.phase.label} ${clock(e.at)}`).join(", ")}
          </button>
        ))}
    </div>
  );
}

function JobLine({ e, guest, told, onJob }: { e: GroupEvent; guest: string | null; told?: Message; onJob?: (key: string) => void }) {
  const j = e.job!;
  const Icon = j.department === "housekeeping" ? BroomIcon : RepairIcon;
  return (
    <button
      type="button"
      title={e.text}
      onClick={() => onJob?.(j.key)}
      className="flex w-full cursor-pointer items-start gap-3 rounded-xl border border-border bg-background px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted">
        <Icon />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground tabular-nums">{j.key}</span>
          <span className="min-w-0 truncate font-medium">{j.title}</span>
          <Status tone={j.phase.tone === "attention" ? "attention" : j.phase.tone === "hold" ? "hold" : j.phase.tone === "done" ? "done" : "open"} size="compact">
            {j.phase.tone === "done" ? j.phase.label.replace(/^✓\s*/, "") : j.phase.label}
          </Status>
        </span>
        {told && (
          <span className="mt-0.5 text-sm text-muted-foreground">
            {guest ?? "The guest"} sees: “{quoteLine(told.guestText ?? told.text)}”
          </span>
        )}
      </span>
      <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{clock(e.at)}</span>
    </button>
  );
}

/** Fixie's team-only lines about jobs that say what a job's event says (the event is drawn instead). */
const RETOLD = [/ took “.*” and joined the room\.$/, / expects to (be there at|have “.*” done by) /, / marked “.*” (done|blocked)/, /^“.*” is on hold\.$/, /^The owner (was asked to approve|approved the repair|declined the repair)/];
const retold = (m: Message) => m.internal && m.author?.id === "fixie" && RETOLD.some((r) => r.test(m.text));

/**
 * A paper posted for the guest, whoever sent it (Fixie, or the person who sent a confirmation or a
 * refund): a message the guest sees, not the guest's own and not a StayFix line, that starts with
 * its title in bold on a line of its own. Never a team note (those are drawn apart, TeamNotes).
 * Papers never go through the composer, so a message on its way (`Mine` from `outgoing`) is never one.
 */
const isPaper = (m: Message) => !m.internal && m.role !== "guest" && m.role !== "system" && /^\*\*[^*\n]+\*\*\n/.test(m.text);

function Paper({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-border bg-background px-4 py-3 text-base whitespace-pre-wrap">
      <ChatText text={text} />
    </div>
  );
}

/** Photos the guest sent; each opens full size. */
function Photos({ refs }: { refs: AttachmentRef[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {refs.map((a) => (
        <Photo key={a.id} src={`${API_URL}/attachments/${a.id}?staff=${encodeURIComponent(ME.id)}`} />
      ))}
    </div>
  );
}

function Photo({ src }: { src: string }) {
  const [broken, setBroken] = useState(false);
  if (broken)
    return (
      <span role="img" aria-label="Photo from the guest" className="flex size-[104px] items-center justify-center rounded-2xl bg-muted text-muted-foreground">
        <ImageIcon />
      </span>
    );
  return (
    <a href={src} target="_blank" rel="noreferrer" className="block size-[104px] overflow-hidden rounded-2xl bg-muted">
      <img src={src} alt="Photo from the guest" loading="lazy" onError={() => setBroken(true)} className="size-full object-cover" />
    </a>
  );
}

/** What "Share with everyone" puts in the box: the question and Fixie's answer, to read before sending. */
function shareText(question: Message | undefined, answer: Message): string {
  return question ? `I asked Fixie: “${question.text}”\nFixie: ${answer.text}` : `Fixie: ${answer.text}`;
}

/**
 * A private exchange with Fixie: the viewer's question or Fixie's answer, read by nobody else.
 * Marked "Only you" with the lock, on the light grey; Fixie's answer offers "Share with everyone", which
 * puts it in the box for the person to read and send (to the guest too).
 */
function PrivateNote({ m, pending, onRetry, onShare }: { m?: Message; pending?: Outgoing; onRetry?: () => void; onShare?: () => void }) {
  const fixie = m?.role === "agent";
  const who = fixie ? "Fixie" : "You";
  const at = m?.createdAt ?? pending!.at;
  return (
    <div className={cn(BUBBLE_MAX, "flex gap-3", pending?.sending && "opacity-70")}>
      <span className="w-8 shrink-0">{fixie ? <FixieAvatar className="size-8" /> : <PersonAvatar name={ME.name} />}</span>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <span className="flex min-h-6 items-center gap-2 text-sm text-muted-foreground">
          <span className="font-medium">{who}</span> · {clock(at)}
          <span className="inline-flex items-center gap-1">
            <LockIcon aria-hidden="true" />
            Only you
          </span>
        </span>
        <div className={cn("rounded-2xl rounded-bl-md px-4 py-3 whitespace-pre-wrap text-foreground", TEAM_ONLY_SURFACE)}>
          <ChatText text={m?.text ?? pending!.text} />
        </div>
        {pending?.error && <NotSent error={pending.error} onRetry={onRetry!} />}
        {onShare && (
          <QuietButton size="sm" onClick={onShare}>
            Share with everyone
          </QuietButton>
        )}
      </div>
    </div>
  );
}
