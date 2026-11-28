import type { BoardView, CaseCard, GroupActivity } from "@stayfix/contracts";
import { BuildingIcon, SearchIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useMemo, useState } from "react";

import { ROW_OPENS, RowChevron } from "@/components/shell/rows";
import { Status } from "@/components/shell/status";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { clock, groupName } from "@/lib/format";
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
  /** Who handles it (a case only). */
  handler?: CaseCard["handler"];
};

/** Every row in one list: the cases by their last activity, newest first; then the quiet ones (closed today, chats) by theirs. */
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
  const latest = (a: GroupRow, b: GroupRow) => b.at.localeCompare(a.at);
  const open = [...b.needsYou.map((c) => caseRow(c, { need: c.sinceWord ?? "waiting" })), ...[...(b.waitingForOthers ?? []), ...b.onTrack].map((c) => caseRow(c))].sort(latest);
  const quiet = [
    ...b.closedToday.map((c) => caseRow(c, { muted: true })),
    ...b.chatting.map(
      (c): GroupRow => ({
        key: c.conversationId,
        open: { conversationId: c.conversationId },
        title: "Answered by Fixie",
        place: `${c.guestName} · ${c.place}`,
        guest: c.guestName,
        activity: c.activity,
        at: c.activity?.last?.at ?? new Date(0).toISOString(),
        line: c.line,
      }),
    ),
  ].sort(latest);
  return [...open, ...quiet];
}

/**
 * The console's left panel as a list of groups, like a messenger's chat list: the search
 * on top, then one row per group. No sections: what needs the viewer stands first with its time in
 * the accent; closed and chatting groups end the list, muted.
 */
export function GroupList({ rows, isOpen, onOpen }: { rows: GroupRow[]; isOpen: (r: GroupRow) => boolean; onOpen: (r: GroupRow) => void }) {
  const [q, setQ] = useState("");
  const [needsSomeone, setNeedsSomeone] = useState(false);
  const seen = useSeen();
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const kept = needsSomeone ? rows.filter((r) => r.handler?.state === "needs_someone") : rows;
    if (!words.length) return kept;
    return kept.filter((r) => {
      const hay = `${r.title} ${r.place} ${r.guest ?? ""} ${r.activity?.last?.text ?? ""} ${r.line}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [q, rows, needsSomeone]);
  const waiting = rows.filter((r) => r.handler?.state === "needs_someone").length;
  return (
    <div className="flex flex-col">
      <label className="relative mx-10 mb-3 flex items-center text-base text-muted-foreground">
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
      <div role="tablist" aria-label="Which groups" className="mx-10 mb-3 flex gap-2">
        {([false, true] as const).map((on) => (
          <button
            key={String(on)}
            type="button"
            role="tab"
            aria-selected={needsSomeone === on}
            onClick={() => setNeedsSomeone(on)}
            className="h-8 cursor-pointer rounded-xl border border-border px-3 text-sm text-muted-foreground hover:text-foreground aria-selected:border-input aria-selected:bg-muted aria-selected:font-medium aria-selected:text-foreground"
          >
            {on ? `Needs someone${waiting ? ` · ${waiting}` : ""}` : "All"}
          </button>
        ))}
      </div>
      <ul className="m-0 flex list-none flex-col gap-1 px-10 pb-8">
        {shown.map((r) => (
          <li key={r.key}>
            <Row r={r} selected={isOpen(r)} unread={r.muted ? 0 : unreadCount(r.activity?.unreadAt, seen[r.activity?.conversationId ?? ""])} onOpen={() => onOpen(r)} />
          </li>
        ))}
        {shown.length === 0 && <li className="px-3 pt-6 text-base text-muted-foreground">{q.trim() ? `No group matches “${q.trim()}”.` : "Nobody is needed anywhere right now."}</li>}
      </ul>
    </div>
  );
}

function Row({ r, selected, unread, onOpen }: { r: GroupRow; selected: boolean; unread: number; onOpen: () => void }) {
  const last = r.activity?.last;
  return (
    // A row that opens the group (DESIGN.md §3.6): the whole row, its chevron, the open one keeps the grey.
    <button type="button" aria-current={selected ? "true" : undefined} onClick={onOpen} className={cn(ROW_OPENS, "flex items-center gap-3 py-3 text-left")}>
      <Mark guest={r.guest} muted={r.muted} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-3">
          {/* The group's name: where and which case. */}
          <span className={cn("min-w-0 flex-1 truncate text-base font-medium", r.muted && "font-normal text-muted-foreground")}>{groupName(r.place, r.caseKey)}</span>
          <span className="shrink-0 text-sm text-muted-foreground">{clock(r.at)}</span>
        </span>
        <span className="flex items-center gap-3">
          {/* What happened, then the last message with its sender, as a messenger's second line. */}
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            <span className="text-foreground">{r.title}</span> · {last?.teamOnly && "Team only · "}
            {last ? `${last.who}: ${last.text}` : r.line}
          </span>
          {/* What needs the viewer: the attention mark (DESIGN.md §3.7), at the end of the second line so the name keeps its room. */}
          {r.need && <Status tone="attention">{r.need}</Status>}
          {/* Unread is a count, not a status: a light grey circle (not a mark, not the accent). */}
          {unread > 0 && (
            <span aria-label={`${unread} unread`} className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-muted px-2 text-sm font-medium text-foreground">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </span>
        {r.handler && !r.muted && <Handler h={r.handler} />}
      </span>
      <RowChevron />
    </button>
  );
}

/** Who handles the case, one line: Fixie (calm), nobody while someone is needed (stands out), or the colleague; with the open job's taker. */
function Handler({ h }: { h: NonNullable<CaseCard["handler"]> }) {
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm">
      {h.state === "needs_someone" ? (
        <Status tone="hold" size="compact">
          Needs someone · nobody yet
        </Status>
      ) : h.state === "person" && h.person ? (
        <span className="flex shrink-0 items-center gap-1.5 text-foreground">
          <PersonAvatar name={h.person.name} className="size-5" />
          {h.person.name.split(" ")[0]}
        </span>
      ) : (
        <span className="shrink-0 text-muted-foreground">Fixie is handling it</span>
      )}
      {h.job && <span className="min-w-0 truncate text-muted-foreground">· {h.job}</span>}
    </span>
  );
}

/** The group's mark: the guest's avatar, or the building for a case no guest reported. */
function Mark({ guest, muted }: { guest: string | null; muted?: boolean }) {
  if (guest) return <PersonAvatar name={guest} className={cn("size-12", muted && "opacity-60")} />;
  return (
    <span aria-hidden="true" className={cn("flex size-12 shrink-0 items-center justify-center rounded-full border border-border bg-background text-base font-medium", muted ? "text-muted-foreground" : "text-foreground")}>
      <BuildingIcon />
    </span>
  );
}

