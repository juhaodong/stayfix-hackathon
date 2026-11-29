import { parseClock, startClockAt } from "./clock.js";
import { env } from "./env.js";

const PACK_ZONE = "Europe/Berlin";

if (env.clock) {
  if (env.liveService) throw new Error("STAYFIX_CLOCK is never set on the live service");
  const at = parseClock(env.clock, PACK_ZONE);
  startClockAt(at);
  console.warn(`STAYFIX_CLOCK: the api's now started at ${at.toISOString()} and runs on in real time`);
}
