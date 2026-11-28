// The edit, one item per narration line (narration.json). Panes start at a take's mark ("take/screen#mark")
// plus an offset in seconds; panes of one item that share a mark name stay in sync. Camera keys:
// [seconds into the item, centre x, centre y, zoom] in the screen's own pixels.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../rec/lib.mjs";
import { at } from "./marks.mjs";

const G = "story/guest";
const O = "story/ops";
const F = "story/field";
const GUEST = "Anna · guest app";
const FIELD = "Technician · field app";
const CONSOLE = "Lena · ops console";

function newestGrid() {
  const runs = path.join(ROOT, "..", "..", "apps", "simulator", "runs");
  if (!fs.existsSync(runs)) return null;
  const grids = fs.readdirSync(runs).map((d) => path.join(runs, d, "grid.mp4")).filter((f) => fs.existsSync(f)).sort();
  return grids.at(-1) ?? null;
}

/** The simulator's grid: a stretch from before most verdicts land, played fast. */
export const GRID = { file: process.env.VIDEO_GRID || newestGrid(), from: Number(process.env.VIDEO_GRID_FROM || 30), seconds: 9, speed: Number(process.env.VIDEO_GRID_SPEED || 13) };

export const QR_CODES = [
  { label: "Guest app", url: "https://stayfix-guest.vercel.app" },
  { label: "Ops console", url: "https://stayfix-ops.vercel.app" },
  { label: "Owner portal", url: "https://stayfix-owner.vercel.app" },
  ...(process.env.VIDEO_FIELD_URL ? [{ label: "Field app", url: process.env.VIDEO_FIELD_URL }] : []),
];

/** Seconds between two marks of one screen. */
const gap = (a, b) => {
  try {
    return at(b) - at(a);
  } catch (e) {
    if (process.env.VIDEO_ONLY) return 0;
    throw e;
  }
};

export function timeline() {
  const callAnswerAfterDone = gap(`${G}#call-done`, `${G}#call-answer`);
  const suggestedBeforeRefund = gap(`${O}#refund`, `${O}#refund-suggested`);
  return [
    { layout: "title", say: "title", words: ["Transparency.", "Clarity.", "Context."] },

    { layout: "desk", say: "access", cap: "Check-in steps, codes, Wi-Fi", panes: [{ src: "context/ops", at: "context/ops#access", offset: -0.3, cam: [[0, 960, 540, 1], [0.6, 1080, 700, 1.4]] }] },
    { layout: "desk", say: "plan", cap: "The floor plan, every appliance on it", panes: [{ src: "context/ops", at: "context/ops#plan", offset: -0.2, cam: [[0, 1050, 620, 1.3], [1.2, 640, 640, 1.75]] }] },
    { layout: "desk", say: "files", cap: "Manuals Fixie may use", panes: [{ src: "context/ops", at: "context/ops#files", offset: 0.6, cam: [[0, 1020, 740, 1.45]] }] },

    { layout: "phone", say: "guide", side: "Her code and the check-in guide, in her app", panes: [{ src: G, at: `${G}#home`, offset: -0.2, label: GUEST }] },
    { layout: "phone", say: "door", side: "“Which one is the back building door?”", tag: "Reply in seconds", panes: [{ src: G, at: `${G}#door-answer`, offset: -2.6, label: GUEST }] },
    { layout: "phone", say: "boiler", min: 7.5, side: "F.28, shown on the floor plan", panes: [{ src: G, at: `${G}#boiler-answer`, offset: -1.5, label: GUEST }] },
    {
      layout: "split",
      say: "call",
      cap: "A voice call with Fixie, transcribed live",
      audio: [{ id: "callGuest", at: 1.6 }, { id: "callFixie", at: 8.4 }],
      panes: [
        { src: G, at: `${G}#call-done`, offset: callAnswerAfterDone - 8.6, label: GUEST },
        { src: O, at: `${O}#call-done`, offset: callAnswerAfterDone - 8.6, label: CONSOLE, cam: [[0, 1060, 640, 1.35]] },
      ],
    },
    { layout: "phone", say: "person", side: "A repair job, then a person", panes: [{ src: G, at: `${G}#person`, offset: -1.0, label: GUEST }] },

    { layout: "desk", say: "alert", cap: "Fixie needs a person", panes: [{ src: O, at: `${O}#alert`, offset: -0.6, cam: [[0, 960, 540, 1], [0.9, 640, 820, 1.55]] }] },
    { layout: "desk", say: "group", cap: "One group per case", panes: [{ src: O, at: `${O}#group`, offset: -0.4, cam: [[0, 1180, 560, 1.2]] }] },
    { layout: "desk", say: "assign", min: 3.2, cap: "Book the technician", panes: [{ src: O, at: `${O}#job`, offset: -1.0, cam: [[0, 1600, 560, 1.55]] }] },
    { layout: "phone", say: "accept", min: 4.5, side: "“On my way”, with the time he will be there", panes: [{ src: F, at: `${F}#job`, offset: 0, label: FIELD }] },

    { layout: "split", say: "omw", panes: [{ src: G, at: `${G}#omw`, offset: -2.2, label: GUEST }, { src: F, at: `${F}#omw`, offset: -2.2, label: FIELD }] },
    { layout: "split", say: "held", panes: [{ src: G, at: `${G}#held`, offset: -3.4, label: GUEST }, { src: F, at: `${F}#held`, offset: -3.4, label: FIELD }] },
    { layout: "split", say: "shower", cap: "A web search for a pool nearby", tag: `${Math.round(gap(`${G}#held`, `${G}#shower`))} s later`, panes: [{ src: G, at: `${G}#shower`, offset: 0.2, label: GUEST }, { src: F, at: `${F}#shower`, offset: 0.2, label: FIELD }] },
    {
      layout: "split",
      say: "refund",
      cap: "€30, within Lena's limit",
      panes: [
        { src: G, at: `${G}#refund`, offset: suggestedBeforeRefund - 0.6, label: GUEST },
        { src: O, at: `${O}#refund`, offset: suggestedBeforeRefund - 0.6, label: CONSOLE, cam: [[0, 1680, 600, 1.7]] },
      ],
    },
    {
      layout: "split",
      say: "approved",
      min: 3.6,
      panes: [
        { src: G, at: `${G}#refund`, offset: -1.6, label: GUEST },
        { src: O, at: `${O}#refund`, offset: -1.6, label: CONSOLE, cam: [[0, 1680, 600, 1.5]] },
      ],
    },

    { layout: "desk", say: "board", min: 4.5, cap: "Every job on one board", panes: [{ src: "operations/ops", at: "operations/ops#map", offset: -3.2 }] },
    { layout: "desk", say: "learn", cap: "Playbooks learn from closed cases", panes: [{ src: "operations/ops", at: "operations/ops#suggestion", offset: -0.4, cam: [[0, 960, 540, 1], [1.0, 1560, 480, 1.45]] }] },

    { layout: "grid", say: "grid", cap: "14 situations, AI guests, a judge for each run", panes: [{ grid: true, kind: "desk" }] },
    { layout: "qr", say: "qr", min: 4.5 },
  ];
}
