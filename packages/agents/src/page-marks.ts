/**
 * A page's own mark in a manual's text: never for a guest's text. The words manuals
 * here use for "page" (English, German, French, Italian, Dutch, Spanish, Polish, Czech) with the number,
 * "of 48" / "von 48" after it. A bare "12/48" is a page only on a line of its own (the running lines go
 * when a page is read); in a sentence it is a real number ("1/8 turn"). Real numbers stay: "1–2 bar",
 * "1/8 turn", "236/5-5", "Kreuzberger Str. 12".
 */
// Not "str.": in an address it is a street ("Kreuzberger Str. 12"); "strona" says it in Polish.
const PAGE_WORD = String.raw`(?:pages?|p\.|pp\.|seite|s\.|pagina|pag\.|página|pág\.|blz\.|strona|strana)`;
export const PAGE_MARK = new RegExp(String.raw`(?<![\p{L}\p{N}])[-–—|·]?\s*${PAGE_WORD}\s*\d+(?:\s*(?:of|von|de|di|van|z|ze|\/)\s*\d+)?(?![\p{N}])\s*[-–—|·]?`, "giu");
/** Whether a text still has a page's mark. */
export const hasPageMark = (text: string) => {
  PAGE_MARK.lastIndex = 0;
  const marked = PAGE_MARK.test(text);
  PAGE_MARK.lastIndex = 0;
  return marked;
};

/** The text without any page's mark. */
export const withoutPageMarks = (text: string) => text.replace(PAGE_MARK, " ").replace(/\s+/g, " ").trim();
