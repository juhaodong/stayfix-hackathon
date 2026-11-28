/**
 * Chat text as people expect it in a messaging app: line breaks kept, `**bold**` shown at medium weight (DESIGN.md: body text is 400 or 500),
 * everything else literal (no HTML, no links, no headings).
 */
export function ChatText({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return <>{parts.map((p, i) => (i % 2 ? <strong key={i} className="font-medium">{p}</strong> : p))}</>;
}
