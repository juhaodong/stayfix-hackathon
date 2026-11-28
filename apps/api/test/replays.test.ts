import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { DemoController } from "../src/seed/demo.controller.js";
import { markScene } from "../src/seed/seed-state.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CaseSchema, ConversationSchema, MessageSchema } from "../src/entities/index.js";
import { seedBase } from "../src/seed/base.js";
import { readPack } from "../src/seed/pack.js";
import { endsBefore, readReplays, restoreReplays, slideWithinDay, withinDay } from "../src/seed/replays.js";
import { createTestOrm } from "./db.js";

let orm: MikroORM;
const pack = readPack();
const week = 7 * 86_400_000;
const folder = (files: Record<string, unknown>) => {
  const dir = mkdtempSync(join(tmpdir(), "replays-"));
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(body));
  return pathToFileURL(`${dir}/`);
};

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
});
afterAll(async () => {
  await orm?.close();
});

describe("frozen situations", () => {
  it("seed fine from an empty or missing folder", async () => {
    expect(await restoreReplays(orm, { timezone: pack.meta.timezone, dir: folder({}) })).toEqual({ restored: [], skipped: [], already: [] });
    expect(await restoreReplays(orm, { timezone: pack.meta.timezone, dir: pathToFileURL("/nonexistent-replays/") })).toEqual({ restored: [], skipped: [], already: [] });
  });

  it("put the rows back ending just before now, their spacing kept, and skip a stay the pack does not have or a file that does not parse", async () => {
    const snapshot = "2026-01-03T10:00:00.000Z";
    const now = new Date(Date.parse(snapshot) + 3 * week + 3_600_000);
    const sent = "2026-01-03T09:30:00.000Z";
    const dir = folder({
      "S01.json": {
        situation: "S01",
        snapshot,
        refs: { reservationResourceId: "rsv-3eeb36b503f1" },
        rows: {
          conversation: [{ id: "cnv-aaaaaaaaaaaa", reservation_id: "rsv-3eeb36b503f1", channel: "app_chat", mode: "agent", created_at: sent }],
          message: [
            { id: "msg-aaaaaaaaaaa2", conversation_id: "cnv-aaaaaaaaaaaa", role: "agent", text: "Let's check the boiler.", author: { id: "x", name: "Fixie" }, seq: 9, created_at: "2026-01-03T09:31:00.000Z" },
            { id: "msg-aaaaaaaaaaa1", conversation_id: "cnv-aaaaaaaaaaaa", role: "guest", text: "No hot water", seq: 8, created_at: sent },
          ],
          guest_case: [{ id: "cas-aaaaaaaaaaaa", key: "C-900", conversation_id: "cnv-aaaaaaaaaaaa", reservation_id: "rsv-3eeb36b503f1", unit_id: "unt-a80ad179fd0b", severity: "high", status: "open", summary: "No hot water", playbook_trace: { at: sent }, created_at: sent, updated_at: sent }],
        },
      },
      "S99.json": { situation: "S99", snapshot, refs: { reservationResourceId: "rsv-000000000000" }, rows: {} },
      "S98.json": { situation: "S98" },
      "notes.txt": "ignored",
    });

    expect(await restoreReplays(orm, { timezone: pack.meta.timezone, now, dir })).toEqual({ restored: ["S01"], skipped: ["S98", "S99"], already: [] });
    // Again: it is in already, and nothing is written twice.
    expect(await restoreReplays(orm, { timezone: pack.meta.timezone, now, dir })).toEqual({ restored: [], skipped: ["S98", "S99"], already: ["S01"] });
    // The last message lands 3 minutes before now; the conversation opened a minute before it.
    const minutesAgo = (d: Date) => Math.round((now.getTime() - d.getTime()) / 60_000);

    const em = orm.em.fork();
    expect(minutesAgo((await em.findOneOrFail(ConversationSchema, "cnv-aaaaaaaaaaaa")).createdAt)).toBe(4);
    const messages = await em.find(MessageSchema, { conversation: "cnv-aaaaaaaaaaaa" }, { orderBy: { seq: "asc" } });
    expect(messages.map((m) => m.text)).toEqual(["No hot water", "Let's check the boiler."]);
    expect(messages.map((m) => minutesAgo(m.createdAt))).toEqual([4, 3]);
    const c = await em.findOneOrFail(CaseSchema, "cas-aaaaaaaaaaaa");
    expect(minutesAgo(new Date((c.playbookTrace as unknown as { at: string }).at))).toBe(4);
    const [{ n }] = await em.getConnection().execute<{ n: string }[]>("select nextval('case_key_seq') as n");
    expect(Number(n)).toBeGreaterThan(900);
  });

  it("restore every file in data/stayfix/replays, and leave out what the caller skips", async () => {
    await seedBase(orm);
    const all = readReplays().flatMap((r) => ("replay" in r ? [r.replay.situation] : []));
    expect(all.length).toBeGreaterThan(0);
    const { restored, skipped } = await restoreReplays(orm, { timezone: pack.meta.timezone, skip: ["S01"] });
    expect(skipped).toEqual([]);
    expect(restored).toEqual(all.filter((s) => s !== "S01"));
    const anna = await orm.em.fork().find(CaseSchema, { reservation: "rsv-3eeb36b503f1" });
    expect(anna).toEqual([]);
  });

  it("stagger the replays from a few minutes to about two hours before a reset at any hour", async () => {
    expect([0, 6, 13].map((i) => endsBefore(i, 14))).toEqual([3, 56, 118]);
    // A slide never moves a replay off its day: at most half a day either way.
    expect([0, 5, 13, 30, 72].map((h) => Math.abs(withinDay(h * 3_600_000)) / 3_600_000)).toEqual([0, 5, 11, 6, 0]);
    // Nor across its local midnight: a day that starts at 01:00 slides back one hour at most, one that ends at 22:00 forward to 23:59.
    const H = 3_600_000;
    const berlin = (hhmm: string) => new Date(`2026-11-28T${hhmm}:00+01:00`);
    expect(slideWithinDay([berlin("01:00"), berlin("01:30")], -12 * H, "Europe/Berlin") / H).toBe(-1);
    expect(slideWithinDay([berlin("09:00"), berlin("22:00")], 5 * H, "Europe/Berlin") / 60_000).toBe(119);
    expect(slideWithinDay([berlin("09:00"), berlin("10:00")], 3 * H, "Europe/Berlin") / H).toBe(3);
    await seedBase(orm);
    // A reset at 19:28 on the snapshot's Saturday: the latest move a few minutes before.
    const now = new Date(Date.parse(pack.meta.snapshotAt) + (9 * 60 + 28) * 60_000);
    await restoreReplays(orm, { timezone: pack.meta.timezone, now });
    const latest = async () => (await orm.em.fork().find(MessageSchema, {}, { orderBy: { createdAt: "desc" }, limit: 1 }))[0]!.createdAt;
    const ago = (now.getTime() - (await latest()).getTime()) / 60_000;
    expect(ago).toBeGreaterThanOrEqual(3);
    expect(ago).toBeLessThan(5);
    // A reset on the Tuesday after at 19:28: the stays moved by no week, so the replays stay on their Saturday, at the same time of day.
    await seedBase(orm, { now: new Date(now.getTime() + 3 * 86_400_000) });
    await restoreReplays(orm, { timezone: pack.meta.timezone, now: new Date(now.getTime() + 3 * 86_400_000) });
    const tuesday = await latest();
    expect(tuesday.toISOString().slice(0, 10)).toBe(new Date(now.getTime() - 5 * 60_000).toISOString().slice(0, 10));
    expect(Math.abs(now.getTime() - 4 * 60_000 - tuesday.getTime())).toBeLessThan(2 * 60_000);
  });

  it("come in only on request: the Board's import adds them once, and after a story reset leaves the story's apartment alone", async () => {
    await seedBase(orm);
    expect(await orm.em.fork().count(CaseSchema, {})).toBe(0);
    // The import reads only the ORM.
    const demo = new (DemoController as unknown as new (orm: MikroORM) => DemoController)(orm);
    const first = await demo.importReplays();
    expect(first.imported.length).toBeGreaterThan(10);
    const cases = await orm.em.fork().count(CaseSchema, {});
    expect(await demo.importReplays()).toMatchObject({ imported: [], already: first.imported });
    expect(await orm.em.fork().count(CaseSchema, {})).toBe(cases);
    await seedBase(orm);
    await markScene(orm.em, "story");
    const story = await demo.importReplays();
    expect(story.imported).not.toContain("S01");
    expect(story.imported).not.toContain("S12");
    expect(await orm.em.fork().count(CaseSchema, { reservation: "rsv-3eeb36b503f1" })).toBe(0);
  });
});
