import type { PanelCase } from "@stayfix/contracts";
import { SearchIcon } from "@stayfix/ui/compound/icon";
import { Link } from "@tanstack/react-router";

import { QuietButton } from "@/components/shell/buttons";
import { EmptyState } from "@/components/shell/empty-state";
import { usePanel } from "@/lib/panel";

/**
 * Pieces of a case's panel shared by the group (`components/case-group/case-group.tsx`): the
 * subtitle with its apartment link, the loading state and the panel's message.
 */

/**
 * The header's second line, with the apartment code as a link to its page in the left panel (the
 * case stays open on the right). A whole-building case has no one apartment: no link then.
 */
export function Subtitle({ d }: { d: PanelCase }) {
  const code = d.unitCode;
  // A whole-building case's place is the building's address, not an apartment code.
  const at = code && d.card.place === code ? d.subtitle.indexOf(code) : -1;
  if (!code || at < 0) return <>{d.subtitle}</>;
  return (
    <>
      {d.subtitle.slice(0, at)}
      <Link
        to="/apartments/$code"
        params={{ code }}
        // An expanded case comes back beside the left panel, as the sidebar's links do.
        search={(s) => ({ ...s, view: undefined })}
        className="rounded-sm text-foreground underline decoration-foreground/30 underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {code}
      </Link>
      {d.subtitle.slice(at + code.length)}
    </>
  );
}

export function CaseLoading() {
  return (
    <div role="status" aria-label="Loading the case" className="mx-auto flex w-full max-w-[800px] flex-col gap-3 pt-8 pr-18 pl-10">
      <span className="h-6 w-2/5 rounded-lg bg-muted" />
      <span className="h-4 w-3/5 rounded-md bg-shell" />
      <span className="mt-4 h-4 w-4/5 rounded-md bg-shell" />
      <span className="mt-8 h-4 w-3/5 rounded-md bg-shell" />
      <span className="h-4 w-2/5 rounded-md bg-shell" />
    </div>
  );
}

/** The right panel with nothing open, or something that did not load (`body`: what went wrong). */
export function PanelMessage({ title, body }: { title: string; body?: string }) {
  return (
    <div className="flex flex-1 flex-col justify-center gap-2 px-10 pb-30">
      <span className="text-lg font-bold tracking-[-0.015em]">{title}</span>
      {body && <span className="max-w-[360px] text-muted-foreground">{body}</span>}
    </div>
  );
}

/** The case of a link is not there (gone with a reset, or another manager's): say so, and go back to the cases. */
export function CaseGone() {
  const panel = usePanel();
  return (
    <div className="flex flex-1 flex-col justify-center px-10 pb-30">
      <EmptyState
        mark={<SearchIcon />}
        title="This case isn't here any more"
        body="The link may be from before a reset, or the case is not one of yours."
        actions={
          <QuietButton size="sm" onClick={panel.close}>
            Back to cases
          </QuietButton>
        }
      />
    </div>
  );
}
