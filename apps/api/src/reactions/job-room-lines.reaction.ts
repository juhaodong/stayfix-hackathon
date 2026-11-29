import { EntityManager } from "@mikro-orm/postgresql";
import { firstName } from "../domain/names.js";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { FIXIE_MEMBER, type Actor, type DomainEvent, type RoomMember } from "@stayfix/contracts";
import { ConversationsService } from "../domain/conversations.service.js";
import { COST_OK_PREFIX } from "../domain/owners.service.js";
import { ACCEPTED_PREFIX } from "../domain/suggestions.service.js";
import { guestReadsLate, HANDOVER_STEP } from "../domain/tickets.service.js";
import { doneInChat } from "../domain/routing.js";
import { commitOf, DOMAIN_EVENT } from "../domain/event-bus.js";
import { withNote } from "../domain/text.js";
import { clockTime, timeZoneOf } from "../domain/time.js";
import { EventSchema, TicketSchema } from "../entities/index.js";
import { JobViewService } from "../read/job-view.js";

const system: Actor = { type: "system" };

type OwnerDecisionEvent = Extract<DomainEvent, { type: "decision.requested" | "decision.decided" }> & { ticketId: string };
type TicketEvent = Extract<DomainEvent, { ticketId: string }> | OwnerDecisionEvent;

/** A job's events, and the owner's ask and answer on its cost (decisions held by the job). */
const isJobEvent = (e: DomainEvent): e is TicketEvent =>
  (e.type.startsWith("ticket.") && "ticketId" in e && !!e.ticketId) || ((e.type === "decision.requested" || e.type === "decision.decided") && e.kind === "owner_cost" && !!e.ticketId);

/**
 * Whoever works on a job of the case is pulled into the case's room, and what they do on it
 * (accept, ETA, can't do, comments, the owner's answer) shows up there as team-only lines.
 * The lines are written as the system (with the person as author), so this can't trigger itself.
 */
@Injectable()
export class JobRoomLinesReaction {
  private readonly log = new Logger(JobRoomLinesReaction.name);
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
    private readonly board: JobViewService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    // One at a time, in order: an accept is several events within milliseconds (assigned, status).
    const work = this.queue
      .catch(() => undefined)
      .then(async () => {
        if (isJobEvent(e) && e.caseId) await this.ticketToRoom(e);
      });
    this.queue = work;
    try {
      await work;
    } catch (err) {
      this.log.warn(`job room lines (${e.type}): ${(err as Error).stack ?? String(err)}`);
    }
  }

  /** What a team did on a ticket, told in the guest's room (team only). */
  private async ticketToRoom(e: TicketEvent): Promise<void> {
    const [t] = await this.board.viewsOf([e.ticketId]);
    const room = await this.roomOf(e.ticketId);
    if (!t || !room) return;
    // "The guest asked for a person" is about the room itself: taking over the chat answers it.
    if (t.playbookStep === HANDOVER_STEP) return;
    const who = personOf(e.actor);
    const team = t.owner?.name ?? t.team;
    // What this writes is Fixie's team-only line, never a colleague's; the job by its title, not its key.
    // The event's id goes with the line: the guest's update about the same event carries it too.
    const line = (text: string) => this.conversations.post(room, { role: "agent", text, audience: "team", author: FIXIE_MEMBER, cause: commitOf(e.id) }, system);
    const job = `“${t.title}”`;
    const at = (iso: string) => clockTime(new Date(iso), timeZoneOf(t.place.city));

    switch (e.type) {
      case "ticket.assigned": {
        if (!e.assignee || !who) return;
        // Whoever does the work is in the room from now on.
        // Someone already in the room (the colleague answering the guest) needs no line for it.
        const conv = await this.conversations.get(room);
        if (conv.members.some((m) => m.id === who.id)) return;
        const after = await this.conversations.setMember(room, who, true, system);
        if (!after.members.some((m) => m.id === who.id)) return;
        await line(`${e.assignee} (${team}) took ${job} and joined the room.`);
        return;
      }
      case "ticket.eta_set": {
        // A colleague who does not have the job set the time ("Change the time"):
        // the time changed, by them; they are not the one coming.
        const forSomeoneElse = !!who && e.actor.type === "staff" && !!t.assignee && t.assignee !== who.name;
        if (forSomeoneElse) await line(`The time for ${job} is now ${at(e.eta)} (${firstName(who.name)} changed it).`);
        // Work done in the chat (guest communication) is not a visit: "done by", never "there at".
        else await line(doneInChat(t) ? `${who?.name ?? team} expects to have ${job} done by ${at(e.eta)}.` : `${who?.name ?? team} expects to be there at ${at(e.eta)} for ${job}.`);
        return;
      }
      case "ticket.eta_missed": {
        // The time passed and the work has not started: the fact, not a person (the time may
        // have been given before they had the job). What the guest reads only when it is true now.
        if (t.status === "blocked") return;
        const guest = t.guest && (await guestReadsLate(this.em.fork(), e.ticketId)) ? ` ${firstName(t.guest.name)} now reads that it is running late.` : "";
        await line(`The time given for ${job} (${at(e.eta)}) has passed and the work has not started.${guest}`);
        return;
      }
      case "ticket.status_changed":
        // A person's reason (written in the same command) is said in the same line.
        if (e.to === "done") {
          const reason = who ? (await this.blockReason(e.ticketId, Date.parse(e.at), e.actor))?.text : null;
          await line(withNote(`${who?.name ?? team} marked ${job} done`, reason));
        }
        // Without a person the system blocked it (it waits for the owner; the owner's line says why).
        else if (e.to === "blocked") {
          const reason = who ? (await this.blockReason(e.ticketId, Date.parse(e.at), e.actor))?.text : null;
          await line(who ? withNote(`${who.name} marked ${job} blocked`, reason) : `${job} is on hold.`);
        }
        return;
      case "ticket.priority_changed": {
        // Raising the priority leaves a trace; the sweeper's own raise says why.
        if (RANK[e.to] >= RANK[e.from]) return;
        const p = e.to.toUpperCase();
        await line(who ? `${firstName(who.name)} raised ${job} to ${p}.` : e.actor.type === "system" ? `${job} is late and was raised to ${p}.` : `${job} was raised to ${p}.`);
        return;
      }
      case "ticket.comment":
        // The reason of a block or done was said with the move (one line).
        if (who && (await this.isMoveReason(e))) return;
        // People's own words, in their own name. System and agent notes (and what Fixie suggested,
        // when a person accepts it) stay on the ticket, except the system's OK on a cost within the
        // owner's limit: Fixie's line, like the owner's approval.
        if (who && !e.text.startsWith(ACCEPTED_PREFIX)) await this.conversations.post(room, { role: "staff", text: `On ${job}: ${e.text}`, audience: "team", author: who }, system);
        else if (e.actor.type === "system" && e.text.startsWith(COST_OK_PREFIX)) await line(e.text.replace(/^(Cost €[\d,]+):/, `$1 for ${job}:`));
        return;
      case "decision.requested":
        await line(`The owner was asked to approve €${e.amountEur} for ${job}.`);
        return;
      case "decision.decided":
        // The note ends with its own "?" or "!" when it has one, never "?.".
        await line(withNote(`The owner ${e.approved ? "approved" : "declined"} the repair on ${job}`, e.note));
        return;
      default:
        return;
    }
  }

  /**
   * The reason a person gave with a block or done: their comment written in the same command (changeStatus
   * emits it right after the status, within milliseconds), not a later comment of theirs.
   */
  private async blockReason(ticketId: string, at: number, actor: Actor): Promise<{ id: string; text: string } | null> {
    const rows = await this.em.fork().find(EventSchema, { ticketId, type: "ticket.comment", at: { $gte: new Date(at), $lte: new Date(at + SAME_COMMAND_MS) } }, { orderBy: { at: "asc" } });
    const hit = rows.find((r) => sameActor(r.actor, actor) && r.payload.type === "ticket.comment" && !r.payload.text.startsWith(ACCEPTED_PREFIX) && !!r.payload.text.trim());
    return hit && hit.payload.type === "ticket.comment" ? { id: hit.id, text: hit.payload.text.trim() } : null;
  }

  /** This comment is the reason a block or done of the same person just used (blockReason): said with the move. */
  private async isMoveReason(e: Extract<TicketEvent, { type: "ticket.comment" }>): Promise<boolean> {
    if (e.text.startsWith(ACCEPTED_PREFIX)) return false;
    const at = Date.parse(e.at);
    const rows = await this.em.fork().find(
      EventSchema,
      { ticketId: e.ticketId, type: "ticket.status_changed", at: { $gte: new Date(at - SAME_COMMAND_MS), $lte: new Date(at) } },
      { orderBy: { at: "desc" } },
    );
    const move = rows.find((r) => r.payload.type === "ticket.status_changed" && (r.payload.to === "blocked" || r.payload.to === "done") && sameActor(r.actor, e.actor));
    if (!move) return false;
    return (await this.blockReason(e.ticketId, move.at.getTime(), move.actor))?.id === e.id;
  }

  /** The room of a ticket's case: the guest's conversation, or a team case's own (JobView's `case` is null for team cases). */
  private async roomOf(ticketId: string): Promise<string | null> {
    const t = await this.em.fork().findOne(TicketSchema, ticketId, { populate: ["case"] });
    return t?.case?.conversation.id ?? null;
  }
}

const RANK: Record<"p1" | "p2" | "p3" | "p4", number> = { p1: 1, p2: 2, p3: 3, p4: 4 };
/** Events of one command are emitted within milliseconds of each other. */
const SAME_COMMAND_MS = 500;

/** The same person (or the same system) did both. */
function sameActor(a: Actor, b: Actor): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "staff" && b.type === "staff") return a.staffId === b.staffId;
  return true;
}

/** The person behind an event, as a room member. */
function personOf(a: Actor): RoomMember | null {
  if (a.type === "staff") return { id: a.staffId, name: a.name };
  return null;
}
