#!/usr/bin/env node
// What can be clicked looks like it (DESIGN.md §3.6): an audit of the console in a real browser.
//
//   pnpm audit:clickable --api http://localhost:3000 --ops http://localhost:5174 [--json out.json]
//   pnpm audit:clickable --all …         also the whole window, with the board and the case's header
//   pnpm audit:clickable --design A1,A2 --ops http://localhost:5296
//                                        only the design harness's frames (/design/<id>, `[data-frame]`) of a
//                                        console run with VITE_FIXTURES=1; no api is asked. An entry that starts
//                                        with "/" is a page of the console on its fixtures, its left panel
//                                        audited (`--design /people/tom`). The guest app's harness works
//                                        the same with --ops pointing at it (`--design T2-pick`).
//   pnpm audit:clickable --self-test …   plants a bare-text button, a pointer cursor and an underline on
//                                        plain text, and passes only if the audit names all three
//
// Inside a case (the decision, the steps, the room and its box, the papers), in Fixie's chat, on the
// pages of the left panel that are not the board, in menus and dialogs it checks that
//   1. every control (button, link, role=button) has one of the four shapes: filled, outlined, a link
//      (underlined), or a row with a chevron; or is one of the named kinds that have their own
//      convention (a tab, a sidebar page, a menu's item, a field, the panels' separator, a thumbnail);
//   2. nothing that is not a control has the pointer cursor or an underline, and no click handler
//      sits on something that is not a control;
//   3. every control changes on hover and shows focus (a ring, or a field's darker border).
// Read-only: it opens menus and dialogs and closes them; every non-GET request is blocked.
// Exits non-zero when anything fails. Needs Chromium for the repo's Playwright.

import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const { values: args } = parseArgs({
  options: {
    api: { type: "string", default: "http://localhost:3000" },
    ops: { type: "string", default: "http://localhost:5174" },
    json: { type: "string" },
    // Plants three faults on the first screen and passes only if the audit names all three.
    "self-test": { type: "boolean", default: false },
    // Also the whole window with the board and the case's header.
    all: { type: "boolean", default: false },
    // Comma-separated design screens: audit their harness frames on a fixtures console, without the api.
    design: { type: "string" },
    width: { type: "string", default: "1440" },
    height: { type: "string", default: "900" },
  },
});
const API = new URL(args.api).origin;
const OPS = new URL(args.ops).origin;
const PEOPLE = { lena: "Lena Meyer", jonas: "Jonas Becker" };

async function get(path, who) {
  const res = await fetch(`${API}${path}`, { headers: { "x-staff-id": who, "x-staff-name": PEOPLE[who] } });
  if (!res.ok) throw new Error(`GET ${path} answered ${res.status}`);
  return res.json();
}
const getOr = (path, who, fallback) => get(path, who).catch(() => fallback);

// ---- Which cases show what: found by what they are, never by id. ----
const DESIGN = args.design ? args.design.split(",").filter(Boolean) : null;
// The case read model: the list's open rows, and each case's view, Work and papers.
const JONAS = "8f743b3dd2a2a18bd68c8663";
const LENA = "80204b2637f39f058f9823c3";
const list = DESIGN ? { items: [] } : await get("/cases?scope=all", JONAS);
const cards = list.items.filter((c) => c.group !== "closed" && !c.conversationId);
const details = [];
for (const c of cards) {
  const [view, fix, docs] = await Promise.all([get(`/cases/${c.caseId}`, JONAS), get(`/cases/${c.caseId}/work`, JONAS), getOr(`/cases/${c.caseId}/documents`, JONAS, { documents: [] })]);
  details.push({ card: view.card, closed: view.closed, moved: !!view.guest?.nowIn, fix, documents: docs.documents });
}
const pick = (test) => details.find(test)?.card.caseId ?? null;
const CASE = {
  // "Who takes …?" with candidates.
  who: pick((d) => d.fix.callouts.some((c) => c.kind === "unassigned" && c.candidates.length > 0)),
  // A step with actions, and a next job.
  steps: pick((d) => d.fix.steps.some((s) => s.actions.some((a) => a === "mark_fixed" || a === "set_eta"))) ?? pick((d) => d.fix.next.length > 0),
  // A guest in the room.
  guest: pick((d) => d.card.origin === "guest" && !d.closed),
  // "Move the guest": a guest's open case whose guest has not been moved, with its Work's steps.
  move: pick((d) => d.card.origin === "guest" && !!d.card.guestName && !d.closed && !d.moved && d.fix.steps.length > 0),
  // Papers.
  docs: pick((d) => d.documents.some((x) => x.status === "needs_ok")) ?? pick((d) => d.documents.length > 0),
};
const paper = CASE.docs ? ((await get(`/cases/${CASE.docs}/documents`, LENA)).documents.find((d) => d.status !== "planned") ?? null) : null;

const APARTMENT = DESIGN ? null : ((await get("/apartments", LENA)).find((x) => x.openCase || x.openTickets > 0)?.code ?? null);
const PLAYBOOK = DESIGN ? null : ((await get("/playbooks", LENA)).rows?.find((r) => !r.isNew)?.names[0]?.id ?? null);
const proposals = DESIGN ? [] : await get("/playbooks/proposals", LENA);
const PROPOSAL = (proposals.find((x) => x.status === "pending") ?? proposals[0])?.id ?? null;

const menu = (name) => async (page) => {
  await page.getByRole("button", { name }).first().click();
  await page.locator('[role="menu"]').first().waitFor();
};
/** The Plan tab switched to Drawing, then a tool of the strip pressed. */
const drawing = (tool) => async (page) => {
  await page.getByRole("tab", { name: "Drawing", exact: true }).click();
  await page.locator('svg[role="application"]').waitFor();
  await page.locator('svg[role="application"]').scrollIntoViewIfNeeded();
  if (tool) await page.getByRole("toolbar", { name: "Drawing tools" }).getByRole("button", { name: tool, exact: true }).click();
};
// A dialog a Work button opens. Below 1180px the team drawer is a modal dialog itself (`#case-drawer`):
// wait for, and audit, the other one, or the drawer passes for the dialog.
const DIALOG = '[role="dialog"]:not(#case-drawer)';
const dialog = (name) => async (page) => {
  await page.getByRole("button", { name, exact: true }).first().click();
  await page.locator(DIALOG).first().waitFor();
};

const TAB = "#case-tabpanel";
const LEFT = "[data-panel=left]";
const RIGHT = "[data-panel=right]";
const audience = (page) => page.locator("[data-composer-box] button[aria-haspopup]").first();
const STATES = DESIGN
  ? DESIGN.map((id) =>
      id.startsWith("/")
        ? { name: `page ${id}`, who: JONAS, url: id, scope: LEFT }
        : { name: `design ${id}`, who: JONAS, url: `/design/${id}?fixture=design-${id}`, scope: "[data-frame]" },
    )
  : [
  // What stands inside a case (the decision, the steps, the room and its box, the papers).
  { name: "Work: who takes it", who: JONAS, url: CASE.who && `/cases?case=${CASE.who}&tab=fix`, scope: TAB },
  { name: "Work: steps, next jobs", who: JONAS, url: CASE.steps && `/cases?case=${CASE.steps}&tab=fix`, scope: TAB },
  // The chat is the group panel itself; Work and Documents are its drawer (`#case-tabpanel`).
  { name: "Chat: the room and its box (to the guest)", who: LENA, url: CASE.guest && `/cases?case=${CASE.guest}&tab=chat`, scope: RIGHT },
  {
    // the group's second audience is "Only you", a private question to Fixie.
    name: "Chat: a private question for Fixie typed",
    who: JONAS,
    url: CASE.guest && `/cases?case=${CASE.guest}&tab=chat`,
    scope: RIGHT,
    prepare: async (page) => {
      if (!/^Only you/.test((await audience(page).innerText()).trim())) {
        await audience(page).click();
        await page.getByRole("menuitemradio", { name: /^Only you/ }).click();
      }
      await page.getByPlaceholder("Ask Fixie").fill("What is open here?");
    },
  },
  { name: "Documents", who: LENA, url: CASE.docs && `/cases?case=${CASE.docs}&tab=docs`, scope: TAB },
  { name: "Documents: a paper open", who: LENA, url: paper && `/cases?case=${CASE.docs}&tab=docs&doc=${paper.id}`, scope: TAB },
  { name: "Fixie's chat", who: LENA, url: "/cases?fixie=true", scope: "[data-panel=right]" },
  { name: "the separator between the panels", who: LENA, url: "/cases", scope: '[role="separator"]' },
  // The single pages (only Cases has two panels).
  { name: "Board: lanes", who: JONAS, url: "/board", scope: LEFT },
  { name: "Board: a case open beside the lanes", who: JONAS, url: CASE.who && `/board?case=${CASE.who}`, scope: "main, [data-panel]" },
  { name: "Board: map", who: JONAS, url: "/board?mode=map", scope: LEFT },
  { name: "Apartments", who: LENA, url: "/apartments", scope: LEFT },
  { name: "an apartment", who: LENA, url: APARTMENT && `/apartments/${APARTMENT}`, scope: LEFT },
  // The floor plan and its drawing editor: Lindenhof Loft 31 (LST-7304) has a plan.
  { name: "an apartment's plan", who: JONAS, url: DESIGN ? null : "/apartments/LST-7304?section=plan", scope: LEFT },
  { name: "the plan's drawing editor", who: JONAS, url: DESIGN ? null : "/apartments/LST-7304?section=plan", prepare: drawing(), scope: LEFT },
  { name: "the drawing editor: furniture", who: JONAS, url: DESIGN ? null : "/apartments/LST-7304?section=plan", prepare: drawing("Furniture"), scope: LEFT },
  { name: "the drawing editor: the tracing underlay", who: JONAS, url: DESIGN ? null : "/apartments/LST-7304?section=plan", prepare: drawing("Tracing underlay"), scope: LEFT },
  {
    name: "the drawing editor: a piece of furniture chosen",
    who: JONAS,
    url: DESIGN ? null : "/apartments/LST-7304?section=plan",
    prepare: async (page) => {
      await drawing()(page);
      // The seed's double bed in bedroom 1 (x 7–9, y 0.9–2.5 m): click its middle through the drawing's transform.
      const [x, y] = await page.evaluate(() => {
        const s = document.querySelector('svg[role="application"]');
        const p = s.createSVGPoint();
        p.x = 800;
        p.y = 170;
        const q = p.matrixTransform(s.getScreenCTM());
        return [q.x, q.y];
      });
      await page.mouse.click(x, y);
      await page.getByRole("dialog", { name: "Double bed" }).waitFor();
    },
    scope: LEFT,
  },
  { name: "Playbooks", who: LENA, url: "/playbooks", scope: LEFT },
  { name: "a playbook", who: LENA, url: PLAYBOOK && `/playbooks/${PLAYBOOK}`, scope: LEFT },
  { name: "a suggested change to a playbook", who: LENA, url: PROPOSAL && `/playbooks/proposals/${PROPOSAL}`, scope: LEFT },
  { name: "Teams", who: LENA, url: "/teams", scope: LEFT },
  // Menus and dialogs.
  {
    name: "menu: who reads the message",
    who: LENA,
    url: CASE.guest && `/cases?case=${CASE.guest}&tab=chat`,
    prepare: async (page) => {
      await audience(page).click();
      await page.locator('[role="menu"]').first().waitFor();
    },
    scope: '[role="menu"]',
    menu: true,
  },
  { name: "dialog: Add a job", who: JONAS, url: CASE.steps && `/cases?case=${CASE.steps}&tab=fix`, prepare: dialog("Add a job"), scope: DIALOG },
  { name: "dialog: Estimate a cost", who: JONAS, url: CASE.steps && `/cases?case=${CASE.steps}&tab=fix`, prepare: dialog("Estimate a cost"), scope: DIALOG },
  { name: "dialog: Move the guest", who: JONAS, url: CASE.move && `/cases?case=${CASE.move}&tab=fix`, prepare: dialog("Move the guest"), scope: DIALOG },
  { name: "dialog: Change the time", who: JONAS, url: CASE.steps && `/cases?case=${CASE.steps}&tab=fix`, prepare: dialog("Change the time"), scope: DIALOG },
  // With --all: the whole window, the board and the case's header included. 
  // two as a list of groups and a group; until it lands they are as they were and do not pass.
  ...(args.all
    ? [
        // The chat with its drawer closed: at this width the drawer lies over the chat (its controls are checked on the Work screens).
        { name: "the whole window: Cases and a case", who: JONAS, url: CASE.who && `/cases?case=${CASE.who}&tab=chat` },
        { name: "menu: whose cases", who: LENA, url: "/cases", prepare: menu(/^(Everything|Mine|Guest communication)/), scope: '[role="menu"]', menu: true },
        { name: "menu: people of the case", who: LENA, url: CASE.guest && `/cases?case=${CASE.guest}&tab=fix`, prepare: menu(/^In this (case|group)/), scope: '[role="menu"]', menu: true },
      ]
    : []),
];

// ---- In the page ----

/** Tags every control with its shape or its named kind, and lists what looks clickable but is not. */
function inspect(scopeSelector) {
  const CONTROL = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="separator"][tabindex], summary, input, select, textarea';
  const root = scopeSelector ? document.querySelector(scopeSelector) : document.body;
  if (!root) return { controls: [], strays: [], missingScope: true };
  const rgba = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return /^(oklch|oklab|color|lab|lch)\(/.test(c) ? [0, 0, 0, / \/ 0(\.0+)?\)?$/.test(c) ? 0 : 1, c] : [0, 0, 0, 0, c];
    const p = m[1].split(/[,/ ]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1, c];
  };
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
      if (n.getAttribute("aria-hidden") === "true" && n !== el && !n.matches("[data-slot=icon]")) return false;
    }
    return !el.closest("[data-sonner-toaster], .sr-only");
  };
  // The colour behind an element: the first ancestor that paints one.
  const behind = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c[3] > 0.5) return c[4];
    }
    return "rgb(255, 255, 255)";
  };
  const words = (el) => (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const underlined = (el) => [el, ...el.querySelectorAll("*")].some((n) => getComputedStyle(n).textDecorationLine.includes("underline") && (n.textContent ?? "").trim());

  function named(el) {
    const role = el.getAttribute("role");
    if (role === "tab" && el.closest('[role="tablist"]')) return "tab";
    if (/^(menuitem|menuitemradio|menuitemcheckbox|option)$/.test(role ?? "")) return "menu item";
    if (role === "separator") return "separator";
    if (el.closest('nav[aria-label="Main"]')) return "sidebar";
    if (el.matches("input, select, textarea")) return "field";
    if (getComputedStyle(el).cursor === "text") return "field";
    if (el.matches("a") && el.children.length === 1 && el.firstElementChild.matches("img")) return "thumbnail";
    return null;
  }
  function shape(el) {
    const cs = getComputedStyle(el);
    if (el.querySelector("[data-row-chevron]")) return "row";
    const sides = ["Top", "Right", "Bottom", "Left"].map((s) => parseFloat(cs[`border${s}Width`]) >= 1 && cs[`border${s}Style`] !== "none" && rgba(cs[`border${s}Color`])[3] >= 0.08);
    if (sides.every(Boolean)) return "outlined";
    const bg = rgba(cs.backgroundColor);
    if (bg[3] > 0.5 && bg[4] !== behind(el.parentElement)) return "filled";
    if (underlined(el)) return "link";
    return null;
  }

  const controls = [];
  let n = 0;
  for (const el of [...(root.matches(CONTROL) ? [root] : []), ...root.querySelectorAll(CONTROL)]) {
    if (!shown(el)) continue;
    const kind = named(el) ?? shape(el);
    const id = `c${n++}`;
    el.setAttribute("data-audit", id);
    controls.push({
      id,
      kind,
      tag: el.tagName.toLowerCase() + (el.getAttribute("role") ? `[role=${el.getAttribute("role")}]` : ""),
      words: words(el),
      disabled: el.matches(":disabled, [aria-disabled=true], [data-disabled]"),
      current: el.matches('[aria-selected="true"], [aria-pressed="true"], [aria-current], [aria-checked="true"], [data-popup-open]'),
      // A menu's item under the keyboard already has the look hover gives.
      highlighted: el.matches("[data-highlighted]") || el === document.activeElement,
    });
  }

  // What looks clickable and is not a control.
  const strays = [];
  const inControl = (el) => !!el.closest(`${CONTROL}, label`);
  const propsKey = (el) => Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  for (const el of root.querySelectorAll("*")) {
    if (!shown(el) || inControl(el)) continue;
    const cs = getComputedStyle(el);
    const parent = el.parentElement ? getComputedStyle(el.parentElement) : null;
    if (cs.cursor === "pointer" && parent?.cursor !== "pointer") strays.push({ why: "pointer cursor on something that is not a control", tag: el.tagName.toLowerCase(), words: words(el) });
    if (cs.textDecorationLine.includes("underline") && (el.textContent ?? "").trim()) strays.push({ why: "underline on something that is not a control", tag: el.tagName.toLowerCase(), words: words(el) });
    const key = propsKey(el);
    // A dialog's or a menu's own layers close it on a press outside: not something a person reads as a control.
    const layer = el.matches('[data-slot$="overlay"], [data-slot$="backdrop"], [data-slot$="positioner"], [data-slot$="popup"], [data-slot$="content"], [role="dialog"], [role="menu"], [role="tablist"], form');
    if (key && typeof el[key]?.onClick === "function" && !layer) strays.push({ why: "click handler on something that is not a control", tag: el.tagName.toLowerCase(), words: words(el) });
  }
  return { controls, strays };
}

/** What a hover or a focus may change, of the control and of the box that shows a field's focus. */
function look(id) {
  const el = document.querySelector(`[data-audit="${id}"]`);
  if (!el) return null;
  const of = (n) => {
    const cs = getComputedStyle(n);
    return [cs.backgroundColor, cs.color, cs.borderTopColor, cs.textDecorationColor, cs.textDecorationLine, cs.boxShadow, cs.outlineStyle, cs.outlineColor, cs.outlineWidth].join("|");
  };
  const box = el.closest("[data-composer-box]");
  // A separator shows its line (a child), a row its chevron and words: one level down counts too.
  return [of(el), ...[...el.children].slice(0, 4).map(of), box ? of(box) : ""].join(" || ");
}

// ---- The run ----

const STILL = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}";
const loading = () => [...document.querySelectorAll('[role="status"]')].some((el) => /^Loading/.test(el.getAttribute("aria-label") ?? ""));

/** Loaded and still: nothing says "Loading", no request for half a second (the live stream aside), fonts in. */
async function quiet(page) {
  let last = Date.now();
  const bump = (req) => {
    if (req.resourceType() !== "eventsource") last = Date.now();
  };
  page.on("request", bump);
  page.on("requestfinished", bump);
  const deadline = Date.now() + 20000;
  await page.waitForFunction(`!(${loading})()`, null, { timeout: 20000 });
  while (Date.now() - last < 500 && Date.now() < deadline) await page.waitForTimeout(100);
  page.off("request", bump);
  page.off("requestfinished", bump);
  await page.waitForFunction(`!(${loading})()`, null, { timeout: 20000 });
  await page.evaluate(() => document.fonts.ready.then(() => true));
}

const browser = await chromium.launch();
const report = [];
let failures = 0;
try {
  for (const state of STATES) {
    if (!state.url) {
      report.push({ state: state.name, skipped: "nothing on the board shows it" });
      console.log(`- ${state.name}: skipped (nothing on the board shows it)`);
      continue;
    }
    const context = await browser.newContext({ viewport: { width: Number(args.width), height: Number(args.height) }, locale: "en-GB", timezoneId: "Europe/Berlin", reducedMotion: "reduce", colorScheme: "light" });
    await context.addInitScript((who) => {
      try {
        localStorage.setItem("stayfix-ops-persona", who);
      } catch {}
    }, state.who);
    const blocked = [];
    await context.route("**/*", (route) => {
      const req = route.request();
      if (["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.continue();
      blocked.push(`${req.method()} ${new URL(req.url()).pathname}`);
      return route.abort("blockedbyclient");
    });
    try {
      const page = await context.newPage();
      await page.goto(`${OPS}${state.url}`, { waitUntil: "load" });
      await page.addStyleTag({ content: STILL });
      await quiet(page);
      if (state.prepare) {
        await state.prepare(page);
        await quiet(page);
      }

      if (args["self-test"]) {
        await page.evaluate(() => {
          const host = document.querySelector("#case-tabpanel") ?? document.querySelector("[data-panel=left]");
          host.insertAdjacentHTML(
            "beforeend",
            '<div style="position:absolute;top:0;left:0"><button type="button" style="all:unset">PLANTED bare action</button><span style="cursor:pointer">PLANTED pointer</span><span style="text-decoration:underline">PLANTED underline</span></div>',
          );
        });
      }
      const { controls, strays, missingScope } = await page.evaluate(inspect, state.scope ?? null);
      const problems = [];
      if (missingScope) problems.push(`"${state.scope}" is not on the page`);
      for (const c of controls) if (!c.kind) problems.push(`no shape: <${c.tag}> “${c.words}”`);
      for (const s of strays) problems.push(`${s.why}: <${s.tag}> “${s.words}”`);

      // Hover and focus, one control at a time. The keyboard first, so focus shows as it does for a person
      // who tabs. Not in a menu: Tab closes it, and its items show the keyboard's place as they show hover.
      if (!state.menu) await page.keyboard.press("Tab");
      let hovered = 0;
      let focused = 0;
      for (const c of controls) {
        if (c.disabled || !c.kind) continue;
        const el = page.locator(`[data-audit="${c.id}"]`);
        if (!(await el.count())) continue;
        await page.mouse.move(2, 2);
        // A menu closes when focus leaves it: there the items are compared as they stand.
        if (!state.menu) await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
        const rest = await page.evaluate(look, c.id);
        // The open row, the chosen tab, the checked item already show where one is: hover adds nothing.
        if (!c.current && !(state.menu && c.highlighted) && c.kind !== "field" && c.kind !== "thumbnail") {
          const ok = await el.hover({ timeout: 2000, force: true }).then(
            () => true,
            () => false,
          );
          if (ok) {
            hovered++;
            if ((await page.evaluate(look, c.id)) === rest) problems.push(`no change on hover: ${c.kind} “${c.words}”`);
          }
          await page.mouse.move(2, 2);
        }
        if (c.kind !== "menu item" && !state.menu) {
          await el.focus({ timeout: 2000 }).catch(() => {});
          const isFocused = await el.evaluate((n) => n === document.activeElement).catch(() => false);
          if (isFocused) {
            focused++;
            if ((await page.evaluate(look, c.id)) === rest) problems.push(`focus does not show: ${c.kind} “${c.words}”`);
          }
        }
      }

      const count = {};
      for (const c of controls) count[c.kind ?? "NO SHAPE"] = (count[c.kind ?? "NO SHAPE"] ?? 0) + 1;
      const summary = Object.entries(count)
        .sort()
        .map(([k, v]) => `${v} ${k}`)
        .join(", ");
      if (args["self-test"]) {
        const want = ["no shape: <button> “PLANTED bare action”", "pointer cursor on something that is not a control: <span> “PLANTED pointer”", "underline on something that is not a control: <span> “PLANTED underline”"];
        const caught = want.filter((w) => problems.includes(w));
        console.log(`self-test on “${state.name}”: the audit named ${caught.length} of ${want.length} planted faults`);
        for (const w of want) console.log(`    ${caught.includes(w) ? "caught" : "MISSED"}: ${w}`);
        process.exitCode = caught.length === want.length ? 0 : 1;
        await context.close();
        break;
      }
      // A read-only tour: opening a menu or a dialog writes nothing; anything else is a finding too.
      if (blocked.length) problems.push(`tried to write: ${[...new Set(blocked)].join(", ")}`);
      report.push({ state: state.name, url: state.url, controls: controls.length, shapes: count, hovered, focused, problems });
      failures += problems.length;
      console.log(`${problems.length ? "✗" : "✓"} ${state.name}: ${controls.length} controls (${summary}); hover checked on ${hovered}, focus on ${focused}`);
      for (const p of problems) console.log(`    ${p}`);
    } catch (e) {
      failures++;
      report.push({ state: state.name, url: state.url, error: e.message.split("\n")[0] });
      console.log(`✗ ${state.name}: ${e.message.split("\n")[0]}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}

if (args["self-test"]) {
  await browser.close().catch(() => {});
  process.exit(process.exitCode ?? 1);
}
if (args.json) writeFileSync(args.json, JSON.stringify({ api: API, ops: OPS, viewport: { width: Number(args.width), height: Number(args.height) }, report }, null, 2) + "\n");
const checked = report.filter((r) => !r.skipped && !r.error);
console.log(`\n${checked.length} screens, ${checked.reduce((n, r) => n + r.controls, 0)} controls, ${failures} problem(s)${report.some((r) => r.skipped) ? `, ${report.filter((r) => r.skipped).length} skipped` : ""}`);
process.exit(failures ? 1 : 0);
