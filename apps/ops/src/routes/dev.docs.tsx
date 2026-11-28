import type { DocumentBody, DocumentKind } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { ScaledPaper, usePrintPaper } from "@/components/docs/document-paper";
import { DocsTab } from "@/components/docs/docs-tab";
import { QuietButton } from "@/components/shell/buttons";
import { FIXTURES } from "@/lib/api";

/**
 * Development only (a production build redirects it to /): the documents interface in each of its
 * states, and the twelve papers, at the panel's width or full width.
 * Needs VITE_FIXTURES=1. Not linked from the console; in the console the case panel's Documents tab
 * mounts the same `DocsTab`.
 * Its search params are its own (`state`, `kind`, `open`, `width`): the shell's root params
 * (`case`, `tab`, `doc`, `fixie`, `view`) are left alone.
 */
type Search = { state?: string; kind?: DocumentKind; open?: string; width?: "full" };

export const Route = createFileRoute("/dev/docs")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw redirect({ to: "/" });
  },
  validateSearch: (s: Record<string, unknown>): Search => ({
    state: typeof s.state === "string" ? s.state : undefined,
    kind: typeof s.kind === "string" ? (s.kind as DocumentKind) : undefined,
    open: typeof s.open === "string" ? s.open : undefined,
    width: s.width === "full" ? "full" : undefined,
  }),
  component: DevDocs,
});

const CASE_OF: Record<string, string> = {
  docs: "case_water",
  "docs-sign": "case_lift",
  "docs-open": "case_lift",
  "docs-draft": "case_wifi",
  "docs-moved": "case_bath",
  "docs-insurance": "case_dish",
  "docs-closed": "case_keypad",
  "docs-declined": "case_lift_declined",
  "no-guest": "case_dish",
  empty: "case_empty",
  error: "case_missing",
};
const KINDS: DocumentKind[] = [
  "repair_order",
  "cost_approval",
  "supplier_order",
  "warranty_claim",
  "insurance_notice",
  "building_notice",
  "apartment_change",
  "compensation",
  "stay_confirmation",
  "landlord_confirmation",
  "incident_report",
  "case_file",
];

function DevDocs() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/dev/docs" });
  const state = search.kind ? null : (search.state ?? "docs");
  const [papers, setPapers] = useState<Record<string, DocumentBody> | null>(null);
  const [costApproval, setCostApproval] = useState<string | undefined>();

  useEffect(() => {
    if (!import.meta.env.DEV || !FIXTURES) return;
    void import("@/fixtures/docs").then((m) => {
      setPapers(m.PAPERS);
      setCostApproval(m.documents.find((d) => d.kind === "cost_approval")?.id);
    });
  }, []);

  const go = (s: Search) => void navigate({ search: { width: search.width, ...s } });
  // docs-open: the cost approval, opened, until someone goes back.
  const docId = search.open ?? (state === "docs-open" && search.open === undefined ? costApproval : undefined);

  if (!FIXTURES) return <p className="p-7 text-muted-foreground">Start the console with VITE_FIXTURES=1 to see these states.</p>;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-shell">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b bg-background px-7 py-3 text-base">
        <span className="font-medium">Documents</span>
        {Object.keys(CASE_OF).map((s) => (
          <Pick key={s} on={state === s} onClick={() => go({ state: s, open: undefined })}>
            {s}
          </Pick>
        ))}
        <span className="ml-4 font-medium">Papers</span>
        {KINDS.map((k) => (
          <Pick key={k} on={search.kind === k} onClick={() => go({ kind: k, open: undefined })}>
            {k.replace("_", " ")}
          </Pick>
        ))}
        <span className="ml-4 font-medium">Width</span>
        <Pick on={search.width !== "full"} onClick={() => void navigate({ search: { ...search, width: undefined } })}>
          panel
        </Pick>
        <Pick on={search.width === "full"} onClick={() => void navigate({ search: { ...search, width: "full" } })}>
          full
        </Pick>
      </div>
      <div className={cn("mx-auto my-6 w-full rounded-2xl border bg-background", search.width === "full" ? "max-w-none" : "max-w-[700px]")}>
        {search.kind ? (
          papers?.[search.kind] && <PaperPreview body={papers[search.kind]!} />
        ) : (
          <DocsTab
            key={state}
            caseId={CASE_OF[state!] ?? CASE_OF.docs!}
            hasGuest={state !== "no-guest"}
            docId={docId}
            onOpenDoc={(id) => go({ state: state!, open: id ?? "" })}
          />
        )}
      </div>
    </div>
  );
}

function PaperPreview({ body }: { body: DocumentBody }) {
  const { print, copy } = usePrintPaper(body);
  return (
    <div className="flex flex-col gap-4 p-7">
      <QuietButton className="self-start" onClick={print}>
        Download
      </QuietButton>
      <ScaledPaper body={body} />
      {copy}
    </div>
  );
}

function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} className={cn("cursor-pointer", on ? "font-medium text-primary underline underline-offset-2" : "text-muted-foreground hover:text-foreground")}>
      {children}
    </button>
  );
}
