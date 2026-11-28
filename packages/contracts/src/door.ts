import { z } from "zod";

/** How the guest's apartment door is locked: a smart lock with a code, a key from a key box, or a key handed over. */
export const DoorKind = z.enum(["smart_lock", "key_box", "physical_key"]);
export type DoorKind = z.infer<typeof DoorKind>;
