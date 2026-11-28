/**
 * Who is in a room and who answers the guest: rows of `conversation_member`. A
 * colleague's name lives only in `staff`; the contract's `members`, `assigneeId` and `assigneeName`
 * are derived here, and every writer of a room's people goes through these functions.
 */
import type { EntityManager } from "@mikro-orm/postgresql";
import { FIXIE_MEMBER, type RoomMember } from "@stayfix/contracts";
import { ConversationMemberSchema, PersonSchema, type Conversation, type ConversationMember } from "../entities/index.js";
import { newId } from "./ids.js";

export type Room = { members: RoomMember[]; assigneeId: string | null; assigneeName: string | null };

const present = (c: Conversation): ConversationMember[] =>
  (c.people.isInitialized() ? c.people.getItems() : []).filter((m) => !m.leftAt).sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime());

const asMember = (m: ConversationMember): RoomMember | null => {
  if (m.kind === "agent") return m.agentId === FIXIE_MEMBER.id ? FIXIE_MEMBER : { id: m.agentId ?? "agent", name: m.agentId ?? "Agent" };
  if (m.kind !== "staff" || !m.staff) return null;
  return { id: m.staff.id, name: m.staff.name, ...(m.staff.avatarUrl ? { avatarUrl: m.staff.avatarUrl } : {}) };
};

/** The room as the contract says it: colleagues and Fixie in the order they came, and who answers the guest. */
export function roomOf(c: Conversation): Room {
  const rows = present(c);
  const answering = c.mode === "agent" ? undefined : rows.find((m) => m.answering && m.staff);
  return {
    members: rows.map(asMember).filter((m): m is RoomMember => !!m),
    assigneeId: answering?.staff?.id ?? null,
    assigneeName: answering?.staff?.name ?? null,
  };
}

const rowOf = (c: Conversation, id: string) => present(c).find((m) => (m.kind === "agent" ? m.agentId === id : m.staff?.id === id));

/** Whether this colleague (or Fixie, "fixie") is in the room now. */
export const inRoom = (c: Conversation, id: string): boolean => !!rowOf(c, id);

/**
 * Put a colleague or Fixie in the room. A colleague must be a row of `staff`: someone the room does
 * not know is not added (nobody is created by joining). Returns whether they were added now.
 */
export async function joinRoom(em: EntityManager, c: Conversation, member: RoomMember, opts: { role?: string | null; at?: Date } = {}): Promise<boolean> {
  if (inRoom(c, member.id)) return false;
  const base = { id: newId("cmb"), conversation: c, role: opts.role ?? null, answering: false, leftAt: null, ...(opts.at ? { joinedAt: opts.at } : {}) };
  if (member.id === FIXIE_MEMBER.id) {
    c.people.add(em.create(ConversationMemberSchema, { ...base, kind: "agent", staff: null, agentId: member.id }));
    return true;
  }
  const staff = em.getUnitOfWork().getById(PersonSchema, member.id) ?? (await em.findOne(PersonSchema, { id: member.id }));
  if (!staff) return false;
  c.people.add(em.create(ConversationMemberSchema, { ...base, kind: "staff", staff, agentId: null }));
  return true;
}

/** The guest's own row, when the room is a guest's (written once, when the conversation starts). */
export function guestJoins(em: EntityManager, c: Conversation): void {
  c.people.add(em.create(ConversationMemberSchema, { id: newId("cmb"), conversation: c, kind: "guest", staff: null, agentId: null, role: null, answering: false, leftAt: null }));
}

/** Take someone out of the room (they stop answering too). Returns whether they were in it. */
export function leaveRoom(c: Conversation, id: string, at = new Date()): boolean {
  const row = rowOf(c, id);
  if (!row) return false;
  row.leftAt = at;
  row.answering = false;
  return true;
}

/** Who answers the guest: this colleague (already in the room), or nobody. */
export function setAnswering(c: Conversation, staffId: string | null): void {
  for (const m of present(c)) m.answering = !!staffId && m.kind === "staff" && m.staff?.id === staffId;
}
