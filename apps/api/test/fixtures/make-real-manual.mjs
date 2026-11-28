// Writes `real-manual.pdf` with a real PDF generator (Chromium's print to PDF, through Playwright), for the
// scrubber's tests: a cover, a running header unlike the system's title, a footer with the page
// number, and body text with words that are also in titles, a fraction and a street with a number.
// Run: node apps/api/test/fixtures/make-real-manual.mjs
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";

const page = (title, ...lines) => `<section><h2>${title}</h2>${lines.map((l) => `<p>${l}</p>`).join("")}</section>`;
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { font: 12pt Helvetica, Arial, sans-serif; } section { break-after: page; } section:last-child { break-after: auto; }
  .cover { text-align: center; padding-top: 30vh; }
</style></head><body>
<section class="cover"><h1>Vaillant ecoTEC plus</h1><p>Betriebsanleitung und Installationsanleitung</p></section>
${page("1 Safety", "If you smell gas, open the windows and leave the building.", "The boiler heats the hot water and the radiators.")}
${page("2 Hot water", "Set the hot water temperature with the arrows. The washing machine and the dishwasher take water from the same pipe.")}
${page("3 Water pressure", "The pressure should be between 1 and 2 bar when the heating is cold.", "Open the filling valve 1/8 turn at a time and watch the gauge.", "Service partner: Haustechnik Lange, Kreuzberger Str. 12, 10965 Berlin.")}
${page("4 Status codes", "F.22 water pressure too low: see chapter 3.", "Weitere Hinweise siehe Seite 7 von 9.")}
</body></html>`;

const browser = await chromium.launch();
const p = await browser.newPage();
await p.setContent(html);
await p.pdf({
  path: fileURLToPath(new URL("./real-manual.pdf", import.meta.url)),
  format: "A4",
  displayHeaderFooter: true,
  margin: { top: "60px", bottom: "60px", left: "40px", right: "40px" },
  headerTemplate: `<div style="font-size:9px;width:100%;padding:0 40px">ecoTEC plus VC 206/5-5 Betriebsanleitung</div>`,
  footerTemplate: `<div style="font-size:9px;width:100%;text-align:center">- <span class="pageNumber"></span> -</div>`,
});
await browser.close();
