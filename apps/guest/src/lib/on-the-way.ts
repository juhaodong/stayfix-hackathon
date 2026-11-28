import { ON_THE_WAY_FRESH_MS, type GuestOnTheWay } from "@stayfix/contracts";

/** Shown while the position is recent and before its end; the api says when it ends. */
export const shownAt = (way: Pick<GuestOnTheWay, "at" | "until">, now: number) => now - Date.parse(way.at) <= ON_THE_WAY_FRESH_MS && now <= Date.parse(way.until);
