import { execFileSync } from "node:child_process";
import type { Page } from "playwright";

export type Rect = { left: number; top: number; width: number; height: number };

const MENU_BAR = 25;

/** The main display's usable size on macOS; a common laptop size elsewhere. */
export function screenSize(): { width: number; height: number } {
  try {
    const out = execFileSync("osascript", ["-e", 'tell application "Finder" to get bounds of window of desktop'], { encoding: "utf8" });
    const [, , w, h] = out.split(",").map((n) => Number(n.trim()));
    if (w && h) return { width: w, height: h - MENU_BAR };
  } catch {
    // not macOS or no Finder: fall back
  }
  return { width: 1920, height: 1080 };
}

/** n windows in a grid as close to square cells as the screen allows. */
export function tile(n: number, screen: { width: number; height: number }): Rect[] {
  let best = { cols: n, rows: 1, score: -1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const w = screen.width / cols;
    const h = screen.height / rows;
    const score = Math.min(w / 420, h / 700);
    if (score > best.score) best = { cols, rows, score };
  }
  const width = Math.floor(screen.width / best.cols);
  const height = Math.floor(screen.height / best.rows);
  return Array.from({ length: n }, (_, i) => ({
    left: (i % best.cols) * width,
    top: MENU_BAR + Math.floor(i / best.cols) * height,
    width,
    height,
  }));
}

export async function placeWindow(page: Page, rect: Rect): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const { windowId } = (await cdp.send("Browser.getWindowForTarget")) as { windowId: number };
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: rect });
  await cdp.detach();
}

/** A strip over the top of the page naming the situation and what the run is doing. */
export const BANNER_SCRIPT = `
window.__simBanner = (title, line, tone) => {
  let el = document.getElementById("__sim_banner");
  if (!el) {
    el = document.createElement("div");
    el.id = "__sim_banner";
    el.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:2147483647;padding:6px 10px;font:600 12px/1.35 ui-sans-serif,system-ui,sans-serif;color:#fff;pointer-events:none;box-shadow:0 1px 4px rgba(0,0,0,.25)";
    (document.body || document.documentElement).appendChild(el);
  }
  const bg = { run: "#1f2937", event: "#7c3aed", pass: "#15803d", partial: "#b45309", fail: "#b91c1c" }[tone] || "#1f2937";
  el.style.background = bg;
  el.innerHTML = "";
  const t = document.createElement("div"); t.textContent = title;
  const l = document.createElement("div"); l.textContent = line; l.style.fontWeight = "400"; l.style.opacity = ".9";
  el.append(t, l);
};
`;

export async function banner(page: Page, title: string, line: string, tone: "run" | "event" | "pass" | "partial" | "fail" = "run"): Promise<void> {
  await page
    .evaluate(([t, l, k]) => (globalThis as unknown as { __simBanner?: (a: string, b: string, c: string) => void }).__simBanner?.(t!, l!, k!), [title, line, tone])
    .catch(() => undefined);
}
