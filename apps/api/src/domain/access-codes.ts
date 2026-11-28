import type { EntityManager } from "@mikro-orm/postgresql";
import type { AccessLogKind, AccessSecretKind } from "@stayfix/contracts";
import { AccessCodeSchema, AccessLogSchema, LockAccessCodeSchema, ReservationSchema } from "../entities/index.js";
import { randomInt } from "node:crypto";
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

/** Which secrets an apartment has on file (door, keybox, Wi-Fi), never their values. */
export async function secretKindsOf(em: EntityManager, unitId: string): Promise<Set<AccessSecretKind>> {
  const rows = await em.find(AccessCodeSchema, { unit: unitId }, { fields: ["which"] });
  return new Set(rows.map((r) => r.which));
}

/** When a colleague last set one of the apartment's secrets (the seed's first values do not count), or null. */
export async function lastSecretChangeOf(em: EntityManager, unitId: string): Promise<Date | null> {
  const [row] = await em.find(AccessCodeSchema, { unit: unitId, by: { $ne: "seed" } }, { fields: ["validFrom"], orderBy: { validFrom: "desc" }, limit: 1 });
  return row?.validFrom ?? null;
}

/** Every secret these apartments have had, the current and the replaced ones (none may be written on a plan). */
export async function everySecretOf(em: EntityManager, unitIds: string[]): Promise<string[]> {
  if (!unitIds.length) return [];
  const rows = await em.find(AccessCodeSchema, { unit: { $in: unitIds } }, { fields: ["cipher", "which", "unit"] });
  const stays = await em.find(ReservationSchema, { unit: { $in: unitIds } }, { fields: ["id"] });
  return [...rows.map((r) => open(r.cipher, bound(r.unit.id, r.which))), ...(await lockCodesOf(em, stays.map((r) => r.id)))].filter((s): s is string => !!s);
}

/** Every secret on file, current and past, of every apartment and stay. */
export async function allSecrets(em: EntityManager): Promise<string[]> {
  const rows = await em.find(AccessCodeSchema, {}, { fields: ["cipher", "which", "unit"] });
  const locks = await em.find(LockAccessCodeSchema, {}, { fields: ["cipher", "reservationId", "lock"] });
  return [...rows.map((r) => open(r.cipher, bound(r.unit.id, r.which))), ...locks.map((l) => open(l.cipher, lockBound(l.lock.id, l.reservationId)))].filter((s): s is string => !!s);
}

const lockBound = (lockId: string, reservationId: string) => `${lockId}:${reservationId}`;

async function lockCodesOf(em: EntityManager, reservationIds: string[]): Promise<(string | null)[]> {
  if (!reservationIds.length) return [];
  const rows = await em.find(LockAccessCodeSchema, { reservationId: { $in: reservationIds } }, { fields: ["cipher", "reservationId", "lock"] });
  return rows.map((l) => open(l.cipher, lockBound(l.lock.id, l.reservationId)));
}

/** A reservation's code on one lock (`smart_locks.json` accessCodes): sealed, persisted without flushing. */
export function setLockCode(
  em: EntityManager,
  input: { id: string; lockId: string; reservationId: string; code: string; validFrom: Date; validUntil: Date; status: string },
): void {
  em.create(LockAccessCodeSchema, {
    id: input.id,
    lock: input.lockId,
    reservationId: input.reservationId,
    cipher: seal(input.code, lockBound(input.lockId, input.reservationId)),
    validFrom: input.validFrom,
    validUntil: input.validUntil,
    status: input.status,
  });
}

/**
 * The code a guest types at the doors at `at`: their personal code on the apartment's locks while it is
 * valid, else the apartment's own door code (a building keypad's). Null when there is none.
 */
export async function guestDoorCode(em: EntityManager, r: { id: string; unitId: string }, at = new Date()): Promise<string | null> {
  const [lock] = await em.find(
    LockAccessCodeSchema,
    { reservationId: r.id, validFrom: { $lte: at }, validUntil: { $gt: at }, status: { $ne: "revoked" } },
    { orderBy: { validFrom: "desc" }, limit: 1 },
  );
  if (lock) return open(lock.cipher, lockBound(lock.lock.id, lock.reservationId));
  return currentSecret(em, r.unitId, "door", at);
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
    id: newId("alg"),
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

/**
 * Gives a reservation a new personal code on these locks from `from` to `until` (a guest moved into an
 * apartment with smart locks). Returns the code, or null when there are no locks. Persists without flushing.
 */
export async function issueGuestCode(em: EntityManager, input: { reservationId: string; locks: string[]; from: Date; until: Date }): Promise<string | null> {
  if (!input.locks.length) return null;
  const code = String(randomInt(100_000, 1_000_000));
  for (const lockId of input.locks) setLockCode(em, { id: newId("slc"), lockId, reservationId: input.reservationId, code, validFrom: input.from, validUntil: input.until, status: "active" });
  return code;
}

/**
 * Moves when a reservation's personal codes start or stop working (its check-in or check-out moved).
 * Only codes still in force or still to come (or that ran out at `endedAt`); persists without flushing.
 */
export async function moveGuestCodes(em: EntityManager, reservationId: string, input: { from?: Date; until?: Date; endedAt?: Date }, now = new Date()): Promise<void> {
  // `endedAt`: the booked check-out; a code that ran out then (the guest is still inside) runs on again.
  const since = input.endedAt && input.endedAt.getTime() < now.getTime() ? new Date(input.endedAt.getTime() - 60_000) : now;
  const codes = await em.find(LockAccessCodeSchema, { reservationId, validUntil: { $gt: since }, status: { $ne: "revoked" } });
  for (const c of codes) {
    if (input.until) c.validUntil = input.until;
    if (input.from && c.validFrom.getTime() > now.getTime()) c.validFrom = input.from;
  }
}
