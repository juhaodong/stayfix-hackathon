import type { EntityManager } from "@mikro-orm/postgresql";
import type { AccessLogKind, AccessSecretKind } from "@stayfix/contracts";
import { AccessCodeSchema, AccessLogSchema } from "../entities/index.js";
import { newId } from "./ids.js";
import { open, seal } from "./secret-box.js";

/**
 * An apartment's secrets: door and keybox codes and the Wi-Fi password, encrypted in
 * `access_code`, and the log of who was given, changed or shown one (`access_log`). The only place that
 * writes either table and the only reader of the plaintext. Nothing here puts a code in a domain event,
 * a log row's `detail` or a console line.
 */

const bound = (unitId: string, which: AccessSecretKind) => `${unitId}:${which}`;

/** The secret valid at `now`, or null (none set, or it does not open with this key). */
export async function currentSecret(em: EntityManager, unitId: string, which: AccessSecretKind, now = new Date()): Promise<string | null> {
  const [row] = await em.find(
    AccessCodeSchema,
    { unit: unitId, which, validFrom: { $lte: now }, $or: [{ replacedAt: null }, { replacedAt: { $gt: now } }] },
    { orderBy: { validFrom: "desc" }, limit: 1 },
  );
  return row ? open(row.cipher, bound(unitId, which)) : null;
}

/** The current secrets of several apartments at once: unit id → which → plaintext. */
export async function currentSecrets(em: EntityManager, unitIds: string[], now = new Date()): Promise<Map<string, Partial<Record<AccessSecretKind, string>>>> {
  const out = new Map<string, Partial<Record<AccessSecretKind, string>>>();
  if (!unitIds.length) return out;
  const rows = await em.find(
    AccessCodeSchema,
    { unit: { $in: unitIds }, validFrom: { $lte: now }, $or: [{ replacedAt: null }, { replacedAt: { $gt: now } }] },
    { orderBy: { validFrom: "asc" } },
  );
  for (const r of rows) {
    const plain = open(r.cipher, bound(r.unit.id, r.which));
    if (plain === null) continue;
    out.set(r.unit.id, { ...out.get(r.unit.id), [r.which]: plain });
  }
  return out;
}

/**
 * Every secret on file, current and past (a message may repeat an old code): what Fixie's facts hide
 * wherever a message repeats one (`assistant-facts.service.ts`).
 */
/** Every secret these apartments have had, the current and the replaced ones (none may be written on a plan). */
export async function everySecretOf(em: EntityManager, unitIds: string[]): Promise<string[]> {
  if (!unitIds.length) return [];
  const rows = await em.find(AccessCodeSchema, { unit: { $in: unitIds } }, { fields: ["cipher", "which", "unit"] });
  return rows.map((r) => open(r.cipher, bound(r.unit.id, r.which))).filter((s): s is string => !!s);
}

export async function allSecrets(em: EntityManager): Promise<string[]> {
  const rows = await em.find(AccessCodeSchema, {}, { fields: ["cipher", "which", "unit"] });
  return rows.map((r) => open(r.cipher, bound(r.unit.id, r.which))).filter((s): s is string => !!s);
}

/**
 * Sets a secret from `from` (default now): ends the one valid then at that moment, and drops any set for
 * later. Persists without flushing; the caller flushes (and logs the change, `logAccess`).
 */
export async function setSecret(
  em: EntityManager,
  input: { unitId: string; which: AccessSecretKind; secret: string; by: string; from?: Date },
): Promise<void> {
  const from = input.from ?? new Date();
  const live = await em.find(AccessCodeSchema, { unit: input.unitId, which: input.which, $or: [{ replacedAt: null }, { replacedAt: { $gt: from } }] });
  // One that starts later than this one never starts: it ends where it would have begun.
  for (const r of live) r.replacedAt = r.validFrom.getTime() >= from.getTime() ? r.validFrom : from;
  em.create(AccessCodeSchema, {
    id: newId("acc"),
    unit: input.unitId,
    which: input.which,
    cipher: seal(input.secret, bound(input.unitId, input.which)),
    validFrom: from,
    replacedAt: null,
    by: input.by,
  });
}

/** One row of the access log. `detail` is a sentence about what happened; never pass it a code. */
export function logAccess(
  em: EntityManager,
  row: { unitId: string; which: AccessSecretKind | "steps"; kind: AccessLogKind; staffId?: string | null; detail?: string | null; reservationId?: string | null; at?: Date },
): void {
  em.create(AccessLogSchema, {
    id: newId("alog"),
    unit: row.unitId,
    staff: row.staffId ?? null,
    which: row.which,
    kind: row.kind,
    detail: row.detail ?? null,
    reservationId: row.reservationId ?? null,
    at: row.at ?? new Date(),
  });
}

const SECRET_WORD: Record<AccessSecretKind, string> = { door: "door code", keybox: "keybox code", wifi: "Wi-Fi password" };

/**
 * A secret given to a stay (the concierge's context, the guest's stay page, the move's message): one
 * "sent" row per stay and secret, the first time. Persists without flushing.
 */
export async function noteGivenToStay(
  em: EntityManager,
  input: { unitId: string; which: AccessSecretKind; reservationId: string; reservationCode: string; how: "stay" | "move"; at?: Date },
): Promise<void> {
  const seen = await em.count(AccessLogSchema, { unit: input.unitId, which: input.which, kind: "sent", reservationId: input.reservationId });
  if (seen) return;
  const how = input.how === "move" ? "posted in the guest's chat after the move" : "given to the guest's stay page and Fixie";
  logAccess(em, {
    unitId: input.unitId,
    which: input.which,
    kind: "sent",
    reservationId: input.reservationId,
    detail: `The ${SECRET_WORD[input.which]} was ${how} (${input.reservationCode}).`,
    at: input.at,
  });
}
