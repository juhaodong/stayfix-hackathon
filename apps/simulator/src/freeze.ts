import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { REPO_ROOT } from "./config.js";
import { knownSecrets, maskSecrets } from "./secrets.js";

export const REPLAYS_DIR = join(REPO_ROOT, "data/stayfix/replays");

const TABLES = ["conversation", "conversation_member", "message", "guest_case", "ticket", "decision", "ticket_suggestion", "domain_event"] as const;
type Table = (typeof TABLES)[number];
type Row = Record<string, unknown>;

/** Fields that hold words someone wrote, at any depth (columns, event payloads, suggested changes). */
const TEXT_KEYS = new Set(["text", "text_en", "textEn", "guest_text", "guestText", "summary", "guest_status", "guestStatus", "title", "description", "notes", "note", "reason", "facts", "body"]);

function masked(value: unknown, known: readonly string[], key = ""): unknown {
  if (typeof value === "string") return TEXT_KEYS.has(key) ? maskSecrets(value, known) : value;
  if (Array.isArray(value)) return value.map((v) => masked(v, known, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, masked(v, known, k)]));
  return value;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** Rows the seed restores for one situation (format agreed with the seed: columns by database name). */
export type Replay = { situation: string; snapshot: string; refs: { reservationResourceId: string }; rows: Record<Table, Row[]> };

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (.env at the repo root)");
  const host = new URL(url).hostname;
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("--freeze reads only a database on this machine");
  return url;
}

/**
 * Times in the pack's frame: what is older than `since` moves back by the seed's week shift; what is
 * newer (the seed's own demo work, written at seed time, and the run) moves so that `until` lands
 * on the snapshot, as what happened just before 10:00.
 */
function shifter(since: Date, until: Date, snapshot: Date, seedShiftMs: number): (v: unknown) => unknown {
  const byRun = snapshot.getTime() - until.getTime();
  const at = (t: number) => new Date(t >= since.getTime() ? t + byRun : t - seedShiftMs).toISOString();
  const move = (v: unknown): unknown => {
    if (v instanceof Date) return at(v.getTime());
    if (typeof v === "string" && ISO.test(v)) return at(Date.parse(v));
    if (Array.isArray(v)) return v.map(move);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, move(x)]));
    return v;
  };
  return move;
}

/** The newest time any exported row holds at or after `since`: the run's real end, without judging or reporting after it. */
function latestWrite(rows: Record<Table, Row[]>, since: Date): Date | null {
  let latest = 0;
  for (const t of TABLES)
    for (const r of rows[t])
      for (const v of Object.values(r)) if (v instanceof Date && v.getTime() >= since.getTime() && v.getTime() <= Date.now()) latest = Math.max(latest, v.getTime());
  return latest ? new Date(latest) : null;
}

const TIME_OR_DATE = /^(\d{1,2}[:.]\d{2}|\d{4}-\d{2}-\d{2}.*|\d{1,2}\.\d{1,2}\.(\d{2,4})?)$/;

/**
 * Values the api filled into a message (a code a colleague set, a time, someone's name): every one
 * is masked except a time, a date or a name of someone on file.
 */
function filledSecrets(messages: Row[], names: ReadonlySet<string>): string[] {
  return messages
    .flatMap((m) => (Array.isArray(m.filled_values) ? (m.filled_values as unknown[]) : []))
    .filter((v): v is string => typeof v === "string" && v.length >= 4 && !TIME_OR_DATE.test(v) && !names.has(v));
}

export async function freeze(args: { situation: string; reservationId: string; packArrivalDate: string; snapshot: string; since: Date; until: Date }): Promise<string> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    const q = async (sql: string, params: unknown[]) => (await client.query(sql, params)).rows as Row[];
    const conversation = await q("select * from conversation where reservation_id = $1", [args.reservationId]);
    const convs = conversation.map((r) => r.id as string);
    const guest_case = await q("select * from guest_case where reservation_id = $1 or conversation_id = any($2)", [args.reservationId, convs]);
    const cases = guest_case.map((r) => r.id as string);
    const ticket = await q("select * from ticket where case_id = any($1)", [cases]);
    const tickets = ticket.map((r) => r.id as string);
    const messages = await q("select * from message where conversation_id = any($1) and external_id is null order by seq", [convs]);
    const rows: Record<Table, Row[]> = {
      conversation,
      conversation_member: await q("select * from conversation_member where conversation_id = any($1)", [convs]),
      message: messages.map(({ seq: _seq, ...m }) => ({ ...m, attachments: null, filled_values: null })),
      guest_case,
      ticket,
      decision: await q("select * from decision where case_id = any($1)", [cases]),
      ticket_suggestion: await q("select * from ticket_suggestion where case_id = any($1)", [cases]),
      domain_event: await q("select * from domain_event where case_id = any($1) or ticket_id = any($2) or conversation_id = any($3) order by at, id", [cases, tickets, convs]),
    };
    const [stay] = await q("select arrival_date from reservation where id = $1", [args.reservationId]);
    if (!stay) throw new Error(`reservation ${args.reservationId} is not in the database`);
    const seedShiftMs = Date.parse(`${stay.arrival_date as string}T00:00:00Z`) - Date.parse(`${args.packArrivalDate}T00:00:00Z`);
    const seededSnapshot = new Date(Date.parse(args.snapshot) + seedShiftMs);
    const since = args.since < seededSnapshot ? args.since : seededSnapshot;
    const until = latestWrite(rows, since) ?? args.until;
    const move = shifter(since, until, new Date(args.snapshot), seedShiftMs);
    const people = await q("select name from person union select guest->>'firstName' from reservation where id = $1 union select guest->>'lastName' from reservation where id = $1 union select guest->>'fullName' from reservation where id = $1", [args.reservationId]);
    const names = new Set(people.flatMap((p) => (typeof p.name === "string" ? [p.name, ...p.name.split(/\s+/)] : [])));
    const known = [...knownSecrets(), ...filledSecrets(messages, names)];
    for (const t of TABLES) rows[t] = rows[t].map((r) => masked(move(r), known) as Row);
    const replay: Replay = { situation: args.situation, snapshot: args.snapshot, refs: { reservationResourceId: args.reservationId }, rows };
    mkdirSync(REPLAYS_DIR, { recursive: true });
    if (!/^[A-Za-z0-9_-]+$/.test(args.situation)) throw new Error(`situation id ${JSON.stringify(args.situation)} is not a plain name`);
    const file = join(REPLAYS_DIR, `${args.situation}.json`);
    writeFileSync(file, `${JSON.stringify(replay, null, 2)}\n`);
    return file;
  } finally {
    await client.end();
  }
}
