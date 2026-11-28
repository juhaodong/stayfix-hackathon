import type { DocumentSection } from "@stayfix/contracts";

/** Builders for the parts of a paper. Rows with a missing value are left out. */

type Row = readonly [label: string, value: string | null | undefined | false];

export const text = (heading: string | null, paragraphs: string[]): DocumentSection => ({ kind: "text", heading, paragraphs });

export const facts = (heading: string | null, rows: Row[]): DocumentSection => ({
  kind: "facts",
  heading,
  rows: rows.flatMap(([label, value]) => (value ? [{ label, value }] : [])),
});

/** The last row is the total. */
export const money = (heading: string | null, rows: [label: string, cents: number][]): DocumentSection => ({
  kind: "money",
  heading,
  rows: rows.map(([label, cents]) => ({ label, cents })),
});

export const times = (heading: string | null, rows: [when: string, text: string][]): DocumentSection => ({
  kind: "times",
  heading,
  rows: rows.map(([when, t]) => ({ when, text: t })),
});

export const photos = (heading: string | null, items: { attachmentId: string | null; caption: string }[]): DocumentSection => ({ kind: "photos", heading, items });

export const note = (heading: string | null, lines: string[]): DocumentSection => ({ kind: "note", heading, lines });

export const signatures = (rows: { role: string; name: string | null; signedAt: string | null }[]): DocumentSection => ({ kind: "signatures", rows });

/** Leaves out sections that came out empty (no rows, no photos). */
export function compact(sections: (DocumentSection | null | false)[]): DocumentSection[] {
  return sections.filter((s): s is DocumentSection => {
    if (!s) return false;
    switch (s.kind) {
      case "text":
        return s.paragraphs.length > 0;
      case "facts":
      case "money":
      case "times":
      case "signatures":
        return s.rows.length > 0;
      case "photos":
        return s.items.length > 0;
      case "note":
        return s.lines.length > 0;
    }
  });
}
