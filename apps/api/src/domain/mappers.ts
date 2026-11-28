import type * as C from "@stayfix/contracts";
import { roomOf } from "./room.js";
import { approvalOf } from "./decisions.js";
import type { Case, Conversation, DomainEventRow, Message, Reservation, Team, Ticket, Unit } from "../entities/index.js";

/** Entity → contract DTO. The only place that knows both shapes. */

const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * `secrets`: the apartment's current codes, read by the caller from `domain/access-codes.ts`.
 * Without them the DTO carries no code and an empty Wi-Fi password: the json columns hold none.
 */
export const toUnitDto = (u: Unit, secrets: { door?: string | null; wifi?: string | null } = {}): C.Unit => ({
  id: u.id,
  code: u.code,
  name: u.name,
  buildingId: u.building.id,
  ownerId: u.owner.id,
  managerId: u.manager.id,
  city: u.city,
  floor: u.floor,
  bedrooms: u.bedrooms,
  maxGuests: u.maxGuests,
  access: { ...u.access, ...(secrets.door ? { code: secrets.door } : {}) },
  wifi: { ssid: u.wifi.ssid, password: secrets.wifi ?? "" },
  appliances: u.appliances,
  houseRules: u.houseRules,
  notes: u.notes ?? undefined,
});

export const toReservationDto = (r: Reservation): C.Reservation => ({
  id: r.id,
  code: r.code,
  unitId: r.unit.id,
  guest: r.guest,
  checkIn: iso(r.checkIn),
  checkOut: iso(r.checkOut),
  guests: r.guests,
  channel: r.channel,
  status: r.status,
  purpose: r.purpose,
});

export const toTeamDto = (t: Team): C.Team => ({
  id: t.id,
  kind: t.kind,
  name: t.name,
  city: t.city ?? null,
  managerId: t.manager.id,
});

export const toConversationDto = (c: Conversation): C.Conversation => ({
  id: c.id,
  reservationId: c.reservation?.id ?? null,
  channel: c.channel as C.Conversation["channel"],
  mode: c.mode,
  ...roomOf(c),
  // The language the guest writes, once they have; the profile's fallback is ConversationsService.languageOf.
  ...(c.language ? { language: c.language } : {}),
  createdAt: iso(c.createdAt),
});

export const toMessageDto = (m: Message): C.Message => ({
  id: m.id,
  conversationId: m.conversation.id,
  role: m.role,
  text: m.text,
  audience: m.audience,
  internal: m.audience !== "everyone",
  ...(m.privateTo ? { privateTo: m.privateTo } : {}),
  ...(m.sources?.length ? { sources: m.sources } : {}),
  ...(m.parts?.length ? { parts: m.parts } : {}),
  author: m.author ?? null,
  attachments: m.attachments ?? [],
  ...(m.kind ? { kind: m.kind } : {}),
  ...(m.cause ? { cause: m.cause } : {}),
  ...(m.round ? { round: m.round } : {}),
  ...(m.roundAt != null ? { roundAt: Number(m.roundAt) } : {}),
  ...(m.seq != null ? { seq: Number(m.seq) } : {}),
  ...(m.lang ? { lang: m.lang } : {}),
  ...(m.textEn ? { textEn: m.textEn } : {}),
  ...(m.guestText ? { guestText: m.guestText } : {}),
  ...(m.ruleLine ? { ruleLine: true } : {}),
  ...(m.asWritten ? { asWritten: true } : {}),
  ...(m.chip ? { chip: m.chip as C.GuestChip } : {}),
  ...(m.answersMessageId ? { answersMessageId: m.answersMessageId } : {}),
  createdAt: iso(m.createdAt),
});

export const toCaseDto = (c: Case): C.Case => ({
  id: c.id,
  key: c.key,
  conversationId: c.conversation.id,
  reservationId: c.reservation?.id ?? null,
  unitId: c.unit.id,
  kind: c.kind,
  playbookId: c.playbookId ?? null,
  severity: c.severity,
  status: c.status,
  summary: c.summary,
  guestStatus: c.guestStatus ?? null,
  createdAt: iso(c.createdAt),
  updatedAt: iso(c.updatedAt),
});

export const toTicketDto = (t: Ticket): C.Ticket => ({
  id: t.id,
  key: t.key,
  caseId: t.case?.id ?? null,
  title: t.title,
  description: t.description,
  team: t.team,
  assignee: t.assignee?.name ?? null,
  assigneeId: t.assignee?.id ?? null,
  scope: t.scope,
  status: t.status,
  priority: t.priority,
  dueAt: isoOrNull(t.dueAt),
  slaBreachedAt: isoOrNull(t.slaBreachedAt),
  eta: isoOrNull(t.eta),
  etaMissedFor: isoOrNull(t.etaMissedFor),
  playbookStep: t.playbookStep ?? null,
  guestFacing: t.guestFacing,
  costEstimateEur: t.costEstimateEur ?? null,
  ownerApproval: approvalOf(t) ?? null,
  ...(t.handoverKind ? { handoverKind: t.handoverKind } : {}),
  createdBy: t.createdBy,
  createdAt: iso(t.createdAt),
  updatedAt: iso(t.updatedAt),
});

export const toEventDto = (e: DomainEventRow): C.DomainEvent => e.payload;
