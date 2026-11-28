import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env.js";

/** How long a guest-session token holds; the guest app renews it well before. */
export const GUEST_TOKEN_TTL_MS = 2 * 60 * 60_000;

export type GuestTokenClaims = { conversationId: string; reservationId: string; expiresAt: number };

function key(): Buffer {
  const hex = env.secretKey;
  if (!hex) throw new Error("STAYFIX_SECRET_KEY is not set: run `pnpm secret:key` once (it writes a key into .env).");
  // Its own key, derived: a token never shares a key with the sealed door codes.
  return createHmac("sha256", Buffer.from(hex, "hex")).update("stayfix guest session").digest();
}

const mac = (body: string) => createHmac("sha256", key()).update(body).digest("base64url");

/** "<conversationId>.<reservationId>.<expiry ms>.<HMAC>", for one guest's conversation. */
export function signGuestToken(claims: Omit<GuestTokenClaims, "expiresAt">, now = new Date()): { token: string; expiresAt: string } {
  const expiresAt = now.getTime() + GUEST_TOKEN_TTL_MS;
  const body = `${claims.conversationId}.${claims.reservationId}.${expiresAt}`;
  return { token: `${body}.${mac(body)}`, expiresAt: new Date(expiresAt).toISOString() };
}

/** The token's claims when its HMAC holds and it has not expired, else null. */
export function verifyGuestToken(token: string | undefined | null, now = new Date()): GuestTokenClaims | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [conversationId, reservationId, expiry, given] = parts as [string, string, string, string];
  const want = Buffer.from(mac(`${conversationId}.${reservationId}.${expiry}`));
  const got = Buffer.from(given);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const expiresAt = Number(expiry);
  if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return null;
  return { conversationId, reservationId, expiresAt };
}
