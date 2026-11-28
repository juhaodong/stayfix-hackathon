import { cn } from "@stayfix/ui/lib/utils";
import type { ReactNode } from "react";

import { TextButton } from "@/components/shell/buttons";
import { PAGE_COLUMN, PanelTitle, WIDE_PAGE_COLUMN } from "@/components/shell/panel";
import { Blank, LoadingRows } from "@/components/shell/page-parts";
import { GROUP_TITLE } from "@/components/shell/rows";

/**
 * A page of the left panel that is not the board (DESIGN.md §3.5): the shell's `PanelTitle`, one
 * sentence that says what the page is (`about`), then its sections, in the page's column. The
 * shell's panel scrolls it.
 */
export function RefPage({
  title,
  about,
  back,
  aside,
  beside,
  compact,
  wide,
  wrap,
  children,
}: {
  title: string;
  about?: ReactNode;
  back?: { label: string; onClick: () => void };
  aside?: ReactNode;
  /** Right after the title (a status: "2 suggestions"). */
  beside?: ReactNode;
  /**
   * A page of dense reference (the Playbook pages): the sentence at 14px, close under the
   * title. "flow": a playbook's flow page, whose title row holds a button (Edit, expand), so the
   * sentence sits 4px lower and further from what follows.
   */
  compact?: boolean | "flow";
  /** A playbook's lanes: the column takes 1288px of content instead of 1200 (DESIGN.md §3.9). */
  wide?: boolean;
  /** A narrow page: the title row wraps (PanelTitle's `wrap`). */
  wrap?: boolean;
  children: ReactNode;
}) {
  return (
    // The Playbook pages (compact) set their 14 and 16px text at the design's 1.45 line height.
    <div className={cn("flex flex-1 flex-col bg-background", compact && "[&_.text-base]:leading-[1.45] [&_.text-sm]:leading-[1.45]")}>
      <PanelTitle title={title} back={back} right={aside} wide={wide} wrap={wrap}>
        {beside}
      </PanelTitle>
      <div className={cn(wide ? WIDE_PAGE_COLUMN : PAGE_COLUMN, "flex flex-col pb-12")}>
        {about && <p className={cn("m-0 text-muted-foreground", compact === "flow" ? "-mt-1 pb-4 text-sm" : compact ? "-mt-2 pb-3 text-sm" : "pb-6 text-base")}>{about}</p>}
        {children}
      </div>
    </div>
  );
}

/** A plain sentence at the top of a page: a fact about the thing the page shows. */
export function Lead({ children }: { children: ReactNode }) {
  return <p className="m-0 mb-6 text-muted-foreground">{children}</p>;
}

/** A labelled list of terms: "Good to know", "What the management contract says". */
export function Terms({ label, rows }: { label: string; rows: { label: string; value: string }[] }) {
  return (
    <section className="pt-8">
      <h3 className={cn(GROUP_TITLE, "m-0 mb-3")}>{label}</h3>
      <dl className="m-0 grid grid-cols-[140px_minmax(0,1fr)] gap-x-6 gap-y-3">
        {rows.map((r) => (
          <Term key={r.label} label={r.label} value={r.value} />
        ))}
      </dl>
    </section>
  );
}
const Term = ({ label, value }: { label: string; value: string }) => (
  <>
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="m-0">{value}</dd>
  </>
);

/**
 * A section with its title ("Berlin", "Open work"): 32px from the section before it. `aside` stands at
 * the right end of the title's line (a count, a link).
 */
export function Group({ label, first, aside, children }: { label?: string; first?: boolean; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className={first ? "" : "pt-8"}>
      {label && (
        <div className="flex min-h-8 items-baseline gap-4 pb-2">
          <h3 className={cn(GROUP_TITLE, "m-0 min-w-0 flex-1")}>{label}</h3>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** Quiet actions and facts at the foot of a page: set off by space, not a line. */
export function Foot({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mt-8 flex flex-col items-start gap-2", className)}>{children}</div>;
}
export function FootText({ children }: { children: ReactNode }) {
  return <p className="m-0 flex min-h-11 items-center text-base text-muted-foreground">{children}</p>;
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="pt-2">
      <LoadingRows label={label} />
    </div>
  );
}

export function Failed({ title, error, retry }: { title: string; error: Error; retry: () => void }) {
  return (
    <Blank title={title} action={<TextButton onClick={retry}>Try again</TextButton>}>
      {error.message}
    </Blank>
  );
}
