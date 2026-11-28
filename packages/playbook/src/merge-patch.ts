/**
 * A JSON merge patch (RFC 7396) on a playbook: objects merge, `null` removes a key, anything
 * else (an array too) replaces. The api applies it to a draft; the console applies the same patch to
 * what it shows while the api checks it. A key that would reach an object's prototype is dropped.
 */
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const out: Record<string, unknown> = target && typeof target === "object" && !Array.isArray(target) ? { ...(target as Record<string, unknown>) } : {};
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    // A key that would reach the object's prototype is not the playbook's: dropped.
    if (UNSAFE_KEYS.has(k)) continue;
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}
