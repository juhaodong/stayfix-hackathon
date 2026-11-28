/**
 * Frozen situations (`data/stayfix/replays/*.json`): the rows a recorded run left behind, put back as
 * they were, without a model. Times move by whole weeks from the week the run was recorded in to now.
 * A file whose stay is not in the pack, or whose rows do not fit, is skipped with a warning.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { z } from "zod";
import { ReservationSchema } from "../entities/index.js";
import { packClock, shiftDay, weeksShift } from "./pack.js";

const REPLAYS = new URL("../../../../data/stayfix/replays/", import.meta.url);

/** The tables a replay may write, in the order their foreign keys need. */
export const REPLAY_TABLES = ["conversation", "conversation_member", "message", "guest_case", "decision", "ticket", "ticket_suggestion", "domain_event"] as const;
type ReplayTable = (typeof REPLAY_TABLES)[number];

/** Columns the database numbers itself: left out, so restored rows are numbered after what is there, in time order. */
const SERIAL: Partial<Record<ReplayTable, string>> = { message: "seq" };

const Row = z.record(z.string().regex(/^[a-z_][a-z0-9_]*$/), z.unknown());
const Rows = z.array(Row).default([]);

export const Replay = z.object({
  situation: z.string(),
  /** The pack's snapshot in the week the run was recorded. */
  snapshot: z.iso.datetime({ offset: true }),
  refs: z.object({ reservationResourceId: z.string() }),
  rows: z.object({
    conversation: Rows,
    conversation_member: Rows,
    message: Rows,
    guest_case: Rows,
    decision: Rows,
    ticket: Rows,
    ticket_suggestion: Rows,
    domain_event: Rows,
  } satisfies Record<ReplayTable, typeof Rows>),
});
export type Replay = z.infer<typeof Replay>;

const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function moved(v: unknown, at: (iso: string) => Date, shift: number): unknown {
  if (typeof v === "string") return DATETIME.test(v) ? at(v).toISOString() : DATE.test(v) ? shiftDay(v, shift) : v;
  if (Array.isArray(v)) return v.map((x) => moved(x, at, shift));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x, at, shift)]));
  return v;
}

const asParam = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v);

export function readReplays(dir: URL = REPLAYS): { file: string; replay: Replay }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^[A-Za-z0-9_-]+\.json$/.test(f))
    .sort()
    .map((file) => ({ file, replay: Replay.parse(JSON.parse(readFileSync(new URL(file, dir), "utf8"))) }));
}

export async function restoreReplays(
  orm: MikroORM,
  { timezone, now = new Date(), dir, skip = [] }: { timezone: string; now?: Date; dir?: URL; skip?: readonly string[] },
): Promise<{ restored: string[]; skipped: string[] }> {
  const restored: string[] = [];
  const skipped: string[] = [];
  for (const { file, replay } of readReplays(dir)) {
    if (skip.includes(replay.situation)) continue;
    const em = orm.em.fork();
    if (!(await em.findOne(ReservationSchema, replay.refs.reservationResourceId))) {
      console.warn(`replay ${file}: stay ${replay.refs.reservationResourceId} is not in the pack, skipped`);
      skipped.push(replay.situation);
      continue;
    }
    const shift = weeksShift(replay.snapshot, now);
    const at = packClock({ timezone }, shift);
    try {
      await em.transactional(async (tx) => {
        const db = tx.getConnection();
        const ctx = tx.getTransactionContext();
        for (const table of REPLAY_TABLES) {
          const serial = SERIAL[table];
          const rows = serial ? [...replay.rows[table]].sort((a, b) => Number(a[serial] ?? 0) - Number(b[serial] ?? 0)) : replay.rows[table];
          for (const raw of rows) {
            const row = moved(raw, at, shift) as Record<string, unknown>;
            if (serial) delete row[serial];
            const cols = Object.keys(row);
            await db.execute(`insert into "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) values (${cols.map(() => "?").join(", ")})`, cols.map((c) => asParam(row[c])), "run", ctx);
          }
        }
      });
      restored.push(replay.situation);
    } catch (err) {
      console.warn(`replay ${file}: ${(err as Error).message}, skipped`);
      skipped.push(replay.situation);
    }
  }
  if (restored.length) {
    const db = orm.em.getConnection();
    for (const [seq, table] of [["case_key_seq", "guest_case"], ["ticket_key_seq", "ticket"]] as const)
      await db.execute(`select setval('${seq}', greatest((select last_value from ${seq}), coalesce((select max(substring(key from '[0-9]+$')::int) from "${table}"), 0)))`);
  }
  return { restored, skipped };
}
