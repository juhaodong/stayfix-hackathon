import type { BoardScope } from "@stayfix/contracts";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";

import { boardQueryFor } from "./api";

/**
 * What the right panel shows, kept in the root route's search params so it survives navigation
 * on the left: one case (its tab), a guest who is only chatting, or the private
 * chat with Fixie (over the case, which comes back when Fixie closes). `view` says which panel is
 * expanded; the other one is a rail. `scope` is whose cases the board shows; the case panel asks
 * with the same scope so its sentence agrees with the board.
 */
export type CaseTab = "chat" | "fix" | "stay" | "apartment" | "playbook";
export type PanelSearch = {
  case?: string;
  tab?: CaseTab;
  /** The job open in Work (its key). */
  job?: string;
  chat?: string;
  fixie?: boolean;
  view?: "case" | "board";
  scope?: BoardScope;
};
export const PANEL_KEYS = ["case", "tab", "job", "chat", "fixie", "view", "scope"] as const satisfies readonly (keyof PanelSearch)[];

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
export function parsePanelSearch(s: Record<string, unknown>): PanelSearch {
  return {
    case: str(s.case),
    tab: s.tab === "chat" || s.tab === "fix" || s.tab === "stay" || s.tab === "apartment" || s.tab === "playbook" ? s.tab : undefined,
    job: str(s.job),
    chat: str(s.chat),
    fixie: s.fixie === true || s.fixie === "true" || s.fixie === 1 ? true : undefined,
    view: s.view === "case" || s.view === "board" ? s.view : undefined,
    scope: s.scope === "mine" || s.scope === "team" || s.scope === "all" ? s.scope : undefined,
  };
}

export function usePanel() {
  const search = useSearch({ strict: false, select: (s): PanelSearch => parsePanelSearch(s as Record<string, unknown>) });
  const navigate = useNavigate();
  const set = (next: PanelSearch, replace = false) => void navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, ...next }), replace });
  // Cases and Board have the right panel: opening a chat or Fixie there opens it beside the page;
  // from any other page it goes to Cases.
  const here = useLocation({ select: (l) => l.pathname });
  const open = (next: PanelSearch, replace = false) =>
    hasRightPanel(here) ? set(next, replace) : void navigate({ to: "/cases", search: (prev: Record<string, unknown>) => ({ ...prev, ...next }), replace });
  // A case opened from a page that is not Cases peeks beside that page.
  const openCaseHere = (next: PanelSearch) => (isPeekPage(here) ? set(next) : open(next));
  // Opening something on the right makes room for it when the board is expanded.
  const roomForRight = search.view === "board" ? undefined : search.view;
  return {
    ...search,
    openCase: (caseId: string, opts: { replace?: boolean } = {}) =>
      isPeekPage(here) ? set({ case: caseId, tab: undefined, job: undefined, chat: undefined, fixie: undefined, view: roomForRight }, opts.replace) : open({ case: caseId, tab: undefined, job: undefined, chat: undefined, fixie: undefined, view: roomForRight }, opts.replace),
    /** One case with Work on one of its jobs (the Board's list). */
    openCaseJob: (caseId: string, job: string) => openCaseHere({ case: caseId, tab: "fix", job, chat: undefined, fixie: undefined, view: roomForRight }),
    /** A guest who is only chatting with Fixie (no case). */
    openChat: (conversationId: string, opts: { replace?: boolean } = {}) =>
      open({ case: undefined, tab: undefined, chat: conversationId, fixie: undefined, view: roomForRight }, opts.replace),
    /** Fixie opens over what is open; closing it brings that back. */
    // A playbook's page keeps Fixie beside it: editing a playbook with Fixie.
    toggleFixie: () => (isPlaybookPage(here) ? set({ fixie: search.fixie ? undefined : true, view: roomForRight }) : open({ fixie: search.fixie ? undefined : true, view: roomForRight })),
    setTab: (tab: CaseTab, opts: { replace?: boolean } = {}) => set({ tab, job: undefined }, opts.replace),
    /** Work on one job's detail, or (undefined) back on the list. */
    openJob: (job: string | undefined) => set({ tab: "fix", job }),
    expand: (view: "case" | "board" | undefined) => set({ view }),
    /** Nothing open on the right (a phone goes back to the list). */
    close: () => set({ case: undefined, tab: undefined, job: undefined, chat: undefined, fixie: undefined, view: undefined }),
    setScope: (scope: BoardScope) => set({ scope }),
  };
}

/** The pages with a right panel beside them: Cases always shows it, Board as a rail until a card opens a case. */
export const hasRightPanel = (pathname: string) => pathname === "/cases" || pathname === "/" || pathname === "/board";

/** The pages where a case opens as a peek at its progress beside the page: every page but Cases and a guest's chat. */
export const isPeekPage = (pathname: string) => pathname !== "/cases" && pathname !== "/" && !pathname.startsWith("/cases/") && !pathname.startsWith("/design/");

/** One playbook's page (`/playbooks/:id`, not Suggestions): Fixie opens beside it, about that playbook. */
export const isPlaybookPage = (pathname: string) => /^\/playbooks\/[^/]+$/.test(pathname) && pathname !== "/playbooks/suggestions";
/** The playbook of the page, for Fixie's context. */
export const playbookOfPage = (pathname: string) => (isPlaybookPage(pathname) ? decodeURIComponent(pathname.split("/")[2]!) : undefined);

/** The board's query for the signed-in person and the scope in the URL; the case panel sends the same. */
export function useBoardQuery() {
  return boardQueryFor(usePanel().scope ?? "all");
}
