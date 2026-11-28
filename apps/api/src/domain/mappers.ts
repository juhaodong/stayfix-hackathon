import type * as C from "@stayfix/contracts";
import { roomOf } from "./room.js";
import { approvalOf } from "./decisions.js";
import { unitViewOf } from "./places.js";
import type { Case, Conversation, DomainEventRow, Message, Reservation, Team, Ticket, Unit } from "../entities/index.js";

/** Entity → contract DTO. The only place that knows both shapes. */

const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** `wifiPassword`: read by the caller from `domain/access-codes.ts` when this reader may have it; the json columns hold none. */
export const toUnitDto = (u: Unit, secrets: { wifi?: string | null } = {}): C.UnitView => ({ ...unitViewOf(u), wifiPassword: secrets.wifi ?? null });

export const toReservationDto = (r: Reservation): C.Reservation => ({
  id: r.id,
  externalId: r.externalId,
  isCurrent: r.isCurrent,
  unitId: r.unit.id,
  organisationId: r.organisationId,
  userResourceId: r.userResourceId ?? null,
  sourcePms: r.sourcePms,
  sourceConnectionId: r.sourceConnectionId ?? null,
  channelName: r.channelName,
  channelId: r.channelId ?? null,
  channelReservationId: r.channelReservationId ?? null,
  listingName: r.listingName,
  lifecycleState: r.lifecycleState,
  paymentState: r.paymentState,
  reservationCreatedAt: iso(r.reservationCreatedAt),
  cancelledAt: isoOrNull(r.cancelledAt),
  arrivalDate: r.arrivalDate,
  departureDate: r.departureDate,
  checkInTime: r.checkInTime,
  checkOutTime: r.checkOutTime,
  checkInAt: iso(r.checkInAt),
  checkOutAt: iso(r.checkOutAt),
  totalPrice: Number(r.totalPrice),
  totalPaid: Number(r.totalPaid),
  guest: r.guest,
  pricing: r.pricing,
  operationalData: r.operationalData,
  cancellationPolicy: r.cancellationPolicy ?? null,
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
  ...(m.sentBy ? { sentBy: m.sentBy } : {}),
  ...(m.communicationType ? { communicationType: m.communicationType } : {}),
  ...(m.callId ? { callId: m.callId } : {}),
  ...(m.isAutomation ? { isAutomation: true } : {}),
  ...(m.attachmentNotes?.length ? { attachmentNotes: m.attachmentNotes } : {}),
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
  ...(m.replies?.length ? { replies: m.replies } : {}),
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
  department: t.department,
  scheduledDate: t.scheduledDate ?? null,
  scheduledTime: t.scheduledTime ?? null,
  hold: t.status === "blocked" ? (t.hold ?? null) : null,
  visitEndedAt: isoOrNull(t.visitEndedAt),
  heldFrom: t.status === "blocked" ? (t.heldFrom ?? null) : null,
  parentId: t.parentId ?? null,
  blocksParent: t.blocksParent,
  createdBy: t.createdBy,
  createdAt: iso(t.createdAt),
  updatedAt: iso(t.updatedAt),
});

export const toEventDto = (e: DomainEventRow): C.DomainEvent => e.payload;
