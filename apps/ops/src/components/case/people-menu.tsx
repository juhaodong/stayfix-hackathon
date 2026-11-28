import type { GroupMember, RoomMember } from "@stayfix/contracts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@stayfix/ui/core/components/ui/dropdown-menu";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { PlusIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { buttonClass } from "@/components/shell/buttons";
import { inRoomNow, ME, PERSONAS, send, settledLine } from "@/lib/api";
import { firstName } from "@/lib/format";

/**
 * Who is in this case: Fixie and the people in the room, as one button. It opens the list: the
 * people here, and the colleagues who can be added (or yourself, to join or leave).
 */
export function PeopleMenu({ conversationId, members, compact = false, trigger, label: given, roles }: { conversationId: string; /** The group's members: each row says the person's role in this case. */ roles?: GroupMember[]; /** What the button says (its tooltip too); else "In this case: …". */ label?: string; members: RoomMember[]; /** Only "+": the group's header lists its members by name. */ compact?: boolean; /** The group's members as the button (in the group's top row). */ trigger?: ReactNode }) {
  const qc = useQueryClient();
  const people = members.filter((m) => m.id !== "fixie");
  const change = useMutation({
    mutationFn: ({ m, join }: { m: RoomMember; join: boolean }) =>
      join ? send("POST", `/conversations/${conversationId}/members`, { id: m.id, name: m.name }) : send("DELETE", `/conversations/${conversationId}/members/${m.id}`),
    onSuccess: (_r, { m, join }) => {
      if (m.id !== ME.id) toast.success(join ? `${firstName(m.name)} is in this case now` : `${firstName(m.name)} left`);
      for (const key of ["case", "messages", "board-cases"]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: async (e, { m, join }) => {
      const line = await settledLine(
          e,
          m.id === ME.id
            ? join
              ? { not: "You were not added to this case.", unsure: "We could not confirm that you were added to this case." }
              : { not: "You did not leave this case.", unsure: "We could not confirm that you left this case." }
            : join
              ? { not: `${firstName(m.name)} was not added to this case.`, unsure: `We could not confirm that ${firstName(m.name)} was added to this case.` }
              : { not: `${firstName(m.name)} was not taken off this case.`, unsure: `We could not confirm that ${firstName(m.name)} was taken off this case.` },
          async () => (await inRoomNow(conversationId, m.id)) === join,
      );
      for (const key of ["case", "messages", "board-cases"]) void qc.invalidateQueries({ queryKey: [key] }, { cancelRefetch: false });
      if (line) toast.error(line);
    },
  });

  const names = ["Fixie", ...people.map((p) => (p.id === ME.id ? "you" : firstName(p.name)))];
  const label = given ?? `In this case: ${names.slice(0, -1).join(", ")}${names.length > 1 ? ` and ${names.at(-1)}` : names[0]}. Add someone.`;
  const rows = [
    ...people.map((m) => {
      const role = roles?.find((g) => g.id === m.id);
      const known = role ? `${role.role}${role.answering ? ", answering" : ""}` : (PERSONAS.find((p) => p.id === m.id)?.role ?? "In the room");
      return { m, note: known, action: m.id === ME.id ? "Leave" : "Here", join: false };
    }),
    // In the group without being in the room: the guest, and whoever has a job of the case.
    ...(roles ?? [])
      .filter((g) => g.side !== "fixie" && !people.some((m) => m.id === g.id))
      .map((g) => ({ m: { id: g.id, name: g.name }, note: `${g.role}${g.answering ? ", answering" : ""}`, action: "", join: false })),
    ...PERSONAS.filter((p) => !people.some((m) => m.id === p.id) && !roles?.some((g) => g.id === p.id)).map((p) => ({ m: { id: p.id, name: p.name }, note: `${p.role}, ${p.org}`, action: p.id === ME.id ? "Join" : "Add", join: true })),
  ];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<button type="button" aria-label={label} title={label} className={trigger ? cn(buttonClass("outlined", "sm"), "group relative h-10 shrink-0 px-2 aria-expanded:bg-muted") : compact ? cn(buttonClass("outlined", "sm"), "size-9 px-0") : "flex h-10 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 outline-none hover:bg-muted aria-expanded:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"} />}
      >
        {trigger ? (
          trigger
        ) : compact ? (
          <PlusIcon aria-hidden="true" className="text-muted-foreground" />
        ) : (
          <>
        <FixieAvatar className="size-8" />
        {/* At most three circles: Fixie and up to two people; with three or more people, Fixie, the
            first person and "+N" for the rest (the menu lists everyone). */}
        {(people.length > 2 ? people.slice(0, 1) : people).map((p) => (
          <PersonAvatar key={p.id} name={p.name} />
        ))}
        {people.length > 2 && (
          <span aria-hidden="true" className="flex h-8 min-w-8 items-center justify-center rounded-full bg-muted px-2 text-sm font-medium text-muted-foreground">
            +{people.length - 1}
          </span>
        )}
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 rounded-2xl p-2">
        {rows.map((r) => {
          const acts = r.action !== "Here" && r.action !== "";
          return (
            <DropdownMenuItem
              key={r.m.id}
              disabled={!acts || change.isPending}
              closeOnClick={false}
              onClick={() => acts && change.mutate({ m: r.m, join: r.join })}
              className={`flex min-h-14 items-center gap-3 rounded-xl px-3 text-base ${acts ? "" : "data-disabled:opacity-100"}`}
            >
              <PersonAvatar name={r.m.name} />
              <span className="flex min-w-0 flex-1 flex-col leading-snug">
                <span className="font-medium">{r.m.id === ME.id ? `${r.m.name} (you)` : r.m.name}</span>
                <span className="text-base text-muted-foreground">{r.note}</span>
              </span>
              <span className={acts ? "text-base font-medium text-primary" : "text-base text-muted-foreground"}>{r.action}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
