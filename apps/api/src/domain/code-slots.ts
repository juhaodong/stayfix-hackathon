import type { EntityManager } from "@mikro-orm/postgresql";
import type { AccessSecretKind } from "@stayfix/contracts";
import { ConversationSchema, ReservationSchema } from "../entities/index.js";
import { currentSecret, guestDoorCode } from "./access-codes.js";
import { UNIT_PLACE, unitTimeZone } from "./places.js";
import { doorCodeWindowOpen, staysNow } from "./stays.js";

/**
 * A code in a chat message is stored as its slot; the guest's copy is filled from `access_code` when it
 * is read, with the stay's code while it is valid for them and `••••` after.
 */
export const CODE_SLOT: Record<AccessSecretKind, string> = { door: "[door code]", keybox: "[keybox code]", wifi: "[Wi-Fi password]" };
const HIDDEN = "••••";
const KINDS = Object.keys(CODE_SLOT) as AccessSecretKind[];

export const hasCodeSlot = (text: string): boolean => KINDS.some((k) => text.includes(CODE_SLOT[k]));

type StayCodes = Record<AccessSecretKind, string | null>;

/** The codes a stay's guest has now, by the same windows as their stay page. */
export async function stayCodesOf(em: EntityManager, conversationId: string, now = new Date()): Promise<StayCodes> {
  const none: StayCodes = { door: null, keybox: null, wifi: null };
  const conv = await em.findOne(ConversationSchema, conversationId, { fields: ["reservation"] });
  if (!conv?.reservation) return none;
  const r = await em.findOne(ReservationSchema, conv.reservation.id, { populate: UNIT_PLACE });
  if (!r) return none;
  const doorOpen = doorCodeWindowOpen(r, now, unitTimeZone(r.unit));
  const codesAt = now.getTime() < r.checkInAt.getTime() ? r.checkInAt : now;
  return {
    door: doorOpen ? await guestDoorCode(em, { id: r.id, unitId: r.unit.id }, codesAt) : null,
    keybox: doorOpen ? await currentSecret(em, r.unit.id, "keybox", codesAt) : null,
    wifi: staysNow(r, now) ? await currentSecret(em, r.unit.id, "wifi", now) : null,
  };
}

export function fillCodeSlots(text: string, codes: StayCodes): string {
  return KINDS.reduce((t, k) => t.replaceAll(CODE_SLOT[k], codes[k] ?? HIDDEN), text);
}
