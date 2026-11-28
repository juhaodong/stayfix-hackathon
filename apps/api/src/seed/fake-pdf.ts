/**
 * A small, real PDF written by hand: one page per list of lines, Helvetica, A4. For the seed's
 * invented manuals (no real manual is available); unpdf reads it like any other PDF.
 */
/**
 * `opts.header` / `opts.footer` (page index → line, null for none) replace the default header ("<title> -
 * page N"), for a manual like real ones: a cover without a header, a footer with the page number.
 */
export function fakePdf(title: string, pages: string[][], opts?: { header?: (i: number) => string | null; footer?: (i: number) => string | null }): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, (c) => ({ "ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss", "–": "-", "—": "-", "°": " deg", "·": "-", "’": "'" })[c] ?? "?");
  const objects: string[] = [];
  const add = (body: string) => objects.push(body); // its 1-based object number
  const catalog = add(""); // filled below
  const pagesObj = add("");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  pages.forEach((lines, i) => {
    const [head, ...body] = lines;
    const header = opts ? (opts.header?.(i) ?? null) : `${title} - page ${i + 1}`;
    const footer = opts?.footer?.(i) ?? null;
    const text = [
      ...(header ? ["BT", `/F2 9 Tf 56 806 Td (${esc(header)}) Tj`, "ET"] : []),
      "BT",
      `/F2 15 Tf 56 770 Td 20 TL (${esc(head ?? "")}) Tj`,
      "/F1 11 Tf 15 TL T*",
      ...body.map((l) => `(${esc(l)}) ' `),
      "ET",
      ...(footer ? ["BT", `/F1 9 Tf 56 40 Td (${esc(footer)}) Tj`, "ET"] : []),
    ].join("\n");
    const content = add(`<< /Length ${Buffer.byteLength(text, "latin1")} >>\nstream\n${text}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`));
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
