import { execFileSync } from "node:child_process";
import type { Browser } from "playwright";

export type Tile = { video: string; label: string; verdict: { text: string; color: string } | null };

const OUT_WIDTH = 3840;
const OUT_HEIGHT = 2160;
const HOLD_SECONDS = 4;
const FPS = 25;

const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

function duration(file: string): number {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  const d = Number(out.trim());
  return Number.isFinite(d) ? d : 0;
}

/** Columns and rows that give the largest tiles of this aspect inside the output frame. */
function layout(n: number, aspect: number): { cols: number; rows: number; w: number; h: number } {
  let best = { cols: n, rows: 1, w: 0, h: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const w = Math.min(OUT_WIDTH / cols, (OUT_HEIGHT / rows) * aspect);
    if (w > best.w) best = { cols, rows, w, h: w / aspect };
  }
  return { ...best, w: even(best.w), h: even(best.h) };
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

async function strip(browser: Browser, file: string, width: number, height: number, text: string, background: string): Promise<void> {
  const page = await browser.newPage({ viewport: { width, height } });
  const size = Math.round(height * 0.45);
  await page.setContent(
    `<body style="margin:0"><div style="box-sizing:border-box;width:${width}px;height:${height}px;padding:0 ${Math.round(size * 0.7)}px;display:flex;align-items:center;background:${background};color:#fff;font:600 ${size}px/1.2 ui-sans-serif,system-ui,-apple-system,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(text)}</div></body>`,
  );
  await page.screenshot({ path: file, omitBackground: true });
  await page.close();
}

/**
 * One MP4 with every run side by side: each tile names its situation, and its verdict appears
 * when that run ends. Shorter runs hold their last frame until the longest is done.
 */
export async function composeGrid(browser: Browser, tiles: Tile[], aspect: number, workDir: string, out: string): Promise<void> {
  if (!tiles.length) return;
  const { cols, rows, w, h } = layout(tiles.length, aspect);
  const labelH = even(h * 0.09);
  const verdictH = even(h * 0.14);
  const lengths = tiles.map((t) => duration(t.video));
  const total = Math.max(...lengths) + HOLD_SECONDS;

  const inputs: string[] = [];
  const filters: string[] = [];
  let n = 0;
  for (const [i, t] of tiles.entries()) {
    const label = `${workDir}/label-${i}.png`;
    await strip(browser, label, w, labelH, t.label, "rgba(17,24,39,.82)");
    inputs.push("-i", t.video, "-loop", "1", "-i", label);
    const video = n++;
    const lab = n++;
    filters.push(`[${video}:v]setpts=PTS-STARTPTS,fps=${FPS},scale=${w}:${h},tpad=stop_mode=clone:stop_duration=${(total - lengths[i]!).toFixed(2)},trim=duration=${total.toFixed(2)}[v${i}]`);
    filters.push(`[v${i}][${lab}:v]overlay=0:0:shortest=1[l${i}]`);
    if (t.verdict) {
      const verdict = `${workDir}/verdict-${i}.png`;
      await strip(browser, verdict, w, verdictH, t.verdict.text, t.verdict.color);
      inputs.push("-loop", "1", "-i", verdict);
      const ver = n++;
      filters.push(`[l${i}][${ver}:v]overlay=0:${h - verdictH}:shortest=1:enable='gte(t,${lengths[i]!.toFixed(2)})'[t${i}]`);
    } else filters.push(`[l${i}]null[t${i}]`);
  }
  const cells = cols * rows;
  for (let i = tiles.length; i < cells; i++) filters.push(`color=c=black:s=${w}x${h}:r=${FPS}:d=${total.toFixed(2)}[t${i}]`);
  const positions = Array.from({ length: cells }, (_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join("|");
  const all = Array.from({ length: cells }, (_, i) => `[t${i}]`).join("");
  filters.push(cells === 1 ? `${all}null[out]` : `${all}xstack=inputs=${cells}:layout=${positions}[out]`);

  execFileSync(
    "ffmpeg",
    ["-y", "-loglevel", "error", ...inputs, "-filter_complex", filters.join(";"), "-map", "[out]", "-t", total.toFixed(2), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out],
    { stdio: "inherit" },
  );
}
