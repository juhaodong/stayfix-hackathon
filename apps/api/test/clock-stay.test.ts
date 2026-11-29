/**
 * An api started with STAYFIX_CLOCK lives on that day: the seed lands the pack's week there and the
 * services read their now from it. S06's Saturday at 09:55: the Hoffmanns are still in Top 7.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseClock, startClockAt } from "../src/clock.js";
import { StayTimesService } from "../src/domain/stay-times.service.js";
import { seedBase } from "../src/seed/base.js";
import { createTestOrm, services } from "./db.js";

const HOFFMANN = "rsv-20f03ee86992";
const BERGER = "rsv-a461f8854adb";

let orm: MikroORM;
let undo: (() => void) | null = null;
beforeAll(async () => {
  orm = await createTestOrm();
  undo = startClockAt(parseClock("2026-11-28T09:55", "Europe/Berlin"));
  await seedBase(orm);
});
afterAll(async () => {
  undo?.();
  await orm?.close();
});

describe("STAYFIX_CLOCK", () => {
  it("the services read the clock's day: the check-out is still to come, the next guests' check-in too", async () => {
    const s = services(orm);
    const stayTimes = new StayTimesService(orm.em, s.bus, s.cases, s.tickets, s.conversations);
    const leaving = await s.conversations.findOrStart({ reservationId: HOFFMANN, channel: "app_chat" });
    const arriving = await s.conversations.findOrStart({ reservationId: BERGER, channel: "app_chat" });
    const now = await stayTimes.now(leaving.id);
    expect(now.checkOut).toEqual({ date: "2026-11-28", time: "10:00" });
    expect(now.latestCheckOut).not.toBeNull();
    expect(await stayTimes.now(arriving.id)).toMatchObject({ checkIn: { date: "2026-11-28", time: "15:00" }, earliestCheckIn: "13:30" });

    undo?.();
    undo = null;
    expect((await stayTimes.now(leaving.id)).latestCheckOut).toBeNull();
  });
});
