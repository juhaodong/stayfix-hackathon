import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { REPO_ROOT, SIM_ROOT } from "./config.js";

const RAW = "https://raw.githubusercontent.com/Namainchick/arbio-bbh-2026/main";
const CACHE = `${SIM_ROOT}.pack/`;

export type SituationEvent = {
  at: string;
  kind: string;
  by: string;
  text: string;
  refs: Record<string, string | undefined>;
};

export type Situation = {
  id: string;
  title: string;
  whatIsGoingOn: string;
  refs: { unitResourceIds?: string[]; reservationResourceIds?: string[] };
  whatCanStillHappen: SituationEvent[];
};

export type PackReservation = {
  resourceId: string;
  externalId?: string;
  unitResourceId: string;
  listingName?: string;
  arrivalDate?: string;
  departureDate?: string;
  guest?: {
    fullName?: string;
    preferredLanguage?: string;
    country?: string;
    composition?: Record<string, number>;
    trip?: Record<string, unknown>;
  };
};

export type PackConversation = {
  reservationResourceId?: string;
  messages?: { sentAt?: string; createdAt?: string; isIncoming?: boolean; sentBy?: string; body?: string; text?: string }[];
};

export type Pack = {
  situations: Situation[];
  reservations: PackReservation[];
  conversations: PackConversation[];
  howWeWork: string;
  /** The pack's "now" (`_meta.json#snapshotAt`): what the team sees at 10:00. */
  snapshotAt: string;
  /** The pack's IANA zone (`_meta.json#timezone`). */
  timezone: string;
};

/** The pack's files: `data/` once the seed is the pack's, else a cached download of the public repo. */
async function file(name: string, remote: string): Promise<string> {
  const local = `${REPO_ROOT}data/${name}`;
  if (existsSync(local)) return readFileSync(local, "utf8");
  const cached = `${CACHE}${name}`;
  if (existsSync(cached)) return readFileSync(cached, "utf8");
  const res = await fetch(`${RAW}/${remote}`);
  if (!res.ok) throw new Error(`could not load ${remote} from the challenge pack: ${res.status}`);
  const text = await res.text();
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(cached, text);
  return text;
}

function list<T>(text: string): T[] {
  const parsed = JSON.parse(text) as unknown;
  if (Array.isArray(parsed)) return parsed as T[];
  const first = Object.values(parsed as Record<string, unknown>).find(Array.isArray);
  return (first ?? []) as T[];
}

export async function loadPack(): Promise<Pack> {
  const [situations, reservations, conversations, howWeWork, meta] = await Promise.all([
    file("situations.json", "data/situations.json"),
    file("reservations.json", "data/reservations.json"),
    file("conversations.json", "data/conversations.json"),
    file("HOW_WE_WORK.md", "HOW_WE_WORK.md").catch(() => ""),
    file("_meta.json", "data/_meta.json"),
  ]);
  const { snapshotAt, timezone } = JSON.parse(meta) as { snapshotAt: string; timezone: string };
  return {
    situations: list<Situation>(situations),
    reservations: isPackReservations(reservations) ? list<PackReservation>(reservations) : [],
    conversations: list<PackConversation>(conversations),
    howWeWork,
    snapshotAt,
    timezone,
  };
}

function isPackReservations(text: string): boolean {
  return text.includes('"resourceId"');
}

export function reservationOf(pack: Pack, s: Situation): PackReservation | undefined {
  const id = s.refs.reservationResourceIds?.[0];
  return pack.reservations.find((r) => r.resourceId === id);
}

/** What the guest already wrote and was told before the snapshot, oldest first. */
export function historyOf(pack: Pack, s: Situation): string[] {
  const id = s.refs.reservationResourceIds?.[0];
  const conv = pack.conversations.filter((c) => c.reservationResourceId === id);
  return conv.flatMap((c) =>
    (c.messages ?? []).map((m) => `${m.isIncoming ? "guest" : (m.sentBy ?? "host")}: ${(m.body ?? m.text ?? "").trim()}`),
  );
}
