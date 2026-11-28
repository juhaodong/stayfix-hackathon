import type { BoardScope } from "@stayfix/contracts";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";

import { boardQueryFor } from "./api";

/**
 * What the right panel shows, kept in the root route's search params so it survives navigation
 * on the left: one case (its tab and open document), a guest who is only chatting, or the private
 * chat with Fixie (over the case, which comes back when Fixie closes). `view` says which panel is
 * expanded; the other one is a rail. `scope` is whose cases the board shows; the case panel asks
 * with the same scope so its sentence agrees with the board.
 */
export type CaseTab = "chat" | "fix" | "docs" | "stay" | "apartment" | "playbook";
export type PanelSearch = {
  case?: string;
  tab?: CaseTab;
  doc?: string;
  /** The job open in Work (its key). */
  job?: string;
  chat?: string;
  fixie?: boolean;
  view?: "case" | "board";
  scope?: BoardScope;
};
export const PANEL_KEYS = ["case", "tab", "doc", "job", "chat", "fixie", "view", "scope"] as const satisfies readonly (keyof PanelSearch)[];

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
export function parsePanelSearch(s: Record<string, unknown>): PanelSearch {
  return {
    case: str(s.case),
    tab: s.tab === "chat" || s.tab === "fix" || s.tab === "docs" || s.tab === "stay" || s.tab === "apartment" || s.tab === "playbook" ? s.tab : undefined,
    doc: str(s.doc),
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
  // Cases and Board have the right panel: opening a case, a chat or Fixie there opens
  // it beside the page; from any other page it goes to Cases.
  const here = useLocation({ select: (l) => l.pathname });
  const open = (next: PanelSearch, replace = false) =>
    hasRightPanel(here) ? set(next, replace) : void navigate({ to: "/cases", search: (prev: Record<string, unknown>) => ({ ...prev, ...next }), replace });
  // Opening something on the right makes room for it when the board is expanded.
  const roomForRight = search.view === "board" ? undefined : search.view;
  return {
    ...search,
    openCase: (caseId: string, opts: { replace?: boolean } = {}) =>
      open({ case: caseId, tab: undefined, doc: undefined, job: undefined, chat: undefined, fixie: undefined, view: roomForRight }, opts.replace),
    /** One case with Work on one of its jobs (the Board's list). */
    openCaseJob: (caseId: string, job: string) => open({ case: caseId, tab: "fix", doc: undefined, job, chat: undefined, fixie: undefined, view: roomForRight }),
    /** A guest who is only chatting with Fixie (no case). */
    openChat: (conversationId: string, opts: { replace?: boolean } = {}) =>
      open({ case: undefined, tab: undefined, doc: undefined, chat: conversationId, fixie: undefined, view: roomForRight }, opts.replace),
    /** Fixie opens over what is open; closing it brings that back. */
    // A playbook's page keeps Fixie beside it: editing a playbook with Fixie.
    toggleFixie: () => (isPlaybookPage(here) ? set({ fixie: search.fixie ? undefined : true, view: roomForRight }) : open({ fixie: search.fixie ? undefined : true, view: roomForRight })),
    setTab: (tab: CaseTab, opts: { replace?: boolean } = {}) => set({ tab, doc: undefined, job: undefined }, opts.replace),
    /** Work on one job's detail, or (undefined) back on the list. */
    openJob: (job: string | undefined) => set({ tab: "fix", doc: undefined, job }),
    /** The Documents tab, on one document or (undefined) on the list. */
    openDoc: (doc: string | undefined) => set({ tab: "docs", doc }),
    /** One case's Documents tab on one paper, from anywhere ("Read it again" after a refund was refused). */
    openCaseDoc: (caseId: string, doc: string) => set({ case: caseId, tab: "docs", doc, chat: undefined, fixie: undefined, view: roomForRight }),
    expand: (view: "case" | "board" | undefined) => set({ view }),
    /** Nothing open on the right (a phone goes back to the list). */
    close: () => set({ case: undefined, tab: undefined, doc: undefined, job: undefined, chat: undefined, fixie: undefined, view: undefined }),
    setScope: (scope: BoardScope) => set({ scope }),
  };
}

/** The pages with a right panel beside them: Cases always shows it, Board as a rail until a card opens a case. */
export const hasRightPanel = (pathname: string) => pathname === "/cases" || pathname === "/" || pathname === "/board";

/** One playbook's page (`/playbooks/:id`, not Suggestions): Fixie opens beside it, about that playbook. */
export const isPlaybookPage = (pathname: string) => /^\/playbooks\/[^/]+$/.test(pathname) && pathname !== "/playbooks/suggestions";
/** The playbook of the page, for Fixie's context. */
export const playbookOfPage = (pathname: string) => (isPlaybookPage(pathname) ? decodeURIComponent(pathname.split("/")[2]!) : undefined);

/** The board's query for the signed-in person and the scope in the URL; the case panel sends the same. */
export function useBoardQuery() {
  return boardQueryFor(usePanel().scope ?? "all");
}
