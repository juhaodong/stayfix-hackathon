/**
 * Free text (a note, a reason someone typed) as the end of a sentence: its own "?", "!" or
 * "…" when it has one, else exactly one full stop. "Needs a part" → "Needs a part.", "Needs a part.."
 * → "Needs a part.", "Can the technician try a repair instead?" stays as it is, "Not sure..." and
 * "ok…." → "Not sure…", "ok…". A closing quote or bracket is looked past: `"too expensive."` and
 * `(urgent.)` stay as they are, `"too expensive"` → `"too expensive".`. Empty when the text has no
 * letter or digit ("", "...", "?!"): callers then say nothing after it (no dangling colon).
 */
export function endSentence(text: string): string {
  const t = text.trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return "";
  const closers = /[)\]"”’]+$/.exec(t)?.[0] ?? "";
  if (closers) {
    const body = t.slice(0, -closers.length).trimEnd();
    return /[.?!…]$/.test(body) ? t : `${t}.`;
  }
  const tail = /[.…\s]+$/.exec(t)?.[0] ?? "";
  const s = t.slice(0, t.length - tail.length);
  if (tail.includes("…") || /\.{3,}/.test(tail)) return `${s}…`;
  return /[?!]$/.test(s) ? s : `${s}.`;
}

/** "<lead>: <text>" when the text says something, else "<lead>." (never "lead: " or "lead:  "). */
export const withNote = (lead: string, text: string | null | undefined): string => {
  const s = endSentence(text ?? "");
  return s ? `${lead}: ${s}` : `${lead}.`;
};

/** A guest's words, short enough for one sentence. */
export function quote(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return `“${flat}”`;
  const cut = flat.slice(0, max);
  return `“${cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : max).replace(/[,.;:!?]$/, "")}…”`;
}

/**
 * "gas valve is dead.." → "Gas valve is dead.": first letter upper case, exactly one full stop (a
 * question, an exclamation or a trailing "…" keeps its own mark: `endSentence`). Null when the note is only punctuation ("...").
 */
export const noteSentence = (note: string): string | null => {
  const t = note.trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return null;
  return endSentence(`${t[0]!.toUpperCase()}${t.slice(1)}`);
};
