import type { CaseView, GroupMember } from "@stayfix/contracts";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { cn } from "@stayfix/ui/lib/utils";

import { ME } from "@/lib/api";


/** Fixie's mark as the group design draws it: the accent's circle with two dots ("••"). */
export function FixieFace({ size = 32, className }: { size?: 24 | 32; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full border border-primary bg-primary font-semibold tracking-[1px] text-primary-foreground",
        size === 32 ? "size-8 text-xs" : "size-6 text-[10px]",
        className,
      )}
    >
      ••
    </span>
  );
}

/** A member's face: Fixie's mark, else the photo or the illustrated face drawn from the first name. */
export function Face({ who, size = 32, className }: { who: { side?: string; id?: string; name: string; avatarUrl?: string }; size?: 24 | 32; className?: string }) {
  if (who.side === "fixie" || who.id === "fixie") return <FixieFace size={size} className={className} />;
  return <PersonAvatar name={who.name} avatarUrl={who.avatarUrl} className={cn(size === 32 ? "size-8" : "size-6", className)} />;
}

const firstOf = (name: string) => name.split(" ")[0] ?? name;
/** A member's role in this group as the tooltip says it: "guest", "AI assistant, answering". */
const roleOf = (m: GroupMember) => (m.answering ? `${m.role}, answering` : m.role);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "In this group: Anna · guest, Fixie · AI assistant, answering, Lena · guest support." */
export const membersLine = (members: GroupMember[]) => `In this group: ${members.map((m) => `${firstOf(m.name)} · ${roleOf(m)}`).join(", ")}. Add someone.`;

/**
 * Who is in the group: the faces only, overlapping a little, a ring on who answers the
 * guest. Each one's name and role shows on hover and keyboard focus, and in the button's label.
 */
export function AvatarStack({ members, tipOpen = false, onOpen }: { members: GroupMember[]; tipOpen?: boolean; onOpen?: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={membersLine(members)}
      className="group/stack relative inline-flex h-10 cursor-pointer items-center rounded-lg border border-input px-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {members.map((m, i) => (
        <Face key={m.id} who={m} className={cn(i > 0 && "-ml-1", m.answering ? "relative z-[1] shadow-[0_0_0_2px_var(--foreground)]" : "shadow-[0_0_0_2px_var(--background)]")} />
      ))}
      <MembersTip members={members} className={cn("absolute top-[calc(100%+8px)] right-0 z-10", tipOpen ? "flex" : "hidden group-hover/stack:flex group-focus-visible/stack:flex")} />
    </button>
  );
}

/** The tooltip under the stack: each member's first name and role. */
export function MembersTip({ members, className }: { members: GroupMember[]; className?: string }) {
  return (
    <span className={cn("flex flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2 text-left whitespace-nowrap shadow-[0_12px_40px_rgb(0_0_0/12%)] dark:shadow-[0_12px_40px_rgb(0_0_0/55%)] text-[14px]", className)}>
      {members.map((m) => (
        <span key={m.id}>
          <b className="font-semibold">{firstOf(m.name)}</b> <span className="text-muted-foreground">· {roleOf(m)}</span>
        </span>
      ))}
    </span>
  );
}

const MENU = "flex w-full flex-col gap-[2px] rounded-xl border border-border bg-card p-2 text-[14px] shadow-[0_12px_40px_rgb(0_0_0/12%)] dark:shadow-[0_12px_40px_rgb(0_0_0/55%)]";
const ITEM = "flex items-center gap-3 rounded-lg px-[10px] py-2 text-left";
const MENU_LABEL = "px-[10px] pt-[6px] pb-[2px] text-muted-foreground";
const MENU_ACT = "cursor-pointer font-medium text-primary hover:underline";

/**
 * The people menu: everyone in the group with their role in this case, the viewer marked
 * "(you)" with "Leave"; then the colleagues who may join, with "Add". The guest and a technician with
 * a job are listed without an action.
 */
export function PeopleMenu({ view, onAdd, onLeave, className }: { view: Pick<CaseView, "members" | "addable">; onAdd?: (id: string) => void; onLeave?: () => void; className?: string }) {
  return (
    <div role="menu" aria-label="People in this group" className={cn(MENU, "max-w-[340px]", className)}>
      <div className={MENU_LABEL}>In this group</div>
      {view.members.map((m) => {
        const me = m.id === ME.id;
        return (
          <div key={m.id} role="menuitem" className={cn(ITEM, me && "bg-muted")}>
            <Face who={m} />
            <span className="min-w-0 flex-1">
              {m.name}
              {me ? " (you)" : ""}
              <br />
              <span className="text-muted-foreground">{capital(roleOf(m))}</span>
            </span>
            {me && (
              <button type="button" className={MENU_ACT} onClick={onLeave}>
                Leave
              </button>
            )}
          </div>
        );
      })}
      {view.addable.length > 0 && (
        <>
          <div aria-hidden="true" className="mx-[6px] my-1 h-px bg-border" />
          <div className={MENU_LABEL}>Add someone</div>
          {view.addable.map((a) => (
            <div key={a.person.id} role="menuitem" className={ITEM}>
              <Face who={a.person} />
              <span className="min-w-0 flex-1">
                {a.person.name}
                <br />
                <span className="text-muted-foreground">{a.role}</span>
              </span>
              <button type="button" className={MENU_ACT} onClick={() => onAdd?.(a.person.id)}>
                Add
              </button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

/** The composer's audience menu: two choices only. */
export function AudienceMenu({ audience, guestFirst, onPick, className }: { audience: "everyone" | "private"; guestFirst: string | null; onPick?: (a: "everyone" | "private") => void; className?: string }) {
  const item = (a: "everyone" | "private", label: string) => (
    <button key={a} type="button" role="menuitemradio" aria-checked={audience === a} onClick={() => onPick?.(a)} className={cn(ITEM, "cursor-pointer hover:bg-muted", audience === a && "bg-muted")}>
      <span aria-hidden="true" className="inline-block w-[13px]">
        {audience === a ? "✓" : ""}
      </span>
      {label}
    </button>
  );
  return (
    <div role="menu" aria-label="Who reads it" className={cn(MENU, "max-w-[260px]", className)}>
      {item("everyone", guestFirst ? `Everyone, ${guestFirst} too` : "Everyone in the group")}
      {item("private", "Only you, with Fixie")}
    </div>
  );
}
