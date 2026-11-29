import { BoardIcon, BookOpenIcon, BuildingIcon, ChatIcon, InsightsIcon, UsersIcon, type IconType } from "@stayfix/ui/compound/icon";

export type NavItem = { to: "/cases" | "/board" | "/apartments" | "/playbooks" | "/teams" | "/insights"; title: string; icon: IconType };

/**
 * The sidebar. Cases is the one page with two panels (the groups and the open group); Board
 * (the work as a board) and the reference pages are single full-width pages.
 */
export const nav: NavItem[] = [
  { to: "/cases", title: "Cases", icon: ChatIcon },
  { to: "/board", title: "Board", icon: BoardIcon },
  { to: "/apartments", title: "Apartments", icon: BuildingIcon },
  { to: "/playbooks", title: "Playbooks", icon: BookOpenIcon },
  { to: "/teams", title: "Teams", icon: UsersIcon },
  { to: "/insights", title: "Insights", icon: InsightsIcon },
];

/** What the left panel's rail says when the case is expanded: the page, or the apartment open in it. */
export function leftPanelName(pathname: string): string {
  const apartment = pathname.match(/^\/apartments\/([^/]+)/)?.[1];
  if (apartment) return decodeURIComponent(apartment);
  return nav.find((i) => pathname.startsWith(i.to))?.title ?? "Cases";
}
