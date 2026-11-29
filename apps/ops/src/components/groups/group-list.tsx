import type { BoardView, CaseCard, GroupActivity } from "@stayfix/contracts";
import { BuildingIcon, ChevronRightIcon, SearchIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { FOCUS_RING } from "@/components/shell/buttons";
import { ROW_OPENS, RowChevron } from "@/components/shell/rows";
import { Status } from "@/components/shell/status";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { ME } from "@/lib/api";
import { clock, firstName, groupName } from "@/lib/format";
import { useBoardQuery, usePanel } from "@/lib/panel";
import { boardCasesQuery } from "@/lib/queries";
import { unreadCount, useSeen } from "@/lib/seen";

/**
 * One row of the list: a case's group, or a guest only chatting with Fixie. `need`: the group needs
 * the viewer (its time is the api's "waiting 3 min" in the accent); `muted`: closed today or only
 * chatting, at the end of the list in the secondary colour.
 */
export type GroupRow = {
  key: string;
  /** What opening the row opens. */
  open: { caseId: string } | { conversationId: string };
  /** What happened ("Wi-Fi not working"): the row's second line, never its name. */
  title: string;
  place: string;
  /** The case's number ("C-142"); none for a guest only chatting. */
  caseKey?: string;
  /** The guest's full name, for the mark and the search; null for a team case. */
  guest: string | null;
  activity?: GroupActivity;
  /** When it last moved, for the order and the time when there is no message. */
  at: string;
  need?: string;
  /** Who it waits for ("Lena, for 12 min"): the row's second line when nobody has said anything yet. */
  line: string;
  muted?: boolean;
  /** A guest only chatting with Fixie, no case. */
  chat?: boolean;
  /** Who handles it (a case only). */
  handler?: CaseCard["handler"];
};

/** Where a row stands in the list, top to bottom. */
export type Section = "yours" | "open" | "fixie" | "team" | "closed" | "answered";

export const SECTIONS: { id: Section; title: string; folded?: boolean }[] = [
  { id: "yours", title: "Yours" },
  { id: "open", title: "Open · needs someone" },
  { id: "fixie", title: "Fixie is handling" },
  { id: "team", title: "With the team" },
  { id: "closed", title: "Closed today", folded: true },
  { id: "answered", title: "Answered by Fixie", folded: true },
];

export const sectionOf = (r: GroupRow, me: string): Section => {
  if (r.chat) return "answered";
  if (r.muted) return "closed";
  const h = r.handler;
  if (h?.state === "person" && h.person?.id === me) return "yours";
  if (h?.state === "needs_someone" || (!h && r.need)) return "open";
  if (h?.state === "fixie") return "fixie";
  return "team";
};

/** Every row, newest activity first; `sectioned` puts them in the list's sections, in order. */
export function rowsOf(b: BoardView): GroupRow[] {
  const caseRow = (c: CaseCard, extra: Partial<GroupRow> = {}): GroupRow => ({
    key: c.caseId,
    open: c.conversationId ? { conversationId: c.conversationId } : { caseId: c.caseId },
    title: c.title,
    place: c.place,
    caseKey: c.caseKey,
    guest: c.guestName,
    activity: c.activity,
    at: [c.activity?.last?.at, c.updatedAt].filter((x): x is string => !!x).sort().at(-1)!,
    line: c.line,
    ...(c.handler ? { handler: c.handler } : {}),
    ...extra,
  });
  return [
    ...b.needsYou.map((c) => caseRow(c, { need: c.sinceWord ?? "waiting" })),
    ...[...(b.waitingForOthers ?? []), ...b.onTrack].map((c) => caseRow(c)),
    ...b.closedToday.map((c) => caseRow(c, { muted: true })),
    ...b.chatting.map(
      (c): GroupRow => ({
        key: c.conversationId,
        open: { conversationId: c.conversationId },
        title: "Answered by Fixie",
        chat: true,
        place: `${c.guestName} · ${c.place}`,
        guest: c.guestName,
        activity: c.activity,
        at: c.activity?.last?.at ?? new Date(0).toISOString(),
        line: c.line,
      }),
    ),
  ].sort((a, b) => b.at.localeCompare(a.at));
}

export function sectioned(rows: GroupRow[], me: string): { section: (typeof SECTIONS)[number]; rows: GroupRow[] }[] {
  return SECTIONS.map((section) => ({ section, rows: rows.filter((r) => sectionOf(r, me) === section.id) })).filter((g) => g.rows.length > 0);
}

/**
 * The console's left panel as a list of groups, like a messenger's chat list: the search on top,
 * then the sections, each with its count and a fold.
 */
export function GroupList({ rows, me, isOpen, onOpen }: { rows: GroupRow[]; me: string; isOpen: (r: GroupRow) => boolean; onOpen: (r: GroupRow) => void }) {
  const [q, setQ] = useState("");
  const [folded, setFolded] = useState<Partial<Record<Section, boolean>>>({});
  const seen = useSeen();
  const groups = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const kept = words.length
      ? rows.filter((r) => {
          const hay = `${r.title} ${r.place} ${r.caseKey ?? ""} ${r.guest ?? ""} ${r.activity?.last?.text ?? ""} ${r.line}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        })
      : rows;
    return sectioned(kept, me);
  }, [q, rows, me]);
  const searching = q.trim().length > 0;
  return (
    <div className="flex flex-col">
      <label className="relative mx-10 mb-4 flex items-center text-base text-muted-foreground">
        <SearchIcon className="pointer-events-none absolute left-3" aria-hidden="true" />
        <span className="sr-only">Search the groups</span>
        {/* A field (DESIGN.md §3.6): its own border, darker on focus. */}
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search"
          className="h-11 w-full min-w-0 rounded-xl border border-foreground/20 bg-background pr-3 pl-10 text-foreground outline-none placeholder:text-muted-foreground focus:border-foreground/60"
        />
      </label>
      <div className="flex flex-col gap-6 px-10 pb-8">
        {groups.map(({ section, rows: inIt }) => {
          const closed = !searching && (folded[section.id] ?? !!section.folded);
          return (
            <section key={section.id} aria-label={section.title}>
              <button
                type="button"
                aria-expanded={!closed}
                onClick={() => setFolded((f) => ({ ...f, [section.id]: !closed }))}
                className="flex h-8 w-full cursor-pointer items-center gap-2 px-3 text-left text-sm font-medium text-muted-foreground hover:text-foreground"
              >
                <span>{section.title}</span>
                <span className="font-normal">{inIt.length}</span>
                <RowChevron down={closed} up={!closed} className="mr-0 ml-auto" />
              </button>
              {!closed && (
                <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
                  {inIt.map((r) => (
                    <li key={r.key}>
                      <Row r={r} section={section.id} selected={isOpen(r)} unread={r.muted ? 0 : unreadCount(r.activity?.unreadAt, seen[r.activity?.conversationId ?? ""])} onOpen={() => onOpen(r)} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
        {groups.length === 0 && <p className="px-3 pt-6 text-base text-muted-foreground">{searching ? `No group matches “${q.trim()}”.` : "Nobody is needed anywhere right now."}</p>}
      </div>
    </div>
  );
}

function Row({ r, section, selected, unread, onOpen }: { r: GroupRow; section: Section; selected: boolean; unread: number; onOpen: () => void }) {
  const last = r.activity?.last;
  const h = r.handler;
  // Only what the section does not already say: a colleague's name in "With the team", the job's taker or phase where a person works on it.
  const who = section === "team" && h?.state === "person" && h.person ? firstName(h.person.name) : null;
  // Fixie keeps the chat while a job waits for someone to take it: that job, said on the row.
  const job = h?.job && (section === "yours" || section === "team" || (section === "fixie" && !h.person)) ? h.job : null;
  const aside = [who, job].filter(Boolean).join(" · ");
  return (
    // A row that opens the group (DESIGN.md §3.6), without a chevron: the open one keeps the grey, and the words use the right gutter.
    <button type="button" data-row-opens="" aria-current={selected ? "true" : undefined} onClick={onOpen} className={cn(ROW_OPENS, "flex items-center gap-3 py-3 pr-3 text-left")}>
      <Mark guest={r.guest} muted={r.muted} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-3">
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className={cn("min-w-0 truncate text-base font-medium", r.muted && "font-normal text-muted-foreground")}>{groupName(r.place, r.caseKey)}</span>
            {aside && <span className="min-w-0 shrink-[3] truncate text-sm text-muted-foreground">{aside}</span>}
          </span>
          <span className="shrink-0 text-sm text-muted-foreground">{clock(r.at)}</span>
        </span>
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {section !== "answered" && <span className="text-foreground">{r.title} · </span>}
            {last?.teamOnly && "Team only · "}
            {last ? `${last.who}: ${last.text}` : r.line}
          </span>
          {/* What needs the viewer: the attention mark (DESIGN.md §3.7). */}
          {r.need && <Status tone="attention">{r.need}</Status>}
          {/* Unread is a count, not a status: a light grey circle (not a mark, not the accent). */}
          {unread > 0 && (
            <span aria-label={`${unread} unread`} className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-muted px-2 text-sm font-medium text-foreground">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

/**
 * The Cases list folded to its 60px rail: the chevron that brings it back, how many need someone,
 * then one face per group in the list's order, the open one ringed.
 */
export function CasesRail({ onExpand }: { onExpand: () => void }) {
  const panel = usePanel();
  const { data } = useQuery(boardCasesQuery(useBoardQuery()));
  const rows = data ? rowsOf(data) : [];
  const me = ME.id;
  const isOpen = (r: GroupRow) => !panel.fixie && ("caseId" in r.open ? panel.case === r.open.caseId : panel.chat === r.open.conversationId);
  const onOpen = (r: GroupRow) => ("caseId" in r.open ? panel.openCase(r.open.caseId) : panel.openChat(r.open.conversationId));
  const seen = useSeen();
  const groups = sectioned(rows, me).filter((g) => !g.section.folded);
  const needed = rows.filter((r) => sectionOf(r, me) === "open").length;
  return (
    <nav aria-label="Cases" className="flex w-[60px] shrink-0 flex-col items-center rounded-2xl border border-border bg-background">
      <button type="button" title="Show the cases next to the case" aria-label="Show the cases next to the case" onClick={onExpand} className={cn("mt-4 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground", FOCUS_RING)}>
        <ChevronRightIcon aria-hidden="true" />
      </button>
      {needed > 0 && (
        <span title={`Needs someone · ${needed}`} className="mt-3 flex flex-col items-center gap-1 text-center">
          <Status tone="hold" size="compact" className="px-2">
            {needed}
          </Status>
          <span className="text-[11px] leading-tight text-muted-foreground">Needs someone</span>
        </span>
      )}
      <div className={cn("mt-3 flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto pb-4 [scrollbar-width:none]")}>
        {groups.map(({ section, rows: inIt }, i) => (
          <div key={section.id} className={cn("flex w-full flex-col items-center gap-2 pt-2", i > 0 && "border-t border-border")}>
            {inIt.map((r) => {
              const unread = unreadCount(r.activity?.unreadAt, seen[r.activity?.conversationId ?? ""]);
              const open = isOpen(r);
              const label = [r.guest, groupName(r.place, r.caseKey), r.title, r.need, unread ? `${unread} unread` : null].filter(Boolean).join(" · ");
              return (
                <button key={r.key} type="button" title={label} aria-label={label} aria-current={open ? "true" : undefined} onClick={() => onOpen(r)} className={cn("relative shrink-0 cursor-pointer rounded-full p-0.5", open ? "ring-2 ring-foreground" : "hover:ring-2 hover:ring-border", FOCUS_RING)}>
                  <Mark guest={r.guest} small />
                  {section.id === "open" && <span aria-hidden="true" className="absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-background bg-foreground" />}
                  {unread > 0 && <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-background bg-primary" />}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </nav>
  );
}

/** The group's mark: the guest's avatar, or the building for a case no guest reported. */
function Mark({ guest, muted, small }: { guest: string | null; muted?: boolean; small?: boolean }) {
  const size = small ? "size-10" : "size-12";
  if (guest) return <PersonAvatar name={guest} className={cn(size, muted && "opacity-60")} />;
  return (
    <span aria-hidden="true" className={cn(size, "flex shrink-0 items-center justify-center rounded-full border border-border bg-background text-base font-medium", muted ? "text-muted-foreground" : "text-foreground")}>
      <BuildingIcon />
    </span>
  );
}

