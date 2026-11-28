import { useTheme } from "@stayfix/ui/compound/theme-provider";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@stayfix/ui/core/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@stayfix/ui/core/components/ui/dropdown-menu";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";

import { AlertsPrompt, SoundToggle } from "@/components/shell/notifications";
import { FixieAvatar } from "@/components/fixie/fixie-avatar";
import { actionFailed, api, ApiError, ME, PERSONAS, switchPersona } from "@/lib/api";
import { LocationSwitch, useMyTeamName } from "@/components/jobs/location-sharing";
import { mayShareLocation, useLocationSharing } from "@/lib/location";
import { nav } from "@/lib/nav";
import { type PanelSearch, useBoardQuery, usePanel } from "@/lib/panel";
import { boardCasesQuery } from "@/lib/queries";
import { unreadCount, useSeen } from "@/lib/seen";

const item = "flex h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const on = "bg-background font-medium text-foreground ring-1 ring-border";
const off = "font-medium text-foreground/80 hover:bg-background/60";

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
        <FixieAvatar className="size-[22px]" />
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

const RESET_TOKEN_KEY = "stayfix.demo-reset-token";
const storedResetToken = () => {
  try {
    return localStorage.getItem(RESET_TOKEN_KEY);
  } catch {
    return null;
  }
};
const storeResetToken = (token: string | null) => {
  try {
    if (token) localStorage.setItem(RESET_TOKEN_KEY, token);
    else localStorage.removeItem(RESET_TOKEN_KEY);
  } catch {
    // Storage blocked: the token is asked for again next time.
  }
};
type Scene = "snapshot" | "story";
const postReset = (token: string, scene: Scene) => api("/demo/reset", { method: "POST", body: JSON.stringify({ scene }), headers: { "x-demo-reset": token } });
const tokenRefused = (e: unknown) => e instanceof ApiError && e.status === 403 && e.message !== "Demo reset is off";

/** An api with a reset token refuses `1`: ask for the token once and keep it in this browser. */
async function resetDemo(scene: Scene) {
  const stored = storedResetToken();
  try {
    await postReset(stored ?? "1", scene);
    return;
  } catch (e) {
    if (!tokenRefused(e)) throw e;
    storeResetToken(null);
    if (stored) {
      try {
        await postReset("1", scene);
        return;
      } catch (again) {
        if (!tokenRefused(again)) throw again;
      }
    }
    const entered = window.prompt("This server needs the demo reset token.")?.trim();
    if (!entered) throw e;
    await postReset(entered, scene);
    storeResetToken(entered);
  }
}

/**
 * Mock sign-in: switch who is looking (the board follows), the theme, and reset the demo. Resetting
 * wipes every case, so it always asks first.
 */
function UserMenu() {
  const { theme = "system", setTheme } = useTheme();
  const [confirmReset, setConfirmReset] = useState<Scene | null>(null);
  // The menu closes before the reset dialog opens, so the dialog is never behind it.
  const [menuOpen, setMenuOpen] = useState(false);
  const askReset = (scene: Scene) => {
    setMenuOpen(false);
    window.setTimeout(() => setConfirmReset(scene), 150);
  };
  const [resetting, setResetting] = useState(false);
  const qc = useQueryClient();
  const location = useLocationSharing();
  const teamName = useMyTeamName();
  const reset = async () => {
    setResetting(true);
    try {
      await resetDemo(confirmReset ?? "snapshot");
      await qc.invalidateQueries();
      toast.success(confirmReset === "story" ? "Story start: Anna arrives at Lindenhof Loft 31" : "Demo data reset");
    } catch (e) {
      toast.error(actionFailed(e, { not: "The demo data was not reset.", unsure: "We could not confirm that the demo data was reset." }));
    } finally {
      setResetting(false);
      setConfirmReset(null);
    }
  };
  return (
    <>
      <AlertDialog open={!!confirmReset} onOpenChange={(open) => !open && setConfirmReset(null)}>
        <AlertDialogContent className="text-base">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-bold">{confirmReset === "story" ? "Start the story?" : "Reset the demo?"}</AlertDialogTitle>
            <AlertDialogDescription className="text-base">
              {confirmReset === "story"
                ? "Every case, ticket and conversation is replaced by the starting set, and Anna arrives at Lindenhof Loft 31 with nothing reported yet."
                : "Every case, ticket and conversation is replaced by the starting set."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 rounded-xl px-5 text-base">Cancel</AlertDialogCancel>
            {/* A destructive confirmation: the one place the red is allowed besides an error (CLAUDE.md, UI). */}
            <AlertDialogAction variant="destructive" className="h-11 rounded-xl px-5 text-base" onClick={() => void reset()} disabled={resetting}>
              {resetting ? "Resetting…" : confirmReset === "story" ? "Start the story" : "Reset demo data"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger render={<button type="button" className={cn(item, off, "h-12 px-3")} />}>
          <PersonAvatar name={ME.name} className="size-7" />
          <span className="truncate">{ME.name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="min-w-64 text-base">
          {/* The one multi-level menu (DESIGN.md §3.6): who is looking is a sub-menu. */}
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
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => askReset("story")} className="text-base">
            Start the story (Loft 31)
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => askReset("snapshot")} className="text-base">
            Reset demo data
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
