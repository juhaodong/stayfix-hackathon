import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env.js";

/**
 * Two kinds of guest-session token, both for one conversation: `session`, sent in the
 * `x-guest-token` header, and `url`, short-lived, for what cannot send a header (an EventSource, an
 * `<img>`, a WebSocket) and so ends up in a URL. One is never accepted in the other's place.
 */
export type GuestTokenUse = "session" | "url";

export const GUEST_TOKEN_TTL_MS: Record<GuestTokenUse, number> = { session: 2 * 60 * 60_000, url: 2 * 60_000 };

export type GuestTokenClaims = { conversationId: string; reservationId: string; expiresAt: number; use: GuestTokenUse };

function key(): Buffer {
  const hex = env.secretKey;
  if (!hex) throw new Error("STAYFIX_SECRET_KEY is not set: run `pnpm secret:key` once (it writes a key into .env).");
  // Its own key, derived: a token never shares a key with the sealed door codes.
  return createHmac("sha256", Buffer.from(hex, "hex")).update("stayfix guest session").digest();
}

const mac = (body: string) => createHmac("sha256", key()).update(body).digest("base64url");

/** "<conversationId>.<reservationId>.<expiry ms>.<use>.<HMAC>". */
export function signGuestToken(claims: { conversationId: string; reservationId: string }, use: GuestTokenUse, now = new Date()): { token: string; expiresAt: string } {
  const expiresAt = now.getTime() + GUEST_TOKEN_TTL_MS[use];
  const body = `${claims.conversationId}.${claims.reservationId}.${expiresAt}.${use}`;
  return { token: `${body}.${mac(body)}`, expiresAt: new Date(expiresAt).toISOString() };
}

/** The token's claims when its HMAC holds, it is of this use and it has not expired, else null. */
export function verifyGuestToken(token: string | undefined | null, use: GuestTokenUse, now = new Date()): GuestTokenClaims | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 5) return null;
  const [conversationId, reservationId, expiry, givenUse, given] = parts as [string, string, string, string, string];
  const want = Buffer.from(mac(`${conversationId}.${reservationId}.${expiry}.${givenUse}`));
  const got = Buffer.from(given);
  if (want.length !== got.length || !timingSafeEqual(want, got) || givenUse !== use) return null;
  const expiresAt = Number(expiry);
  if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return null;
  return { conversationId, reservationId, expiresAt, use };
}
