import type { PlaybookChapter, PlaybookProposal } from "@stayfix/contracts";

/**
 * Chapters as the api writes them (`PlaybookDetail.chapters`, `playbookChapters` in
 * @stayfix/playbook), with a proposal's changes marked. The console composes no sentence about a
 * playbook; it only places the api's lines.
 */
/** The playbook for cases no other covers (`FALLBACK_PLAYBOOK_ID` in the package, without importing its list). */
export const FALLBACK_PLAYBOOK_ID = "other";

export type Line = { text: string; mark?: "added" | "removed" };
export type Chapter = { title: string; lines: Line[] };

const plain = (chapters: PlaybookChapter[]): Chapter[] => chapters.map((c) => ({ title: c.chapter, lines: c.lines.map((text) => ({ text })) }));

/** The api's chapters as they come. */
export const fromApi = plain;

/**
 * The playbook in force with a change marked: `removed` lines struck through where they stand,
 * `added` lines at the end of their chapter. `changes[].chapter` is the chapter's title.
 */
export function markChanges(current: PlaybookChapter[], changes: PlaybookProposal["changes"]): Chapter[] {
  const out = plain(current);
  for (const ch of changes) {
    let target = out.find((c) => c.title === ch.chapter);
    if (!target) out.push((target = { title: ch.chapter, lines: [] }));
    for (const r of ch.removed) {
      const hit = target.lines.find((l) => l.text === r && !l.mark);
      if (hit) hit.mark = "removed";
      else target.lines.push({ text: r, mark: "removed" });
    }
    for (const a of ch.added) target.lines.push({ text: a, mark: "added" });
  }
  return out;
}

/** A new playbook: every chapter is in `changes` with all its lines added; drawn plain. */
export const fromNewPlaybook = (changes: PlaybookProposal["changes"]): Chapter[] => plain(changes.map((c) => ({ chapter: c.chapter, lines: c.added })));
