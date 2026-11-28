import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
export const WORK = path.join(ROOT, ".work");

const port = (name, fallback) => Number(process.env[name] || fallback);
export const URLS = {
  api: `http://localhost:${port("VIDEO_API_PORT", 3500)}`,
  guest: `http://localhost:${port("VIDEO_GUEST_PORT", 5573)}`,
  ops: `http://localhost:${port("VIDEO_OPS_PORT", 5574)}`,
  owner: `http://localhost:${port("VIDEO_OWNER_PORT", 5575)}`,
  field: `http://localhost:${port("VIDEO_FIELD_PORT", 5576)}`,
};

export const CAST = {
  anna: { reservationId: "rsv-3eeb36b503f1" },
  lena: { id: "80204b2637f39f058f9823c3", name: "Lena Hartmann" },
  sophie: { id: "ee1603d1d91df0af67ac0065", name: "Sophie Wendt" },
  kowalczyk: { id: "b70fe5232d0d2703da973a5d", name: "Haustechnik Kowalczyk" },
};

export const DESKTOP = { width: 1920, height: 1080 };
export const PHONE = { width: 430, height: 932 };

/** A path under `base` built from names that are plain identifiers; anything else (a slash, "..") is refused. */
export function within(base, ...names) {
  for (const n of names) if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(n) || n.includes("..")) throw new Error(`not a plain name: ${JSON.stringify(n)}`);
  const full = path.resolve(base, ...names);
  if (!full.startsWith(path.resolve(base) + path.sep)) throw new Error(`outside ${base}: ${full}`);
  return full;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Headless Chromium has no pointer: draw one (an arrow on desktop, a touch dot on a phone) and a ripple on press. */
const cursorScript = (kind) => `
(() => {
  const install = () => {
    if (document.getElementById('__v_cursor')) return;
    const c = document.createElement('div');
    c.id = '__v_cursor';
    c.innerHTML = ${JSON.stringify(
      kind === "touch"
        ? '<div style="width:34px;height:34px;border-radius:50%;background:rgba(20,20,20,.28);border:2px solid rgba(255,255,255,.9);box-shadow:0 1px 6px rgba(0,0,0,.25)"></div>'
        : '<svg width="30" height="30" viewBox="0 0 28 28"><path d="M4 2 L4 22 L9.5 17 L13 25 L16.5 23.5 L13 15.8 L20.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    )};
    Object.assign(c.style, { position: 'fixed', left: '-100px', top: '-100px', zIndex: 2147483647, pointerEvents: 'none', transform: ${JSON.stringify(kind === "touch" ? "translate(-17px,-17px)" : "translate(-4px,-2px)")}, transition: 'opacity 200ms' });
    document.documentElement.appendChild(c);
    const at = (x, y) => { c.style.left = x + 'px'; c.style.top = y + 'px'; };
    const saved = sessionStorage.getItem('__v_cursor_at');
    if (saved) { const [x, y] = JSON.parse(saved); at(x, y); }
    document.addEventListener('mousemove', (e) => { at(e.clientX, e.clientY); sessionStorage.setItem('__v_cursor_at', JSON.stringify([e.clientX, e.clientY])); }, true);
    document.addEventListener('mousedown', (e) => {
      const r = document.createElement('div');
      Object.assign(r.style, { position: 'fixed', left: e.clientX - 20 + 'px', top: e.clientY - 20 + 'px', width: '40px', height: '40px', borderRadius: '50%', background: 'rgba(37,99,235,0.35)', zIndex: 2147483646, pointerEvents: 'none', transition: 'transform 450ms ease-out, opacity 450ms ease-out', transform: 'scale(0.3)', opacity: '1' });
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = 'scale(1.5)'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 600);
    }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();`;

/**
 * One take: a browser, any number of recorded screens ("guest", "ops", "field"), and marks in each
 * screen's own video time.
 */
/**
 * Records what a page plays through Web Audio, together with the microphone it opens, so a call's audio can be
 * heard in the video. Recording only; the page behaves as before.
 */
const CALL_AUDIO = `(() => {
  const connect = AudioNode.prototype.connect;
  const taps = new WeakMap();
  const tapOf = (ctx) => {
    let tap = taps.get(ctx);
    if (tap) return tap;
    tap = ctx.createMediaStreamDestination();
    taps.set(ctx, tap);
    const recorder = new MediaRecorder(tap.stream, { mimeType: "audio/webm" });
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.start(250);
    window.__callAudio = { recorder, chunks, started: Date.now() };
    return tap;
  };
  AudioNode.prototype.connect = function (dest, ...rest) {
    const out = connect.call(this, dest, ...rest);
    try { if (dest instanceof AudioDestinationNode) connect.call(this, tapOf(this.context)); } catch {}
    return out;
  };
  const fromStream = AudioContext.prototype.createMediaStreamSource;
  AudioContext.prototype.createMediaStreamSource = function (stream) {
    const node = fromStream.call(this, stream);
    try { connect.call(node, tapOf(this)); } catch {}
    return node;
  };
})();`;

export async function startTake(name, { headless = true, micFile } = {}) {
  const dir = within(path.join(WORK, "takes"), name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "shots"), { recursive: true });
  const browser = await chromium.launch({
    headless,
    args: micFile ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${micFile}`, "--autoplay-policy=no-user-gesture-required"] : [],
  });
  const screens = new Map();
  let t0 = Date.now();
  const marks = [];
  let finished = false;
  const log = (s) => fs.appendFileSync(path.join(dir, "events.log"), `[${((Date.now() - t0) / 1000).toFixed(2)}] ${s}\n`);
  const saveMarks = () => fs.writeFileSync(path.join(dir, "marks.json"), JSON.stringify(marks, null, 1));

  async function screen(id, { url, viewport = DESKTOP, touch = false, storage, geolocation, css, scale = 1, screencast = false } = {}) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: scale,
      permissions: [...(micFile ? ["microphone"] : []), ...(geolocation ? ["geolocation"] : [])],
      ...(screencast ? {} : { recordVideo: { dir: path.join(dir, "raw"), size: viewport } }),
      ...(geolocation ? { geolocation } : {}),
    });
    await context.addInitScript(cursorScript(touch ? "touch" : "arrow"));
    if (micFile && touch) await context.addInitScript(CALL_AUDIO);
    if (css) await context.addInitScript((rules) => {
      const add = () => { const st = document.createElement("style"); st.textContent = rules; document.head.appendChild(st); };
      if (document.head) add(); else document.addEventListener("DOMContentLoaded", add);
    }, css);
    if (storage) await context.addInitScript((entries) => { for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v); }, storage);
    const page = await context.newPage();
    let started = Date.now();
    page.on("pageerror", (e) => log(`${id} pageerror: ${String(e).slice(0, 300)}`));
    page.on("console", (m) => { if (m.type() === "error") log(`${id} console.error: ${m.text().slice(0, 300)}`); });
    const s = {
      id, page, context, viewport, mouse: { x: viewport.width / 2, y: viewport.height * 0.6 },
      t: () => +((Date.now() - started) / 1000).toFixed(2),
      restart: () => { started = Date.now(); },
      frames: null,
    };
    if (screencast) {
      // Device-pixel frames as fast as the page paints them (recordVideo and CDP screencasts only give CSS
      // pixels), each stamped with this machine's clock so screens recorded together share one timeline.
      const framesDir = within(path.join(dir, "frames"), id);
      fs.mkdirSync(framesDir, { recursive: true });
      s.frames = [];
      s.cdp = await context.newCDPSession(page);
      const clip = { x: 0, y: 0, width: viewport.width, height: viewport.height, scale };
      s.capturing = (async () => {
        while (!finished && !s.stop) {
          const at = Date.now();
          const shot = await s.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 90, optimizeForSpeed: true, clip }).catch(() => null);
          if (!shot) { await sleep(50); continue; }
          const file = within(framesDir, `${String(s.frames.length).padStart(6, "0")}.jpg`);
          fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
          s.frames.push({ file, at });
          const wait = 33 - (Date.now() - at);
          if (wait > 0) await sleep(wait);
        }
      })();
    }
    screens.set(id, s);
    mark(s, "video starts");
    if (url) await page.goto(url);
    return s;
  }

  function mark(s, label, extra = {}) {
    const m = { screen: s.id, t: s.t(), wall: +((Date.now() - t0) / 1000).toFixed(2), label, ...extra };
    marks.push(m);
    saveMarks();
    log(`${s.id} @${m.t} ${label}`);
    return m.t;
  }

  async function moveTo(s, x, y, ms = 600) {
    const steps = Math.max(8, Math.round(ms / 16));
    const from = { ...s.mouse };
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      await s.page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
      await sleep(ms / steps);
    }
    s.mouse = { x, y };
  }

  async function box(s, locator, label) {
    const b = await locator.boundingBox();
    if (b) mark(s, `[box] ${label}`, { box: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } });
    return b;
  }

  async function click(s, locator, label = "click", { timeout = 30_000 } = {}) {
    await locator.waitFor({ state: "visible", timeout });
    await locator.scrollIntoViewIfNeeded();
    const b = await locator.boundingBox();
    if (!b) throw new Error(`no box for ${label}`);
    await moveTo(s, b.x + b.width / 2, b.y + b.height / 2);
    await sleep(220);
    mark(s, `[click] ${label}`, { box: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } });
    await s.page.mouse.down();
    await sleep(90);
    await s.page.mouse.up();
    await sleep(150);
  }

  async function type(s, locator, text, { delay = 32, label = "type" } = {}) {
    await click(s, locator, `focus ${label}`);
    await sleep(250);
    mark(s, `[type start] ${label}`);
    await locator.pressSequentially(text, { delay });
    mark(s, `[type end] ${label}`);
  }

  async function shot(s, label) {
    const f = `${s.id}-${String(marks.length).padStart(3, "0")}-${label}.png`;
    await s.page.screenshot({ path: path.join(dir, "shots", f) });
    mark(s, `[shot] ${f}`);
    return f;
  }

  /** Runs a take's steps; on failure keeps a screenshot of every screen and the videos so far. */
  async function run(steps) {
    try {
      await steps();
    } catch (e) {
      for (const s of screens.values()) await shot(s, "failed").catch(() => {});
      log(`FAILED: ${String(e?.stack ?? e).slice(0, 800)}`);
      throw e;
    } finally {
      await finish();
    }
  }

  async function finish() {
    if (finished) return;
    finished = true;
    const out = path.join(dir, "video");
    fs.mkdirSync(out, { recursive: true });
    const end = Date.now();
    for (const s of screens.values()) {
      s.stop = true;
      await s.capturing;
      const v = s.page.video();
      await s.context.close();
      if (v) fs.renameSync(await v.path(), path.join(out, `${s.id}.webm`));
      if (s.frames?.length) encodeFrames(s.frames, t0, end, path.join(out, `${s.id}.mp4`));
      if (s.frames) fs.rmSync(within(path.join(dir, "frames"), s.id), { recursive: true, force: true });
    }
    await browser.close();
    fs.rmSync(path.join(dir, "raw"), { recursive: true, force: true });
    saveMarks();
  }

  /** Seconds from the clips' start to a wall-clock time (ms since the epoch). */
  const elapsed = (epochMs) => +((epochMs - t0) / 1000).toFixed(3);

  /** Starts the clips here: what came before (getting the screens in place) is cut. */
  function begin() {
    t0 = Date.now();
    for (const s of screens.values()) { s.restart(); mark(s, "#start"); }
  }

  return { dir, browser, screen, begin, elapsed, mark, moveTo, box, click, type, shot, finish, run, log, screens };
}

/**
 * Screencast frames → a constant 30 fps MP4 on the take's clock (from the take's start to its end), so
 * screens recorded together stay in sync frame for frame. Before a screen's first frame it is white.
 */
function encodeFrames(all, start, end, out) {
  const before = all.filter((f) => f.at <= start);
  const frames = [...(before.length ? [{ ...before.at(-1), at: start }] : []), ...all.filter((f) => f.at > start)];
  const list = [];
  const first = frames[0];
  const lead = Math.max(0, (first.at - start) / 1000);
  if (lead > 0.01) {
    const blank = path.join(path.dirname(first.file), "blank.jpg");
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", first.file, "-vf", "drawbox=c=white:t=fill", "-frames:v", "1", blank]);
    list.push(`file '${blank}'`, `duration ${lead.toFixed(3)}`);
  }
  frames.forEach((f, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].at : end;
    list.push(`file '${f.file}'`, `duration ${Math.max(0.001, (next - f.at) / 1000).toFixed(3)}`);
  });
  list.push(`file '${frames.at(-1).file}'`);
  const listFile = `${out}.txt`;
  fs.writeFileSync(listFile, list.join("\n") + "\n");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listFile, "-vf", "fps=30,pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-movflags", "+faststart", out]);
  fs.rmSync(listFile);
}

export async function api(pathname, { method = "GET", staff, body, headers = {} } = {}) {
  const res = await fetch(`${URLS.api}${pathname}`, {
    method,
    headers: { "content-type": "application/json", ...(staff ? { "x-staff-id": staff.id, "x-staff-name": staff.name } : {}), ...(method !== "GET" ? { "idempotency-key": crypto.randomUUID() } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${pathname} → ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

export const storyReset = () => api("/demo/reset", { method: "POST", headers: { "x-demo-reset": "1" }, body: { scene: "story" } });

/** Waits until `fn` returns something truthy (polling the app's own state, never a fixed sleep). */
export async function until(fn, { timeout = 120_000, every = 500, what = "condition" } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(every);
  }
}
