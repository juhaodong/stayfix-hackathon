import { PanelHideIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { CasesRail } from "@/components/groups/group-list";
import { RightPanel } from "@/components/case/right-panel";
import { groupName } from "@/lib/format";
import { leftPanelName } from "@/lib/nav";
import { lastCase, rememberCase } from "@/lib/last-case";
import { listRemembered, rememberList } from "@/lib/cases-list";
import { isPeekPage, isPlaybookPage, useBoardQuery, usePanel } from "@/lib/panel";
import { caseQuery } from "@/lib/queries";

import { PanelCard, Rail, SCROLL } from "./panel";
import { MoneyHolds } from "./money-holds";
import { ShellToaster } from "./toaster";
import { ShellLine } from "./unreachable";

/**
 * The console: the sidebar and the page chosen in it. Cases has two panels: the list of
 * groups and the right panel (one case, a chat, or Fixie); either can expand, the other becomes a
 * rail. Board has the same right panel, folded to a rail until a card opens a case; it
 * closes again with its × or Escape. Every other page (Apartments, Playbooks, Teams) is one
 * full-width panel; a case opened there lies over it from the right, a peek at its progress.
 */
export function Shell({ children }: { children: ReactNode }) {
  const panel = usePanel();
  const pathname = useLocation({ select: (l) => l.pathname });
  const { data: open } = useQuery({ ...caseQuery(panel.case ?? "", useBoardQuery()), enabled: !!panel.case });
  const rightName = panel.fixie ? "Fixie" : panel.case ? (open ? groupName(open.card.place, open.card.caseKey) : "Case") : panel.chat ? "Chat" : "Case";

  // ⌘J / Ctrl+J opens Fixie from anywhere, and closes it again.
  const { toggleFixie } = panel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggleFixie();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleFixie]);

  // A phone: one panel at a time, like a messenger: the list, or the open group with a way back.
  const narrow = useNarrow();
  // Cases is the list of groups beside the open group: the shared split's `list` layout (a
  // messenger's width until dragged, the group takes the rest). The only page with a right panel.
  const list = pathname === "/cases" || pathname === "/";
  const board = pathname === "/board";
  const anyOpen = !!(panel.case || panel.chat || panel.fixie);
  // A playbook's page has Fixie beside it while Fixie is open; nothing else opens there.
  const playbookFixie = isPlaybookPage(pathname) && !!panel.fixie;
  // A case opened from a page other than Cases and Board lies over that page.
  const peek = !list && !board && !panel.fixie && !panel.chat && !!panel.case && isPeekPage(pathname);
  const rightOpen = ((list || board) && anyOpen) || playbookFixie;

  // Cases: the list hides to its rail and comes back by the same button; this browser remembers which.
  const { expand } = panel;
  const hideList = () => {
    rememberList("hidden");
    expand("case");
  };
  const showList = () => {
    rememberList("shown");
    expand(undefined);
  };
  useEffect(() => {
    if (list && !narrow && !panel.view && anyOpen && listRemembered() === "hidden") expand("case", { replace: true });
  }, [list, narrow, panel.view, anyOpen, expand]);

  // The Board's right panel: remembered for its rail, and Escape folds it back (not while typing or in a menu).
  useEffect(() => {
    if (board && panel.case && open) rememberCase({ caseId: panel.case, name: rightName });
  }, [board, panel.case, open, rightName]);
  const { close } = panel;
  useEffect(() => {
    if (!(board || peek) || !anyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "Escape" || e.defaultPrevented || t?.closest("input, textarea, [contenteditable], [role=dialog], [role=menu]")) return;
      // The team drawer lying over the chat closes first (its own Escape); the next Escape folds the panel.
      if (document.querySelector("#case-drawer[role=dialog]")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [board, peek, anyOpen, close]);
  if (narrow)
    return (
      <div className="flex h-svh overflow-hidden bg-shell p-2 text-base text-foreground antialiased">
        {rightOpen || peek ? (
          <section data-panel="right" className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-background">
            <ShellLine />
            <RightPanel />
          </section>
        ) : (
          <section data-panel="left" className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-background">
            <ShellLine />
            <div className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto", SCROLL)}>{children}</div>
          </section>
        )}
        <ShellToaster />
      </div>
    );
  if (board && !anyOpen) {
    const last = lastCase();
    return (
      <div className="flex h-svh gap-3 overflow-hidden bg-shell p-3 text-base text-foreground antialiased">
        <AppSidebar />
        <section data-panel="left" className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-background">
          <ShellLine />
          <div className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto", SCROLL)}>{children}</div>
        </section>
        <Rail side="right" name={last?.name ?? "Case"} hint={last ? `Show ${last.name} next to the board` : "Open a card to see its case here"} onOpen={() => last && panel.openCase(last.caseId)} />
        <ShellToaster />
      </div>
    );
  }
  if (!list && !board && !playbookFixie)
    return (
      <div className="flex h-svh gap-3 overflow-hidden bg-shell p-3 text-base text-foreground antialiased">
        <AppSidebar />
        <div className="relative flex min-w-0 flex-1">
          <section data-panel="left" className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-background">
            <ShellLine />
            <div className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto", SCROLL)}>{children}</div>
          </section>
          {peek && (
            <section data-panel="right" aria-label="Case" className="absolute inset-y-0 right-0 z-30 flex w-[min(600px,100%)] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl">
              <RightPanel onClose={close} />
            </section>
          )}
        </div>
        <ShellToaster />
      </div>
    );
  return (
    <div className="flex h-svh gap-3 overflow-hidden bg-shell p-3 text-base text-foreground antialiased">
      <AppSidebar />
      <div className="relative flex min-w-0 flex-1 flex-col gap-3">
        <MoneyHolds />
        <div className="flex min-h-0 flex-1 gap-3">
          {panel.view === "case" ? (
            list ? (
              <CasesRail onExpand={showList} />
            ) : (
              <Rail side="left" name={leftPanelName(pathname)} hint="Show it next to the case" onOpen={() => panel.expand(undefined)} />
            )
          ) : (
            <PanelCard
              name="left"
              className={panel.view === "board" ? "flex-[999_1_560px]" : "flex-[5_1_520px]"}
              split={list ? "list" : board ? "board" : "even"}
              {...(list
                ? { expanded: false, expandLabel: "Hide list", collapseLabel: "Hide list", onToggle: hideList, icon: <PanelHideIcon /> }
                : {
                    expanded: panel.view === "board",
                    expandLabel: "Expand this page",
                    collapseLabel: "Show the case next to this page",
                    onToggle: () => panel.expand(panel.view === "board" ? undefined : "board"),
                  })}
            >
              <ShellLine />
              <div className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto", SCROLL)}>{children}</div>
            </PanelCard>
          )}
          {panel.view === "board" ? (
            <Rail side="right" name={rightName} hint="Show it next to the page" onOpen={() => panel.expand(undefined)} />
          ) : (
            <PanelCard
              name="right"
              className={panel.view === "case" ? "flex-[999_1_640px]" : "flex-[4_1_440px]"}
              split={list ? "list" : board ? "board" : "even"}
              expanded={panel.view === "case"}
              expandLabel={panel.fixie ? "Expand the chat with Fixie" : "Expand this case"}
              collapseLabel="Show the page next to this case"
              onToggle={list ? (panel.view === "case" ? showList : hideList) : () => panel.expand(panel.view === "case" ? undefined : "case")}
            >
              {/* The left panel is a rail: the console's one line goes on top of this one. */}
              {panel.view === "case" && <ShellLine />}
              <RightPanel onClose={board || playbookFixie ? close : undefined} />
            </PanelCard>
          )}
        </div>
      </div>
      <ShellToaster />
    </div>
  );
}

const NARROW = "(max-width: 767px)";
/** The window is phone-wide. */
function useNarrow(): boolean {
  return useSyncExternalStore(
    (l) => {
      const m = window.matchMedia(NARROW);
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    },
    () => window.matchMedia(NARROW).matches,
  );
}
