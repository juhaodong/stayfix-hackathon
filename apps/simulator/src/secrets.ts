import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "./config.js";

type Step = { lock?: { defaultCode?: string | null } };
type Layer = { accessInfo?: { checkInSteps?: Step[] }; profile?: { wifiDetails?: { password?: string | null } } };

function read<T>(file: string): T | null {
  const path = join(REPO_ROOT, "data", file);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
}

/** Every code and password in the pack and our overlay: the list the seed masks imported history with. */
export function knownSecrets(): string[] {
  const locks = read<{ accessCodes?: { code?: string }[] }>("smart_locks.json");
  const layers = ["units.json", "buildings.json", "properties.json"].flatMap((f) => read<Layer[]>(f) ?? []);
  const overlay = read<{ unitCodes?: Record<string, { keybox?: string }> }>("stayfix/overlay.json");
  return [
    ...(locks?.accessCodes ?? []).map((a) => a.code ?? ""),
    ...layers.map((l) => l.profile?.wifiDetails?.password ?? ""),
    ...layers.flatMap((l) => (l.accessInfo?.checkInSteps ?? []).map((s) => s.lock?.defaultCode ?? "")),
    ...Object.values(overlay?.unitCodes ?? {}).map((c) => c.keybox ?? ""),
  ].filter((s) => s.length >= 4);
}

/** Same rules as the api's `domain/mask.ts`, so a frozen message reads like imported history. */
export function maskSecrets(text: string, known: readonly string[]): string {
  let out = text;
  for (const k of [...known].sort((a, b) => b.length - a.length)) out = out.split(k).join("••••");
  out = out.replace(/(\b(?:code|pin|password|passwort)\b[^\n\d]{0,40})(?!(?:19|20)\d{2}(?!\d))(\d{4,8})(#?)/gi, (_m, a: string) => `${a}••••`);
  out = out.replace(/(\bwi-?fi\b[^\n/]{0,40}\/\s*)(\S+)/gi, (_m, a: string) => `${a}••••`);
  return out;
}
