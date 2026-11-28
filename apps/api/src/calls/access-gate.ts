import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable } from "@nestjs/common";
import { ConversationSchema, StaffSchema } from "../entities/index.js";
import { AccessService } from "../http/access.js";
import type { CallGate, Caller } from "./ports.js";

/**
 * The same rules as the conversation's routes: a guest reaches only a conversation that has a
 * stay (a team room never), a colleague only one on file and within their manager.
 */
@Injectable()
export class AccessCallGate implements CallGate {
  constructor(
    private readonly em: EntityManager,
    private readonly access: AccessService,
  ) {}

  async guest(conversationId: string): Promise<Caller | null> {
    const conv = await this.em.fork().findOne(ConversationSchema, conversationId, { populate: ["reservation"] });
    const stay = conv?.reservation;
    if (!stay) return null;
    const name = stay.guest.name.split(" ")[0] || "Guest";
    return { speaker: "guest", id: `guest:${conversationId}`, name };
  }

  async staff(conversationId: string, staffId: string): Promise<Caller | null> {
    if (!staffId || !(await this.access.isColleague(staffId))) return null;
    if (!(await this.access.visible(await this.access.partnerOf(staffId), "conversation", conversationId))) return null;
    const em = this.em.fork();
    const [conv, person] = await Promise.all([em.findOne(ConversationSchema, conversationId, { fields: ["id"] }), em.findOne(StaffSchema, staffId, { fields: ["id", "name"] })]);
    if (!conv) return null;
    return { speaker: "staff", id: staffId, name: person?.name ?? staffId };
  }
}
