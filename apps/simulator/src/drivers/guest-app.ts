import type { Browser, BrowserContext, Page } from "playwright";
import type { GuestDriver, OpenStay, Tone } from "./driver.js";

export type Viewport = { width: number; height: number };

export type GuestAppOptions = {
  browser: Browser;
  guestUrl: string;
  viewport: Viewport;
  scale: number;
  videoDir: string | null;
  typingDelayMs: number;
  /** Where to put the window when the browser is headed. */
  place?: (page: Page) => Promise<void>;
};

const SELECTORS = {
  ready: "form textarea",
  input: "form textarea",
  send: "form button[type=submit]",
};

const chatUrl = (base: string, reservationId: string) => `${base}/chat?r=${encodeURIComponent(reservationId)}`;

const TONES: Record<Tone, string> = { run: "#1f2937", event: "#7c3aed", pass: "#15803d", partial: "#b45309", fail: "#b91c1c", fallback: "#b91c1c" };

const BANNER_SCRIPT = `
window.__simBanner = (title, line, bg) => {
  let el = document.getElementById("__sim_banner");
  if (!el) {
    el = document.createElement("div");
    el.id = "__sim_banner";
    el.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:2147483647;padding:8px 14px;font:600 16px/1.35 ui-sans-serif,system-ui,sans-serif;color:#fff;pointer-events:none;box-shadow:0 1px 4px rgba(0,0,0,.25)";
    (document.body || document.documentElement).appendChild(el);
  }
  el.style.background = bg;
  el.replaceChildren();
  const t = document.createElement("div"); t.textContent = title;
  const l = document.createElement("div"); l.textContent = line; l.style.fontWeight = "400"; l.style.opacity = ".9";
  el.append(t, l);
};
`;

/** Today's guest app (`apps/guest`): opens the chat for a booking and types like a person. */
export class GuestAppDriver implements GuestDriver {
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private title = "";

  constructor(private readonly o: GuestAppOptions) {}

  async open(stay: OpenStay): Promise<void> {
    this.title = stay.title;
    const { viewport, scale, videoDir } = this.o;
    this.context = await this.o.browser.newContext({
      viewport,
      deviceScaleFactor: scale,
      ...(videoDir ? { recordVideo: { dir: videoDir, size: viewport } } : {}),
    });
    await this.context.addInitScript(BANNER_SCRIPT);
    this.page = await this.context.newPage();
    if (this.o.place) await this.o.place(this.page).catch(() => undefined);
    await this.page.goto(chatUrl(this.o.guestUrl, stay.reservationId));
    await this.page.locator(SELECTORS.ready).waitFor({ timeout: 30_000 });
  }

  async send(text: string): Promise<void> {
    const page = this.must();
    const box = page.locator(SELECTORS.input);
    await box.click();
    if (this.o.typingDelayMs) await box.pressSequentially(text, { delay: this.o.typingDelayMs, timeout: 60_000 + text.length * this.o.typingDelayMs * 4 });
    else await box.fill(text);
    await page.locator(SELECTORS.send).click();
  }

  async status(line: string, tone: Tone = "run"): Promise<void> {
    await this.page
      ?.evaluate(([t, l, bg]) => (globalThis as unknown as { __simBanner?: (a: string, b: string, c: string) => void }).__simBanner?.(t!, l!, bg!), [this.title, line, TONES[tone]])
      .catch(() => undefined);
  }

  async close(): Promise<string | null> {
    const video = this.page?.video() ?? null;
    await this.context?.close();
    this.context = null;
    this.page = null;
    return video ? await video.path().catch(() => null) : null;
  }

  private must(): Page {
    if (!this.page) throw new Error("the guest app is not open");
    return this.page;
  }
}
