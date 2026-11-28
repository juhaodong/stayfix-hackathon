import type { WebSourcePart } from "@stayfix/contracts";

import { LINK } from "@/components/shell/buttons";
import { clock } from "@/lib/format";

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** The web pages behind one of Fixie's searches, team only: third-party pages, opened in a new tab. */
export function WebSources({ sources }: { sources: readonly WebSourcePart[] }) {
  const pages = sources.filter((s) => /^https?:\/\//i.test(s.url));
  if (!pages.length) return null;
  return (
    <div className="flex flex-col gap-1 text-sm text-muted-foreground">
      <span>Sources from the web · {clock(pages[0]!.fetchedAt)}</span>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {pages.map((s) => (
          <li key={s.url} className="min-w-0 truncate">
            <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>
              {s.title}
            </a>{" "}
            · {hostOf(s.url)}
          </li>
        ))}
      </ul>
    </div>
  );
}
