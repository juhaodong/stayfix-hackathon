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

/** n windows in a grid with the largest cells of the given aspect. */
export function tile(n: number, screen: { width: number; height: number }, aspect: number): Rect[] {
  let best = { cols: n, rows: 1, size: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const size = Math.min(screen.width / cols, (screen.height / rows) * aspect);
    if (size > best.size) best = { cols, rows, size };
  }
  const width = Math.floor(screen.width / best.cols);
  const height = Math.floor(screen.height / best.rows);
  return Array.from({ length: n }, (_, i) => ({ left: (i % best.cols) * width, top: MENU_BAR + Math.floor(i / best.cols) * height, width, height }));
}

export async function placeWindow(page: Page, rect: Rect): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const { windowId } = (await cdp.send("Browser.getWindowForTarget")) as { windowId: number };
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: rect });
  await cdp.detach();
}
