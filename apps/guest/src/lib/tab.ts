import { useEffect } from "react";

/** The browser tab's title and an emoji icon while this page is open; the app's own come back after. */
export function useTab(title: string, emoji: string) {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const before = { title: document.title, href: link?.getAttribute("href") ?? null, type: link?.getAttribute("type") ?? null };
    document.title = title;
    if (link) {
      link.type = "image/svg+xml";
      link.href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">${emoji}</text></svg>`)}`;
    }
    return () => {
      document.title = before.title;
      if (link && before.href) link.setAttribute("href", before.href);
      if (link && before.type) link.setAttribute("type", before.type);
    };
  }, [title, emoji]);
}
