import type { PanelCase, FixCallout, GroupMember } from "@stayfix/contracts";
import { ChevronLeftIcon, CloseIcon, SidebarIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import { CaseLoading, PanelMessage } from "@/components/case/case-panel";
import { isClosed, useReopen } from "@/components/case/closed";
import { Callout } from "@/components/case/fix-tab";
import { PeopleMenu } from "@/components/case/people-menu";
import { calloutKey } from "@/components/case/lead-callout";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { Room } from "@/components/messages/room";
import { buttonClass, LINK, PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { ExpandButton, SCROLL } from "@/components/shell/panel";
import { Status, TEAM_ONLY_SURFACE } from "@/components/shell/status";
import { WorkPanel } from "./work-panel";
import { useHandBack, useTakeIt } from "@/components/messages/room";
import { ApiError, ME, reasonSentence, send } from "@/lib/api";
import { caseApartmentQuery, caseStayQuery, caseViewQuery, caseWorkQuery } from "./queries";
import { ApartmentTab, History, PlaybookSection, StayTab } from "./team-panel";
import { useReadFailure } from "@/lib/reach";
import { CantReach, StaleNote, useShellLine } from "@/components/shell/unreachable";
import { firstName } from "@/lib/format";
import { RefundDecision } from "@/components/case/refund-callout";
import { useBoardQuery, usePanel } from "@/lib/panel";
import { caseQuery, messagesQuery } from "@/lib/queries";
import { markSeen } from "@/lib/seen";

import { MyJob, myJobOf, worksOnCase } from "@/components/groups/my-job";
import { MySharingBar } from "@/components/jobs/location-sharing";
import { TeamNotes } from "@/components/groups/team-notes";
import { callsQuery } from "@/lib/use-live-call";
import { LiveCall } from "./live-call";
import { apartmentPlanQuery } from "@/components/apartments/queries";

/**
 * One case as one group. The panel is the chat: a top row with the name, what happened, the guest's
 * stay and the status word, then who is in the group (avatars) and the button that opens the team's
 * own drawer (Work, Stay, Apartment). Under it what needs the viewer now is a slim bar (the board's own
 * choice), then one timeline of everything, messenger style (the full width; only the bubbles have a
 * maximum): everyone's messages, the work's events as compact lines, open decisions as cards where
 * they arose. The drawer docks beside the chat on a wide panel and lies over it on a narrower one; it
 * remembers per viewer whether it was open.
 */
export function CaseGroup({
  caseId,
  onClose,
  sharing = true,
}: {
  caseId: string;
  /** The host page can fold the panel away (Board): a × in the top row. */
  onClose?: () => void;
  /** The technician's "Sharing your location" line on top; off where the page shows its own (Board). */
  sharing?: boolean;
}) {
  const { data: d, error, dataUpdatedAt, failureCount, failureReason, refetch } = useQuery(caseQuery(caseId, useBoardQuery()));
  // its own line only when its own read fails while the rest is fine (else the shell says it once).
  const read = useReadFailure({ failureCount, failureReason, dataUpdatedAt });
  const shellSays = !!useShellLine();
  const staleSince = d && read.shown && !shellSays ? read.since : null;
  const { data: messages } = useQuery({ ...messagesQuery(d?.conversationId ?? ""), enabled: !!d });
  // Open is read: the group's newest message is seen while it is on screen.
  const newest = messages?.at(-1)?.createdAt;
  useEffect(() => {
    if (d?.conversationId) markSeen(d.conversationId, newest ?? new Date().toISOString());
  }, [d?.conversationId, newest]);

  // Nothing to show and the server cannot be reached: it keeps trying, and the group fills by itself.
  if (!d && read.failing) return <CantReach className={cn(WIDE_COLUMN, "flex flex-col items-start gap-2 pt-24")} server={read.serverDown} onRetry={() => void refetch()} />;
  // A refusal replaces the case only when there is nothing to show; it is not retried.
  // Not there, or another manager's (the api answers both alike): nothing of it is shown.
  if (!d && error instanceof ApiError && error.status === 404) return <PanelMessage title="This case is not on your board." />;
  if (!d && error) return <PanelMessage title="This case did not load" body={reasonSentence(error.message)} />;
  if (!d) return <CaseLoading />;
  return <GroupView d={d} caseId={caseId} staleSince={staleSince} onClose={onClose} sharing={sharing} />;
}

/** The chat's column (messenger style): the panel's whole width, the panel's side padding. */
const WIDE_COLUMN = "w-full px-10 max-md:px-4";
/** Wide enough for the chat and the drawer side by side: below it the drawer lies over the chat. */
const DOCK_WIDTH = 1080;
const DRAWER_KEY = "stayfix.drawer";
type DrawerTab = "fix" | "stay" | "apartment" | "playbook";
const DRAWER_TABS: { id: DrawerTab; label: string }[] = [
  { id: "fix", label: "Work" },
  { id: "stay", label: "Stay" },
  { id: "apartment", label: "Apartment" },
  { id: "playbook", label: "Playbook" },
];

/** The team panel's tab the viewer read last (the one button opens on it). */
const TAB_KEY = "stayfix.team-tab";
const lastTab = (): DrawerTab => {
  try {
    const t = localStorage.getItem(TAB_KEY);
    return t === "stay" || t === "apartment" || t === "playbook" ? t : "fix";
  } catch {
    return "fix";
  }
};
const rememberTab = (t: DrawerTab) => {
  try {
    localStorage.setItem(TAB_KEY, t);
  } catch {
    /* not remembered: a private window */
  }
};

/** The width of an element, followed as it changes (the panel is dragged, the window resized). */
function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** Whether this viewer keeps the drawer open beside a wide chat (remembered per browser; open by default). */
function useKeptOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(DRAWER_KEY) !== "closed";
    } catch {
      return true;
    }
  });
  const set = (next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem(DRAWER_KEY, next ? "open" : "closed");
    } catch {
      /* not remembered: a private window */
    }
  };
  return [open, set];
}

/**
 * The drawer's state from the address and the viewer's habit. `tab=fix` (Work), `tab=stay` or
 * `tab=apartment` opens it on that tab: "Open Work", a ticket's link.
 * `tab=chat` closes it. Without a tab it stands open on Work beside a wide chat when the viewer
 * keeps it open; a narrow panel opens it only when asked.
 */
function useDrawer(wide: boolean) {
  const panel = usePanel();
  const [kept, setKept] = useKeptOpen();
  const asked = panel.tab === "fix" || panel.tab === "stay" || panel.tab === "apartment" || panel.tab === "playbook" ? panel.tab : null;
  const open = asked ? true : panel.tab === "chat" ? false : wide && kept;
  const tab: DrawerTab = asked ?? lastTab();
  return {
    open,
    tab,
    show: (t: DrawerTab) => {
      setKept(true);
      rememberTab(t);
      panel.setTab(t);
    },
    close: () => {
      // Closing over a narrow chat is not the viewer's habit beside a wide one: only a wide close is remembered.
      if (wide) setKept(false);
      panel.setTab("chat");
    },
  };
}

/** An open refund that waits for this person's OK. */
const waitsForMe = (r: PanelCase["refunds"][number]) => r.status === "open" && (r.decide ? r.decide.you : r.decider !== "lead" || r.waitingFor.some((l) => l.id === ME.id));

function GroupView({ d, caseId, staleSince, onClose, sharing }: { d: PanelCase; caseId: string; staleSince: number | null; onClose?: () => void; sharing: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const wide = useWidth(root) >= DOCK_WIDTH;
  const drawer = useDrawer(wide);
  const { data: callsOn } = useQuery(callsQuery);
  const waitingRefunds = d.refunds.filter(waitsForMe).length;
  // Where focus was when the drawer opened over the chat: it goes back there when it closes.
  const opener = useRef<HTMLElement | null>(null);
  const overlay = drawer.open && !wide;
  useEffect(() => {
    if (!overlay) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => opener.current?.focus();
  }, [overlay]);
  // Over the chat the drawer is a modal dialog: Escape closes it only when nothing inside it
  // (a menu, "Add a job") took the key first, and Tab stays inside it.
  const onOverlayKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      e.stopPropagation();
      drawer.close();
      return;
    }
    if (e.key !== "Tab") return;
    const all = e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled]), [href], textarea, input, select, [tabindex]:not([tabindex='-1'])");
    const first = all[0];
    const last = all[all.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const body = (
    <DrawerBody d={d} caseId={caseId} tab={drawer.tab} waitingRefunds={waitingRefunds} onTab={drawer.show} onClose={drawer.close} autoFocusClose={overlay} />
  );
  return (
    <div ref={root} className="@container relative flex min-h-0 flex-1">
      {/* The chat column: the toolbar spans only it; the team's panel is its own full-height column. */}
      <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
        <TopRow d={d} drawer={drawer} waitingRefunds={waitingRefunds} onClose={onClose} />
        {sharing && (
          <div className={cn(WIDE_COLUMN, "empty:hidden shrink-0 pt-4")}>
            <MySharingBar />
          </div>
        )}
        {staleSince && <StaleNote since={staleSince} className={cn(WIDE_COLUMN, "flex items-start gap-3 pt-4 text-base leading-6 text-warning")} />}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {callsOn && d.card.origin === "guest" && <LiveCall conversationId={d.conversationId} className={WIDE_COLUMN} />}
          <Pinned d={d} onOpenWork={() => drawer.show("fix")} />
          <GroupRoom d={d} />
        </div>
      </div>
        {/* Wide: the drawer docks beside the chat, which narrows; nothing is covered. */}
        {drawer.open && wide && (
          <aside id="case-drawer" aria-label="Team panel, team only" className={cn("flex min-h-0 w-[440px] shrink-0 flex-col border-l border-border", TEAM_ONLY_SURFACE)}>
            {body}
          </aside>
        )}
        {/* Narrower: it lies over the chat, from the right. */}
        {overlay && (
          <div id="case-drawer" role="dialog" aria-modal="true" aria-label="Team panel, team only" onKeyDown={onOverlayKey} className="absolute inset-y-0 right-0 z-20 flex w-[min(440px,100%)] flex-col border-l border-border bg-background shadow-lg">
            <div className={cn("flex min-h-0 flex-1 flex-col", TEAM_ONLY_SURFACE)}>{body}</div>
          </div>
        )}
    </div>
  );
}

/**
 * The team's own drawer: Work (the decision that matters first, the steps, the next jobs and their
 * actions), Stay and Apartment. Its first line says it once: only the team sees it.
 */
function DrawerBody({ d, caseId, tab, waitingRefunds, onTab, onClose, autoFocusClose }: { d: PanelCase; caseId: string; tab: DrawerTab; waitingRefunds: number; onTab: (t: DrawerTab) => void; onClose: () => void; autoFocusClose: boolean }) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const shown = DRAWER_TABS.filter((t) => t.id !== "stay" || d.card.origin === "guest");
  const onKey = (e: KeyboardEvent) => {
    const i = shown.findIndex((t) => t.id === tab);
    const next = e.key === "ArrowRight" ? (i + 1) % shown.length : e.key === "ArrowLeft" ? (i + shown.length - 1) % shown.length : -1;
    if (next < 0) return;
    e.preventDefault();
    onTab(shown[next]!.id);
    tabs.current[next]?.focus();
  };
  return (
    <>
      <div className="flex h-16 shrink-0 items-center gap-2 border-b border-border px-6">
        <div role="tablist" aria-label="The team's own views" onKeyDown={onKey} className="flex flex-1 gap-6">
          {DRAWER_TABS.filter((t) => t.id !== "stay" || d.card.origin === "guest").map((t, i) => (
            <button
              key={t.id}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              id={`case-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls="case-tabpanel"
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => onTab(t.id)}
              className={cn(
                "-mb-px flex h-16 shrink-0 cursor-pointer items-center gap-1 border-b-2 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                tab === t.id ? "border-foreground font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
              {t.id === "fix" && tab !== "fix" && waitingRefunds > 0 && <span role="img" aria-label="a refund needs your OK" className="ml-1 inline-block size-2 rounded-full bg-primary" />}
            </button>
          ))}
        </div>
        <QuietButton size="sm" autoFocus={autoFocusClose} aria-label="Close" title="Close" className="size-9 px-0" onClick={onClose}>
          <CloseIcon aria-hidden="true" />
        </QuietButton>
      </div>
      <div id="case-tabpanel" role="tabpanel" aria-labelledby={`case-tab-${tab}`} className={cn("min-h-0 flex-1 overflow-y-auto", SCROLL)}>
        <p className="px-6 pt-4 text-sm text-muted-foreground">Only your team sees this.</p>
        {tab === "fix" ? (
          <WorkPanel d={d} notes={d.card.origin === "guest" ? <TeamNotes conversationId={d.conversationId} /> : undefined} />
        ) : tab === "playbook" ? (
          <>
            <WorkPlaybook caseId={caseId} guestFirst={d.card.guestName?.split(" ")[0] ?? null} />
            <WorkHistory caseId={caseId} />
          </>
        ) : tab === "stay" ? (
          <StayOf caseId={caseId} decisions={d.refunds} />
        ) : (
          <ApartmentOf caseId={caseId} />
        )}
      </div>
    </>
  );
}

/** "Take it": shown while the case needs someone and Fixie still holds the chat. */
function TakeItButton({ conversationId, inRoom }: { conversationId: string; inRoom: boolean }) {
  const takeIt = useTakeIt(conversationId, inRoom);
  return (
    <PrimaryButton size="sm" className="shrink-0 max-md:hidden" disabled={takeIt.isPending} onClick={() => takeIt.mutate()}>
      Take it
    </PrimaryButton>
  );
}

/** "Hand back to Fixie": shown while a colleague answers the guest. */
function HandBackButton({ conversationId }: { conversationId: string }) {
  const handBack = useHandBack(conversationId);
  return (
    <QuietButton size="sm" className="shrink-0 max-md:hidden" disabled={handBack.isPending} onClick={() => handBack.mutate()}>
      Hand back to Fixie
    </QuietButton>
  );
}

/**
 * The panel's one top row: the name, what happened, the guest's stay and the status word
 * (cut short when there is no room, whole on hover); who is in the group as avatars; the buttons that
 * open the drawer; expand.
 */
function TopRow({ d, drawer, waitingRefunds, onClose }: { d: PanelCase; drawer: ReturnType<typeof useDrawer>; waitingRefunds: number; onClose?: () => void }) {
  const panel = usePanel();
  const members = d.group?.members ?? [];
  const code = d.unitCode && d.card.place === d.unitCode ? d.unitCode : null;
  // The subtitle without the place: the name says it already.
  const rest = d.subtitle
    .split(" · ")
    .filter((x) => x !== d.card.place)
    .join(" · ");
  const waits = d.closed ? undefined : d.waitingFor?.[0];
  const tone = waits ? (waits.you ? "attention" : "open") : d.statusTone === "waiting" ? "attention" : d.statusTone === "stuck" ? "hold" : d.closed ? "done" : "open";
  const word = waits?.label ?? d.status;
  const line = [`${d.card.place}${d.card.caseKey ? ` · ${d.card.caseKey}` : ""}`, d.card.title, rest, word].filter(Boolean).join(" · ");
  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border px-6 @[640px]:px-10">
      {/* A phone shows one panel: back to the list. */}
      <button type="button" aria-label="Back to the list" onClick={panel.close} className={cn(buttonClass("outlined", "sm"), "size-9 px-0 md:hidden")}>
        <ChevronLeftIcon />
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-3" title={line}>
        {/* The name gives way before the faces and buttons do (a phone): it truncates, nothing overlaps. */}
        <h2 className="min-w-0 truncate text-lg leading-snug font-bold tracking-[-0.015em] @min-[480px]:shrink-0">
          {code ? (
            <Link to="/apartments/$code" params={{ code }} search={(s) => ({ ...s, view: undefined })} className={LINK}>
              {code}
            </Link>
          ) : (
            d.card.place
          )}
          {d.card.caseKey && <span> · {d.card.caseKey}</span>}
        </h2>
        <p className="min-w-0 truncate text-base @max-[759px]:hidden">
          <span className="font-medium">{d.card.title}</span>
          {rest && <span className="text-muted-foreground"> · {rest}</span>}
        </p>
        <span className="flex min-w-0 @max-[479px]:hidden">
          <Status tone={tone} className="min-w-0 shrink">
            <span className="truncate">{word}</span>
          </Status>
        </span>
      </div>
      {d.card.origin === "guest" && d.mode !== "agent" && !isClosed(d) && <HandBackButton conversationId={d.conversationId} />}
      {d.card.origin === "guest" && d.mode === "agent" && d.card.handler?.state === "needs_someone" && !isClosed(d) && <TakeItButton conversationId={d.conversationId} inRoom={d.members.some((m) => m.id === ME.id)} />}
      {/* Who is in the group: their avatars; one button, it opens the people menu (add someone, join, leave). */}
      {members.length > 0 && <PeopleMenu conversationId={d.conversationId} members={d.members} roles={members} label={`In this group: ${membersLine(members)}. Add someone.`} trigger={<Members members={members} />} />}
      {/* One way into the team's panel: an icon button, pressed while it is open; it opens on the tab read last. */}
      <QuietButton
        size="sm"
        aria-label={waitingRefunds > 0 ? "Team panel (a refund needs your OK)" : "Team panel"}
        title="Team panel"
        aria-pressed={drawer.open}
        aria-controls="case-drawer"
        className={cn("relative size-9 shrink-0 px-0", drawer.open && "bg-muted")}
        onClick={() => (drawer.open ? drawer.close() : drawer.show(drawer.tab))}
      >
        <SidebarIcon aria-hidden="true" />
        {!drawer.open && waitingRefunds > 0 && <span aria-hidden="true" className="absolute top-1 right-1 inline-block size-2 rounded-full bg-primary" />}
      </QuietButton>
      <ExpandButton />
      {onClose && (
        <button type="button" aria-label="Close this case" title="Close this case" onClick={onClose} className={cn(buttonClass("outlined", "sm"), "size-9 shrink-0 px-0 max-md:hidden")}>
          <CloseIcon aria-hidden="true" />
        </button>
      )}
    </header>
  );
}

/** How the members row names everyone, for the button's label and tooltip: "Anna · guest, Fixie · AI assistant, answering". */
function membersLine(members: GroupMember[]): string {
  return members.map((m) => `${memberName(m)} · ${m.role}${m.answering ? ", answering" : ""}`).join(", ");
}
const memberName = (m: GroupMember) => (m.side === "fixie" ? "Fixie" : firstName(m.name));

const SHOWN = 4;

/**
 * The group's members in the top row: avatars only, a slightly overlapping stack (photo, else
 * the illustrated face; Fixie its own mark); who answers the guest has a ring and stands on top. Past
 * four, "+N". Each one's name and role show under the stack on hover and on keyboard focus;
 * the button's label says them too. The whole stack is the people menu's button.
 */
function Members({ members }: { members: GroupMember[] }) {
  const shown = members.length > SHOWN ? members.slice(0, SHOWN - 1) : members;
  const more = members.length - shown.length;
  const ring = (m: GroupMember) => cn("ring-2", m.answering ? "ring-foreground" : "ring-background");
  return (
    <>
      <span className="flex items-center">
        {shown.map((m, i) => (
          <span key={m.id} className={cn("flex shrink-0 rounded-full", i > 0 && "-ml-1", m.answering && "relative z-10")}>
            {m.side === "fixie" ? <FixieAvatar className={cn("size-8 rounded-full", ring(m))} /> : <PersonAvatar name={m.name} avatarUrl={m.avatarUrl} className={ring(m)} />}
          </span>
        ))}
        {more > 0 && <span className="-ml-1 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium ring-2 ring-background">+{more}</span>}
      </span>
      {/* The tooltip: on hover and on keyboard focus of the button (the `group` on the trigger). */}
      <span aria-hidden="true" className="pointer-events-none absolute top-full right-0 z-30 mt-2 hidden min-w-56 flex-col gap-1 rounded-xl border border-border bg-popover px-3 py-2 text-left text-sm font-normal text-popover-foreground shadow-md group-hover:flex group-focus-visible:flex group-aria-expanded:hidden">
        {members.map((m) => (
          <span key={m.id} className="whitespace-nowrap">
            <span className="font-medium">{memberName(m)}</span>
            <span className="text-muted-foreground">
              {" "}
              · {m.role}
              {m.answering && ", answering"}
            </span>
          </span>
        ))}
      </span>
    </>
  );
}

/**
 * What needs the viewer now, pinned under the header: the board's own choice (the callout the api
 * leads with), else the viewer's own job (a technician's accept, time, hold, done). Nothing is
 * pinned when nothing waits for the viewer.
 */
/**
 * The pinned card shows the panel's one filled button (DESIGN.md principle 4): the box's Send is then
 * outlined, also with text in it. True when a card is pinned with a filled button.
 */
function pinnedPrimary(d: PanelCase): boolean {
  if (isClosed(d)) return false;
  if (myJobOf(d)) return true;
  const need = d.card.needsYou?.reason;
  const forViewer = d.card.next !== "other" && d.card.next !== "none";
  const asksRefund = d.fix.callouts.some((c) => c.kind === "refund_request");
  if (forViewer && asksRefund && (need === "refund" || need === "guest_waiting")) return d.refunds.some(waitsForMe) || !d.refunds.some((r) => r.status === "open");
  if (d.refunds.some(waitsForMe)) return true;
  const lead = d.fix.lead ? d.fix.callouts.find((c) => calloutKey(c) === d.fix.lead) : undefined;
  // The guest's words after "is it fixed?" are the decision itself: pinned with its buttons.
  if (lead?.kind === "guest_answered") return true;
  if (forViewer && need === "guest_waiting") return false;
  return !!lead && lead.kind !== "nothing_needed" && lead.kind !== "unassigned";
}

function Pinned({ d, onOpenWork }: { d: PanelCase; onOpenWork: () => void }) {
  const lead = d.fix.lead ? d.fix.callouts.find((c) => calloutKey(c) === d.fix.lead) : undefined;
  const refundAsk = d.fix.callouts.find((c) => c.kind === "refund_request");
  const openRefund = d.refunds.find((r) => r.status === "open");
  const mine = myJobOf(d);
  const closed = isClosed(d);
  const { canReopen, reopen, reopening } = useReopen(d);
  const need = d.card.needsYou?.reason;
  const forViewer = d.card.next !== "other" && d.card.next !== "none";
  let card: ReactNode = null;
  if (closed) card = canReopen ? <ClosedLine onReopen={reopen} busy={reopening} /> : null;
  // The board's own choice: a guest waiting is what the board shows the
  // case by; other needs are the callout the api leads with; else the viewer's own job.
  // Someone with an open job of the case (a technician) sees their job first: it is what they do here.
  else if (mine) card = <MyJob d={d} job={mine} />;
  // What the guest wrote after "is it fixed?" waits for this decision, not for a reply: "It is
  // not fixed" / "It is fixed" are pinned even while the board shows the case as a guest waiting.
  else if (lead?.kind === "guest_answered") card = <Callout key={calloutKey(lead)} c={lead} d={d} primary />;
  // A refund that waits for the viewer is decided where it stands: propose, approve, another amount or decline.
  else if (forViewer && (need === "refund" || need === "guest_waiting") && refundAsk) card = <Callout key={calloutKey(refundAsk)} c={refundAsk} d={d} primary />;
  // A refund someone proposed from the room (a colleague, Fixie) with no guest's ask behind it: its own card.
  else if (openRefund && waitsForMe(openRefund)) card = <RefundDecision refund={openRefund} guest={d.card.guestName ? firstName(d.card.guestName) : "the guest"} primary />;
  else if (forViewer && (need === "guest_waiting" || need === "refund")) card = <Need d={d} />;
  // Who takes a job is decided in the to-do (Work), not in a card over the chat.
  else if (lead && lead.kind !== "nothing_needed" && lead.kind !== "suggestion" && lead.kind !== "unassigned") card = <Callout key={calloutKey(lead)} c={lead} d={d} primary />;
  else if (forViewer && need) card = <Need d={d} />;
  if (!card) return null;
  // A slim bar in the timeline's column: the need and, on its right, the way to Work, which has
  // the whole picture (the steps, the next jobs). At most about half the panel: the timeline stays in view.
  return (
    <div className={cn(WIDE_COLUMN, "shrink-0 pt-4")}>
      <div className={cn("flex max-h-[40vh] items-start gap-4 overflow-y-auto rounded-2xl border border-border py-3 pr-3 pl-4 max-md:[&_button]:h-10 max-md:[&_button]:px-4", SCROLL)}>
        <div className="min-w-0 flex-1 self-center">{card}</div>
        {!closed && (
          <QuietButton size="sm" className="shrink-0" onClick={onOpenWork}>
            Open Work
          </QuietButton>
        )}
      </div>
    </div>
  );
}

/**
 * The board's need, as its top card says it (a guest waits for an answer): the headline and the
 * sentence. A guest's answer is the box's (Fixie's draft is in it).
 */
function Need({ d }: { d: PanelCase }) {
  const need = d.card.needsYou!;
  const quote = need.quote ? `What the guest wrote: ${need.quote.original}` : undefined;
  // The board's headline names the case and its place, which the header says already: then the sentence
  // is the line (said once). A headline that says more ("Anna Nguyen asked for a person") leads it.
  const says = need.headline.startsWith(d.card.title) ? null : need.headline;
  return (
    <div className="flex items-center gap-4">
      <p className="line-clamp-2 min-w-0 flex-1" title={quote}>
        {says && <span className="font-semibold">{says} · </span>}
        <span className={says ? "text-muted-foreground" : undefined}>{need.body}</span>
      </p>
    </div>
  );
}

function ClosedLine({ onReopen, busy }: { onReopen: () => void; busy: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <span className="flex-1">This case is closed.</span>
      <QuietButton size="sm" disabled={busy} onClick={onReopen}>
        Reopen
      </QuietButton>
    </div>
  );
}

/** The group's timeline and box: the room with the work's events and decisions in it. */
function GroupRoom({ d }: { d: PanelCase }) {
  const panel = usePanel();
  const byKey = new Map(d.fix.callouts.map((c) => [calloutKey(c), c] as [string, FixCallout]));
  const suggestions = d.fix.callouts.filter((c) => c.kind === "suggestion").length;
  return (
    <Room
      conversationId={d.conversationId}
      guestName={d.card.origin === "guest" ? d.card.guestName : null}
      members={d.members}
      assignee={d.assignee ?? null}
      aiAnswering={d.mode === "agent"}
      waiting={d.guestWaiting ?? d.card.needsYou?.reason === "guest_waiting"}
      asked={d.askedToAnswer ?? (d.pulledIn ? [d.pulledIn] : [])}
      closed={isClosed(d)}
      events={d.group?.events.filter((e) => !(e.kind === "decision" && e.calloutKey && byKey.get(e.calloutKey)?.kind === "suggestion"))}
      beforeComposer={
        suggestions > 0 ? (
          <button type="button" onClick={() => panel.setTab("fix")} className="cursor-pointer self-start rounded-lg text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
            {suggestions === 1 ? "Fixie has 1 suggestion →" : `Fixie has ${suggestions} suggestions →`}
          </button>
        ) : undefined
      }
      decision={(key) => {
        const c = byKey.get(key);
        return c && c.kind !== "unassigned" ? <Callout c={c} d={d} primary={false} /> : null;
      }}
      onJob={(key) => panel.openJob(key)}
      jobTitles={d.jobTitles}
      worker={worksOnCase(d)}
      quietSend={!!pinnedPrimary(d)}
    />
  );
}

// ── The team panel's other parts ─────────────────────────────────────────────────────

/** Where the case is in its playbook: read with the Work (`/cases/:id/work`). */
function WorkPlaybook({ caseId, guestFirst }: { caseId: string; guestFirst: string | null }) {
  const { data } = useQuery(caseWorkQuery(caseId));
  if (!data) return null;
  return <div className="flex flex-col gap-6 px-6 pt-6">{<PlaybookSection progress={data.playbook} guestFirst={guestFirst} />}</div>;
}

/** What happened, oldest first. */
function WorkHistory({ caseId }: { caseId: string }) {
  const { data } = useQuery(caseWorkQuery(caseId));
  if (!data?.history.length) return null;
  return <div className="px-6 pt-6 pb-6">{<History items={data.history} />}</div>;
}

function StayOf({ caseId, decisions }: { caseId: string; decisions: PanelCase["refunds"] }) {
  const { data: view } = useQuery(caseViewQuery(caseId));
  const { data } = useQuery(caseStayQuery(caseId));
  if (!data || !view?.guest) return <p className="px-6 pt-4 text-muted-foreground">Loading…</p>;
  return <StayTab stay={data} guest={view.guest} bare decisions={decisions} />;
}

function ApartmentOf({ caseId }: { caseId: string }) {
  const { data } = useQuery(caseApartmentQuery(caseId));
  const panel = usePanel();
  const plan = useQuery({ ...apartmentPlanQuery(data?.code ?? ""), enabled: !!data }).data;
  const navigate = useNavigate();
  const qc = useQueryClient();
  if (!data) return <p className="px-6 pt-4 text-muted-foreground">Loading…</p>;
  return (
    <ApartmentTab
      bare
      apt={data}
      now={new Date()}
      plan={plan}
      onOpenPlan={(marker) => void navigate({ to: "/apartments/$code", params: { code: data.code }, search: { section: "plan", ...(marker ? { marker } : {}) } })}
      onJob={(i) => i.ticketKey && (i.caseId === caseId ? panel.openJob(i.ticketKey) : i.caseId ? panel.openCaseJob(i.caseId, i.ticketKey) : undefined)}
      onAdd={(staffId) => void send("POST", `/cases/${caseId}/members`, { staffId }).then(() => qc.invalidateQueries({ queryKey: ["case", caseId] }))}
    />
  );
}
