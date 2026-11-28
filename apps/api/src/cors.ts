import type { CorsOptions } from "@nestjs/common/interfaces/external/cors-options.interface.js";

/** Any port on localhost: the dev servers (5173–5176) and previews. */
const LOCALHOST = /^http:\/\/localhost:\d+$/;

/**
 * `CORS_ORIGINS`: comma-separated exact origins (`https://stayfix-ops.vercel.app,…`). Scheme and
 * host are case-insensitive, so they are lower-cased; a trailing slash is dropped. Anything with a
 * path, a query, a fragment, credentials or a wildcard is refused at start-up, so a typo can't
 * silently let every page through.
 */
export function parseCorsOrigins(raw: string | undefined): string[] {
  const origins: string[] = [];
  for (const part of (raw ?? "").split(",")) {
    const value = part.trim().replace(/\/$/, "");
    if (!value) continue;
    let url: URL | null = null;
    try {
      url = new URL(value);
    } catch {
      url = null;
    }
    const isOrigin =
      !!url && (url.protocol === "https:" || url.protocol === "http:") && url.pathname === "/" && !/[?#*@]/.test(value);
    if (!url || !isOrigin) {
      throw new Error(`CORS_ORIGINS: "${part.trim()}" is not an origin (scheme://host[:port], no path)`);
    }
    if (!origins.includes(url.origin)) origins.push(url.origin);
  }
  return origins;
}

/** Whether a page at `origin` may use the api: localhost or one of the configured origins. */
export function originAllowed(origin: string, origins: readonly string[]): boolean {
  return LOCALHOST.test(origin) || origins.includes(origin);
}

/**
 * One CORS setting for every route, the streams (`/stream/*`, the chat stream) and attachments
 * included: localhost plus the configured origins. Preflights pass any request header the page
 * asks for (`x-staff-id`, `x-owner-id`, `x-demo-reset`, …), but only for an allowed origin. The
 * answer's `Date` header is exposed.
 */
export function corsOptions(origins: readonly string[]): CorsOptions {
  // `Date` is readable by the pages: a read-back compares what was stored with the server's own clock.
  return { origin: [LOCALHOST, ...origins], exposedHeaders: ["Date"] };
}
