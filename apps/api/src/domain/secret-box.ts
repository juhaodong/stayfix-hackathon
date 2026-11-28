import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "../env.js";

/**
 * Seals an apartment's secret (a door code, a Wi-Fi password) with AES-256-GCM. The sealed text
 * is "v1.<iv>.<tag>.<ciphertext>" in base64url; `bound` (the apartment and which secret) is the
 * additional data, so a sealed code copied onto another apartment's row does not open.
 */
const VERSION = "v1";

function key(): Buffer {
  const hex = env.secretKey;
  if (!hex) throw new Error("STAYFIX_SECRET_KEY is not set: run `pnpm secret:key` once (it writes a key into .env).");
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("STAYFIX_SECRET_KEY must be 64 hex characters (32 bytes).");
  return Buffer.from(hex, "hex");
}

export function seal(plain: string, bound: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(bound));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [VERSION, iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

/** The secret, or null when it does not open (another key, another apartment's row): never a guess. */
export function open(sealed: string, bound: string): string | null {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== VERSION || !iv || !tag || body === undefined) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAAD(Buffer.from(bound));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
  } catch (e) {
    // A missing or malformed key is the developer's to fix; any other failure is a row that does not open.
    if (e instanceof Error && e.message.startsWith("STAYFIX_SECRET_KEY")) throw e;
    return null;
  }
}
