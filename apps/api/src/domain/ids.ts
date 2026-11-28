import { randomBytes } from "node:crypto";

/** A new id in the pack's resource id format: a three-letter prefix and 12 hex characters (`job-a80ad179fd0b`). */
export const newId = (prefix: string) => `${prefix}-${randomBytes(6).toString("hex")}`;
