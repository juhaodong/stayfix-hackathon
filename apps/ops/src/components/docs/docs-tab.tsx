import type { DocumentKind } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, type RefObject } from "react";
import { toast } from "sonner";

import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@stayfix/ui/core/components/ui/dropdown-menu";

import { ME } from "@/lib/api";
import { documentsQuery, failure, useRequestDocument } from "@/lib/queries-docs";

import { TextButton } from "@/components/shell/buttons";

import { DocFocal } from "./doc-focal";
import { DocumentViewer } from "./document-viewer";
import { CaseManuals } from "./manuals";
import { Blank, LoadingRows, QUIET_TEXT, Row } from "./ui";
import { docWord, needsHandling } from "./words";

/** What opened the viewer, to give focus back to it once: a row, the card's "Open the document", the card. */
type Opener = { id: string; from: "row" | "open" | "card" };

/**
 * A case's documents. The document that needs handling is the
 * focal item on top (no card); the rest is a list without dividers, dismissed ones included. `docId` opens one as paper;
 * going back (or Escape) returns focus once to what opened it, never to a button that sends.
 * `hasGuest` is false for a case no guest reported: then Fixie is not asked for papers addressed
 * to a guest.
 */
export function DocsTab({
  caseId,
  docId,
  onOpenDoc,
  hasGuest = true,
  inset = false,
}: {
  caseId: string;
  docId?: string;
  onOpenDoc: (docId: string | undefined) => void;
  hasGuest?: boolean;
  /** In the group's drawer: its narrower padding. */
  inset?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<Opener | null>(null);
  const open = (id: string, from: Opener["from"] = "row") => {
    opener.current = { id, from };
    onOpenDoc(id);
  };
  return (
    <div ref={root} className={cn("mx-auto flex w-full max-w-[800px] flex-col gap-6", inset ? "px-6 pt-4 pb-10" : "px-10 pt-8 pb-12")}>
      {docId ? (
        <DocumentViewer docId={docId} onBack={() => onOpenDoc(undefined)} onOpenDoc={(id) => open(id)} />
      ) : (
        <DocList caseId={caseId} hasGuest={hasGuest} onOpenDoc={open} opener={opener} root={root} />
      )}
    </div>
  );
}

function DocList({
  caseId,
  hasGuest,
  onOpenDoc,
  opener,
  root,
}: {
  caseId: string;
  hasGuest: boolean;
  onOpenDoc: (docId: string, from?: Opener["from"]) => void;
  opener: RefObject<Opener | null>;
  root: RefObject<HTMLDivElement | null>;
}) {
  const { data, error, isPending, refetch } = useQuery(documentsQuery(caseId));

  // Back from the viewer: focus what opened it, once (a later refetch does not pull focus back).
  useEffect(() => {
    const o = opener.current;
    if (!data || !o || !root.current) return;
    opener.current = null;
    const r = root.current;
    const focal = r.querySelector<HTMLElement>(`[data-focal="${CSS.escape(o.id)}"]`);
    const target =
      o.from === "row" ? r.querySelector<HTMLElement>(`[data-row="${CSS.escape(o.id)}"]`) : o.from === "open" ? focal?.querySelector<HTMLElement>('[data-return="open"]') : focal;
    // The document may have moved (sent from the viewer, now a row): find it there, else the card.
    (target ?? r.querySelector<HTMLElement>(`[data-row="${CSS.escape(o.id)}"]`) ?? focal)?.focus();
  }, [data, opener, root]);

  if (isPending) return <LoadingRows label="Loading the documents" />;
  if (error)
    return (
      <Blank title="The documents did not load" action={<TextButton onClick={() => void refetch()}>Try again</TextButton>}>
        {error.message}
      </Blank>
    );

  // At most one thing asks for attention: what waits for the viewer's OK first, then a signature.
  // A refund that waits for the viewer as a lead comes first: the guest waits on it.
  const focal = data.find((d) => d.status === "waiting_lead" && d.decide?.you) ?? data.find((d) => d.status === "needs_ok") ?? data.find((d) => needsHandling(d, ME.id));
  const rest = data.filter((d) => d !== focal);

  return (
    <>
      {focal && (
        <div data-focal={focal.id} tabIndex={-1} className="mb-4 rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <DocFocal doc={focal} onOpen={(from) => onOpenDoc(focal.id, from)} />
        </div>
      )}
      {rest.length > 0 && (
        <div>
          {rest.map((d) => {
            const { word, tone } = docWord(d);
            return <Row key={d.id} rowKey={d.id} title={d.title} line={d.line} word={word} tone={tone} onClick={() => onOpenDoc(d.id)} />;
          })}
        </div>
      )}
      {data.length === 0 && (
        <div className="flex flex-col gap-2 pt-6">
          <span className="text-lg font-bold tracking-[-0.01em]">No documents yet</span>
        </div>
      )}
      {/* Always visible, quiet: the only way to a paper no rule writes (a refund, a confirmation). */}
      {hasGuest && <AskForDocument caseId={caseId} onAsked={onOpenDoc} another={data.length > 0} />}
      <CaseManuals caseId={caseId} />
    </>
  );
}

/**
 * The kinds no rule writes by itself. All three are papers for the guest, so a case without a guest
 * offers none of them and the link is not shown.
 */
const ASKABLE: { kind: DocumentKind; label: string }[] = [
  { kind: "stay_confirmation", label: "A confirmation of stay for the guest" },
  { kind: "compensation", label: "A refund for the guest" },
  { kind: "landlord_confirmation", label: "A landlord’s confirmation for the registration office" },
];

/**
 * "Ask Fixie to write a document" ("another" once the case has one): the choices open at the
 * button (above it when the list is long), not at the end of the page.
 */
function AskForDocument({ caseId, onAsked, another }: { caseId: string; onAsked: (docId: string) => void; another: boolean }) {
  const ask = useRequestDocument();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={ask.isPending}
        render={
          <button
            type="button"
            className={QUIET_TEXT}
          />
        }
      >
        {another ? "Ask Fixie to write another document" : "Ask Fixie to write a document"}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-auto min-w-80 rounded-2xl p-2">
        <DropdownMenuGroup>
          {ASKABLE.map((a) => (
            <DropdownMenuItem
              key={a.kind}
              onClick={() => ask.mutate({ caseId, kind: a.kind }, { onSuccess: (d) => onAsked(d.id), onError: (e) => toast.error(failure(e)) })}
              className="min-h-11 rounded-xl px-3 text-base"
            >
              {a.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
