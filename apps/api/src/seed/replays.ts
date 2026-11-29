/**
 * Frozen situations (`data/stayfix/replays/*.json`): the rows a recorded run left behind, put back as
 * they were, without a model. Dates move by whole weeks from the week the run was recorded in, as the
 * stays do; within its day each replay keeps its own spacing and slides so its last move is at the time
 * of day a few minutes to about two hours before now, staggered. A file that does not parse, whose stay is not in the pack, or
 * whose rows do not fit, is skipped with a warning; one already in (its conversation or case is there)
 * is left as it is, so importing twice adds nothing.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { z } from "zod";
import { CaseSchema, ConversationSchema, ReservationSchema } from "../entities/index.js";
import { localInstant } from "../domain/stays.js";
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

/** How long before now each replay's last move lands: spread over the replays, the first latest. */
export const REPLAY_END_MINUTES = { first: 3, last: 118 } as const;

/** Minutes before now the `i`th of `n` replays ends. */
export const endsBefore = (i: number, n: number) =>
  n <= 1 ? REPLAY_END_MINUTES.first : Math.round(REPLAY_END_MINUTES.first + ((REPLAY_END_MINUTES.last - REPLAY_END_MINUTES.first) * i) / (n - 1));

const DAY_MS = 86_400_000;
/** The part of a shift that is less than half a day either way. */
export const withinDay = (ms: number) => ms - Math.round(ms / DAY_MS) * DAY_MS;

/** The replay's moves, oldest first: its events and messages. */
function moves(replay: Replay): string[] {
  const times = [...replay.rows.domain_event.map((e) => e.at), ...replay.rows.message.map((m) => m.created_at)].filter((t): t is string => typeof t === "string" && DATETIME.test(t));
  return times.sort((a, b) => Date.parse(a) - Date.parse(b));
}

const localDate = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);

/**
 * How far a replay may slide and keep its day: the moves of its last move's local day stay between that
 * day's midnights, so no datetime of the day moves off the dates that sit beside it.
 */
export function slideWithinDay(dayMoves: readonly Date[], wanted: number, timeZone: string): number {
  if (!dayMoves.length) return 0;
  const first = dayMoves[0]!.getTime();
  const last = dayMoves.at(-1)!.getTime();
  const day = localDate(dayMoves.at(-1)!, timeZone);
  const start = localInstant(day, "00:00", timeZone).getTime();
  const next = localInstant(shiftDay(day, DAY_MS), "00:00", timeZone).getTime();
  return Math.min(Math.max(wanted, start - first), next - 60_000 - last);
}

function moved(v: unknown, at: (iso: string) => Date, shift: number): unknown {
  if (typeof v === "string") return DATETIME.test(v) ? at(v).toISOString() : DATE.test(v) ? shiftDay(v, shift) : v;
  if (Array.isArray(v)) return v.map((x) => moved(x, at, shift));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x, at, shift)]));
  return v;
}

/** Every recorded case and job key in a row's strings (its own key, a message or an event naming it) as its new key. */
function withKeys(v: unknown, keyed: RegExp, rekey: ReadonlyMap<string, string>): unknown {
  if (typeof v === "string") return v.replace(keyed, (k) => rekey.get(k) ?? k);
  if (Array.isArray(v)) return v.map((x) => withKeys(x, keyed, rekey));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withKeys(x, keyed, rekey)]));
  return v;
}

const asParam = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v);

export type ReplayFile = { file: string; replay: Replay } | { file: string; error: Error };

export function readReplays(dir: URL = REPLAYS): ReplayFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^[A-Za-z0-9_-]+\.json$/.test(f))
    .sort()
    .map((file) => {
      try {
        return { file, replay: Replay.parse(JSON.parse(readFileSync(new URL(file, dir), "utf8"))) };
      } catch (err) {
        return { file, error: err as Error };
      }
    });
}

export async function restoreReplays(
  orm: MikroORM,
  { timezone, now = new Date(), dir, skip = [] }: { timezone: string; now?: Date; dir?: URL; skip?: readonly string[] },
): Promise<{ restored: string[]; skipped: string[]; already: string[] }> {
  const restored: string[] = [];
  const skipped: string[] = [];
  const already: string[] = [];
  const files = readReplays(dir);
  const live = files.flatMap((f) => ("replay" in f && !skip.includes(f.replay.situation) ? [f.replay.situation] : []));
  for (const f of files) {
    const { file } = f;
    if ("error" in f) {
      console.warn(`replay ${file}: ${f.error.message.split("\n")[0]}, skipped`);
      skipped.push(file.replace(/\.json$/, ""));
      continue;
    }
    const { replay } = f;
    if (skip.includes(replay.situation)) continue;
    const em = orm.em.fork();
    if (!(await em.findOne(ReservationSchema, replay.refs.reservationResourceId))) {
      console.warn(`replay ${file}: stay ${replay.refs.reservationResourceId} is not in the pack, skipped`);
      skipped.push(replay.situation);
      continue;
    }
    const ids = (rows: Record<string, unknown>[]) => rows.flatMap((r) => (typeof r.id === "string" ? [r.id] : []));
    const there =
      (await em.count(ConversationSchema, { id: { $in: ids(replay.rows.conversation) } })) + (await em.count(CaseSchema, { id: { $in: ids(replay.rows.guest_case) } }));
    // The stay already has a conversation on that channel (the demo used it): the replay would clash with it.
    const inUse = await em.count(ConversationSchema, { reservation: replay.refs.reservationResourceId, channel: { $in: replay.rows.conversation.map((c) => String(c.channel)) as never[] } });
    if (there || inUse) {
      already.push(replay.situation);
      continue;
    }
    const shift = weeksShift(replay.snapshot, now);
    const weeks = packClock({ timezone }, shift);
    const times = moves(replay).map((t) => weeks(t));
    const last = times.at(-1);
    const end = now.getTime() - endsBefore(live.indexOf(replay.situation), live.length) * 60_000;
    // Only within the day: whole days stay the weekly shift's, so the replay keeps the dates of its stay and jobs.
    const lastDay = last ? localDate(last, timezone) : null;
    const toNow = last ? slideWithinDay(times.filter((t) => localDate(t, timezone) === lastDay), withinDay(end - last.getTime()), timezone) : 0;
    const at = (iso: string) => new Date(weeks(iso).getTime() + toNow);
    try {
      await em.transactional(async (tx) => {
        const db = tx.getConnection();
        const ctx = tx.getTransactionContext();
        // Cases and jobs take the next keys, as new ones would: the recorded keys may be taken by work done since.
        const rekey = new Map<string, string>();
        for (const [table, seq, prefix] of [["guest_case", "case_key_seq", "C-"], ["ticket", "ticket_key_seq", "SF-"]] as const)
          for (const r of replay.rows[table])
            if (typeof r.key === "string") rekey.set(r.key, `${prefix}${((await db.execute(`select nextval('${seq}') as n`, [], "all", ctx)) as { n: string }[])[0]!.n}`);
        const keyed = rekey.size ? new RegExp(`\\b(${[...rekey.keys()].join("|")})\\b`, "g") : null;
        for (const table of REPLAY_TABLES) {
          const serial = SERIAL[table];
          const rows = serial ? [...replay.rows[table]].sort((a, b) => Number(a[serial] ?? 0) - Number(b[serial] ?? 0)) : replay.rows[table];
          for (const raw of rows) {
            const row = moved(keyed ? withKeys(raw, keyed, rekey) : raw, at, shift) as Record<string, unknown>;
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
  return { restored, skipped, already };
}
