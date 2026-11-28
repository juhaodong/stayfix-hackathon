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

/** Columns that hold when a row was written; not deadlines or expected times (`due_at`, `eta`, `sla_breached_at`). */
const WRITE_COLUMNS = new Set(["created_at", "updated_at", "at", "asked_at", "decided_at", "reminded_at", "resolved_at", "joined_at", "left_at", "steps_handed_at"]);

/** The newest write time any exported row holds at or after `since`: the run's real end, without judging or reporting after it. */
function latestWrite(rows: Record<Table, Row[]>, since: Date): Date | null {
  let latest = 0;
  for (const t of TABLES)
    for (const r of rows[t])
      for (const [k, v] of Object.entries(r)) if (WRITE_COLUMNS.has(k) && v instanceof Date && v.getTime() >= since.getTime() && v.getTime() <= Date.now()) latest = Math.max(latest, v.getTime());
  return latest ? new Date(latest) : null;
}

/** `iso` moved by `shiftMs` (whole days) on `timeZone`'s wall clock, as the seed moves the pack's times. */
function onWallClock(iso: string, shiftMs: number, timeZone: string): Date {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const wall = (d: Date) => {
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  };
  const d = new Date(iso);
  const guess = wall(d) + shiftMs;
  return new Date(guess - (wall(new Date(guess)) - guess) + d.getUTCMilliseconds());
}

/** A time, a date, a day label ("Mon 30 Nov") or an amount with its currency: what the api fills in besides names and codes. */
const LABEL = /^(\d{1,2}[:.]\d{2}|\d{4}-\d{2}-\d{2}.*|\d{1,2}\.\d{1,2}\.(\d{2,4})?|(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Mo|Di|Mi|Do|Fr|Sa|So|Lun|Mar|Mer|Jeu|Ven|Sam|Dim)\.?,?\s+\d.*|[€$£]\s?\d[\d.,]*|\d[\d.,]*\s?(€|EUR))$/i;

/**
 * Values the api filled into a message are masked unless they come from a source that holds no
 * secret: names on file, the stay's booking number and apartment, its equipment, the case's own
 * summary; or are a time, date, day label or amount. A value the message shows in bold is the code
 * a colleague set ("The new one is **…**") and is always masked, whatever it looks like.
 */
function filledSecrets(messages: Row[], open: ReadonlySet<string>): string[] {
  return messages.flatMap((m) => {
    const values = (Array.isArray(m.filled_values) ? (m.filled_values as unknown[]) : []).filter((v): v is string => typeof v === "string" && v.length >= 2);
    const text = typeof m.text === "string" ? m.text : "";
    return values.filter((v) => text.includes(`**${v}**`) || (v.length >= 4 && !LABEL.test(v) && !open.has(v)));
  });
}

export async function freeze(args: { situation: string; reservationId: string; packArrivalDate: string; snapshot: string; timezone: string; since: Date; until: Date }): Promise<string> {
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
    const seededSnapshot = onWallClock(args.snapshot, seedShiftMs, args.timezone);
    const since = args.since < seededSnapshot ? args.since : seededSnapshot;
    const until = latestWrite(rows, since) ?? args.until;
    const move = shifter(since, until, new Date(args.snapshot), seedShiftMs);
    const sources = await q(
      `select name as v from person
       union select guest->>'firstName' from reservation where id = $1
       union select guest->>'lastName' from reservation where id = $1
       union select guest->>'fullName' from reservation where id = $1
       union select external_id from reservation where id = $1
       union select listing_name from reservation where id = $1
       union select u.name from unit u join reservation r on r.unit_id = u.id where r.id = $1
       union select u.profile->>'name' from unit u join reservation r on r.unit_id = u.id where r.id = $1
       union select u.id_reference from unit u join reservation r on r.unit_id = u.id where r.id = $1
       union select e->>k from unit u join reservation r on r.unit_id = u.id, jsonb_array_elements(u.equipment_and_amenities) e, unnest(array['name','brand','model','location']) k where r.id = $1`,
      [args.reservationId],
    );
    const open = new Set(sources.flatMap((x) => (typeof x.v === "string" ? [x.v, ...x.v.split(/\s+/)] : [])));
    for (const c of guest_case) if (typeof c.summary === "string") open.add(c.summary);
    const known = [...knownSecrets(), ...filledSecrets(messages, open)];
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
