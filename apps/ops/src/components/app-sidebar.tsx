import { useTheme } from "@stayfix/ui/compound/theme-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@stayfix/ui/core/components/ui/dropdown-menu";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";

import { useDemoMenu } from "@/components/demo-menu";
import { AlertsPrompt, SoundToggle } from "@/components/shell/notifications";
import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { ME, PERSONAS, switchPersona } from "@/lib/api";
import { LocationSwitch, useMyTeamName } from "@/components/jobs/location-sharing";
import { mayShareLocation, useLocationSharing } from "@/lib/location";
import { nav } from "@/lib/nav";
import { type PanelSearch, useBoardQuery, usePanel } from "@/lib/panel";
import { boardCasesQuery } from "@/lib/queries";
import { unreadCount, useSeen } from "@/lib/seen";

const item = "flex h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const on = "bg-background font-medium text-foreground ring-1 ring-border";
const off = "font-medium text-foreground/80 hover:bg-background/60";
/** The nav icons' 24px box: every row's mark sits in one, so the labels start on one line. */
const ICON_BOX = "flex size-6 shrink-0 items-center justify-center";

/** The labelled sidebar: the pages of the left panel, Ask Fixie, and who is signed in. */
export function AppSidebar() {
  const pathname = useLocation({ select: (l) => l.pathname });
  const panel = usePanel();
  return (
    <nav aria-label="Main" className="flex w-44 shrink-0 flex-col gap-1 pt-2 pb-1">
      <div className="flex items-center gap-3 px-3 pb-5">
        <span className="flex size-8 items-center justify-center rounded-lg bg-primary">
          <svg viewBox="0 0 24 24" className="size-[18px]" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="white" strokeWidth="2.5" />
            <circle cx="12" cy="12" r="2.5" fill="white" />
          </svg>
        </span>
        <span className="text-lg font-bold tracking-[-0.01em]">StayFix</span>
      </div>
      {nav.map((n) => {
        const active = pathname.startsWith(n.to);
        return (
          // Choosing a page brings both panels back when the case was expanded.
          <Link
            key={n.to}
            to={n.to}
            // Only Cases has the right panel: leaving it leaves the open case behind (Cases opens the
            // most urgent one again), so Board's redirect of a `?ticket=` link never sends the person back.
            search={(p: PanelSearch) =>
              n.to === "/cases" ? { ...p, view: p.view === "case" ? undefined : p.view } : { ...p, case: undefined, chat: undefined, fixie: undefined, tab: undefined, view: undefined }
            }
            aria-current={active ? "page" : undefined}
            className={cn(item, active ? on : off)}
          >
            <n.icon />
            <span className="flex-1">{n.title}</span>
            {n.to === "/cases" && <CasesBadge />}
          </Link>
        );
      })}
      <span className="flex-1" />
      <AlertsPrompt />
      <SoundToggle />
      <button type="button" aria-pressed={!!panel.fixie} onClick={panel.toggleFixie} className={cn(item, panel.fixie ? on : off, "font-medium")}>
        <span className={ICON_BOX}>
          <FixieAvatar className="size-[22px]" />
        </span>
        Ask Fixie
      </button>
      <UserMenu />
    </nav>
  );
}

/** How many cases need someone (dark), and a dot when a guest wrote in a case the viewer holds and they have not read it. */
function CasesBadge() {
  const { data } = useQuery(boardCasesQuery(useBoardQuery()));
  const seen = useSeen();
  if (!data) return null;
  const open = [...data.needsYou, ...(data.waitingForOthers ?? []), ...data.onTrack];
  const needed = open.filter((c) => c.handler?.state === "needs_someone").length;
  const unread = open.some((c) => c.handler?.state === "person" && c.handler.person?.id === ME.id && unreadCount(c.activity?.unreadAt, seen[c.activity?.conversationId ?? ""]) > 0);
  if (!needed && !unread) return null;
  return (
    <span className="flex items-center gap-1.5">
      {unread && <span role="img" aria-label="Unread messages in your cases" className="size-2 rounded-full bg-primary" />}
      {needed > 0 && (
        <span aria-label={`${needed} need someone`} title={`Needs someone · ${needed}`} className="flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 text-xs font-semibold text-background">
          {needed > 99 ? "99+" : needed}
        </span>
      )}
    </span>
  );
}

/** Mock sign-in: switch who is looking (the board follows), and the theme. */
function UserMenu() {
  const { theme = "system", setTheme } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocationSharing();
  const teamName = useMyTeamName();
  const demo = useDemoMenu({ closeMenu: () => setMenuOpen(false) });
  return (
    <>
      {demo.dialog}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger render={<button type="button" className={cn(item, off)} />}>
          <span className={ICON_BOX}>
            <PersonAvatar name={ME.name} className="size-6" />
          </span>
          <span className="truncate">{ME.name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="min-w-64 text-base">
          {/* The multi-level menu (DESIGN.md §3.6): who is looking, and on a demo deployment the demo, are sub-menus. */}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="text-base">Switch person</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-64 text-base">
              <DropdownMenuRadioGroup value={ME.id} onValueChange={(id) => switchPersona(String(id))}>
                {PERSONAS.map((p) => (
                  <DropdownMenuRadioItem key={p.id} value={p.id} className="text-base">
                    <span className="flex flex-col">
                      <span>{p.name}</span>
                      <span className="text-muted-foreground">
                        {p.role} · {p.org}
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {/* Light, Dark, System say what they are: no "Theme" label. */}
            <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(String(value))}>
              <DropdownMenuRadioItem value="light" className="text-base">
                Light
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark" className="text-base">
                Dark
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="system" className="text-base">
                System
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          {demo.menu && (
            <>
              <DropdownMenuSeparator />
              {demo.menu}
            </>
          )}
          {mayShareLocation && (
            <>
              <DropdownMenuSeparator />
              {/* off until the technician turns it on; their team and its leads see them on the Board's map. */}
              {/* The switch is their choice; off duty nothing is shared; "on duty" as everywhere in the console. */}
              <div className="max-w-80 px-2 py-2">
                <LocationSwitch teamName={teamName} sharing={location.sharing} onDuty={location.onDuty} busy={location.set.isPending} onChange={(on) => location.set.mutate(on)} />
              </div>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
