import type * as C from "@stayfix/contracts";
import { z } from "zod";

/** Anna's apartment door at Lindenhof Loft 31 as its vendor names it, and the id of her stay's code on it (`smart_locks.json`). */
export const ANNA_DOOR = { provider: "vendor_b", deviceId: "vb-LIN-HH-31", accessCodeId: "slc-498e65ce5c6f" } as const;

export const LockScene = z.enum(["anna_opens_door", "wrong_code_x3", "battery_low", "lock_offline", "lock_online"]);
export type LockScene = z.infer<typeof LockScene>;

/** The vendor events a demo scene sends for Anna's door, each with its own vendor event id. */
export function lockSceneEvents(scene: LockScene, stamp = Date.now()): C.LockVendorEvent[] {
  const at = { provider: ANNA_DOOR.provider, deviceId: ANNA_DOOR.deviceId, method: "code" as const };
  const id = (n = 0) => `demo-${scene}-${stamp}-${n}`;
  switch (scene) {
    case "anna_opens_door":
      return [{ ...at, id: id(), type: "lock.unlocked", accessCodeId: ANNA_DOOR.accessCodeId }];
    case "wrong_code_x3":
      return [0, 1, 2].map((n) => ({ ...at, id: id(n), type: "lock.code_failed" as const }));
    case "battery_low":
      return [{ ...at, id: id(), type: "lock.battery_low", batteryLevel: 12 }];
    case "lock_offline":
      return [{ ...at, id: id(), type: "lock.offline" }];
    case "lock_online":
      return [{ ...at, id: id(), type: "lock.online" }];
  }
}
