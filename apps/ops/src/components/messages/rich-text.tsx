import { useNavigate } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { toast } from "sonner";

import { LINK } from "@/components/shell/buttons";
import { caseIdForTicket } from "@/lib/queries";

/**
 * A room's text as a messaging app shows it: line breaks kept, `**bold**` at medium weight,
 * lines that begin with "- ", "* " or "1." as a list (Fixie's answers are written that way), and a
 * ticket's key (SF-123) as a link that opens its case on Fix, as in the private chat with Fixie.
 * Everything else is literal: no HTML, no headings, no other links.
 */
export function ChatText({ text }: { text: string }) {
  return <>{blocksOf(text).map((b, i) => (b.kind === "text" ? <Fragment key={i}>{inline(b.text)}</Fragment> : <List key={i} block={b} />))}</>;
}

export type Block = { kind: "text"; text: string } | { kind: "list"; ordered: boolean; items: string[] };

const ITEM = /^\s{0,3}(?:([-*•])|(\d{1,2})[.)])\s+(\S.*)$/;

/**
 * The text cut into runs of plain lines and lists. A list is two or more lines in a row that begin
 * with a mark (one line with a dash is a sentence that starts with a dash); the blank line a writer
 * leaves before or after a list belongs to the list's own spacing.
 */
export function blocksOf(text: string): Block[] {
  const lines = text.split("\n");
  const out: Block[] = [];
  let plain: string[] = [];
  const flush = () => {
    if (plain.length) out.push({ kind: "text", text: plain.join("\n") });
    plain = [];
  };
  for (let i = 0; i < lines.length; ) {
    const first = ITEM.exec(lines[i]!);
    if (!first) {
      plain.push(lines[i++]!);
      continue;
    }
    const ordered = !!first[2];
    const items: string[] = [];
    let j = i;
    for (; j < lines.length; j++) {
      const m = ITEM.exec(lines[j]!);
      if (!m || !!m[2] !== ordered) break;
      items.push(m[3]!);
    }
    if (items.length < 2) {
      plain.push(lines[i++]!);
      continue;
    }
    // The blank line before the list is the list's own room above.
    while (plain.length && !plain.at(-1)!.trim()) plain.pop();
    flush();
    out.push({ kind: "list", ordered, items });
    i = j;
    while (i < lines.length && !lines[i]!.trim()) i++;
  }
  flush();
  return out;
}

function List({ block }: { block: Extract<Block, { kind: "list" }> }) {
  const Tag = block.ordered ? "ol" : "ul";
  return (
    // Its own lines, so the list never inherits the bubble's pre-wrap line breaks.
    <Tag className={`my-1 flex flex-col gap-1 pl-5 whitespace-normal ${block.ordered ? "list-decimal" : "list-disc"}`}>
      {block.items.map((item, i) => (
        <li key={i} className="pl-1 marker:text-muted-foreground">
          {inline(item)}
        </li>
      ))}
    </Tag>
  );
}

const KEY = /\b(SF-\d+)\b/g;

/** Bold and ticket keys inside one run of text. */
function inline(text: string): ReactNode[] {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) =>
    i % 2 ? (
      <strong key={i} className="font-medium">
        {keys(part)}
      </strong>
    ) : (
      <Fragment key={i}>{keys(part)}</Fragment>
    ),
  );
}

function keys(text: string): ReactNode[] {
  return text.split(KEY).map((part, i) => (i % 2 ? <TicketLink key={i} ticketKey={part} /> : part));
}

/** A ticket's key: opens its case on the Fix tab, in the right panel (the room it was said in may be that case's). */
function TicketLink({ ticketKey }: { ticketKey: string }) {
  const navigate = useNavigate();
  const open = async () => {
    const caseId = await caseIdForTicket(ticketKey).catch(() => null);
    // Not there, another manager's, or a job without a case: said, never a click that does nothing.
    if (!caseId) return void toast.error(`Ticket ${ticketKey} is not on your board.`);
    void navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, case: caseId, tab: "fix" as const, doc: undefined, chat: undefined, fixie: undefined }) });
  };
  return (
    <button type="button" data-ticket-key={ticketKey} onClick={() => void open()} className={`${LINK} font-medium whitespace-nowrap`}>
      {ticketKey}
    </button>
  );
}
