import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { ReservationSchema, TicketSchema } from "../entities/index.js";
import { ConversationsService, isPhotoType, PHOTO_MAX_BYTES } from "./conversations.service.js";
import { EventBus, type Uow } from "./event-bus.js";
import { loadUnit, unitTimeZone } from "./places.js";
import { isOff } from "./stays.js";
import { byIdOrKey, scopeUnitIds, TicketsService } from "./tickets.service.js";

/**
 * "Report a problem" from the apartment (`POST /jobs/:key/report`): a team note in the job's case group.
 * A job without a case gets a team case at its apartment with a job for that city's Property Management,
 * and, when a guest is in the flat or arrives today and the problem reaches them, a job for Guest
 * Communication to tell them. `blocks` puts the reported job on hold with the problem as its reason.
 */
@Injectable()
export class FieldReportService {
  constructor(
    private readonly bus: EventBus,
    private readonly tickets: TicketsService,
    private readonly conversations: ConversationsService,
  ) {}

  async report(idOrKey: string, input: C.FieldReport, actor: C.Actor, now = new Date()): Promise<C.FieldReportResult> {
    const photos = input.photo ? [photoOf(input.photo)] : [];
    return this.bus.run(async (u) => {
      const job = await u.em.findOne(TicketSchema, byIdOrKey(idOrKey), { populate: ["case", "case.conversation"] });
      if (!job) throw new NotFoundException(`No job ${idOrKey}`);
      const label = C.FIELD_PROBLEM_LABEL[input.problem];
      const said = input.text ? `${label}: ${input.text}` : label;
      const note = `${said} (reported on ${job.key} · ${job.title})`;
      let caseId = job.case?.id ?? null;
      let conversationId = job.case?.conversation.id ?? null;
      const opened = !caseId;
      if (!caseId) {
        const followUp = await this.tickets.create(
          { caseId: null, title: `${label}: check it`, description: note, team: "property_management", scope: job.scope, priority: input.blocks ? "p2" : "p3", slaMinutes: null, playbookStep: null, guestFacing: false },
          actor,
          u,
        );
        caseId = followUp.caseId!;
        if (C.GUEST_AFFECTING_PROBLEMS.includes(input.problem) && (await guestAffected(u, job.scope, now))) {
          await this.tickets.create(
            { caseId, title: `Tell the guest: ${label.toLowerCase()}`, description: note, team: "guest_communication", scope: job.scope, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false },
            actor,
            u,
          );
        }
        conversationId = (await u.em.findOneOrFail(TicketSchema, followUp.id, { populate: ["case", "case.conversation"] })).case!.conversation.id;
      }
      await this.conversations.post(conversationId!, { role: "staff", text: note, audience: "team", photos }, actor, u);
      const onHold = input.blocks && C.TICKET_TRANSITIONS[job.status].includes("blocked");
      if (onHold) await this.tickets.changeStatus(job.id, { to: "blocked", reason: said }, actor, u);
      return { caseId, opened, onHold };
    });
  }
}

function photoOf(dataUrl: string): { mediaType: string; data: Buffer } {
  const m = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  if (!m || !isPhotoType(m[1]!)) throw new BadRequestException("Only photos (JPEG, PNG, WebP, GIF, HEIC) can be sent");
  const data = Buffer.from(m[2]!, "base64");
  if (data.length > PHOTO_MAX_BYTES) throw new BadRequestException("Photos must be images up to 5 MB");
  return { mediaType: m[1]!, data };
}

/** A guest is in the job's apartment now, or checks in there later today (the apartment's local day). */
async function guestAffected(u: Uow, scope: C.TicketScope, now: Date): Promise<boolean> {
  const unitId = scopeUnitIds(scope)[0];
  const unit = unitId ? await loadUnit(u.em, unitId) : null;
  if (!unit) return false;
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: unitTimeZone(unit) }).format(d);
  const stays = await u.em.find(ReservationSchema, { unit: unit.id, checkOutAt: { $gt: now } }, { fields: ["id", "checkInAt", "checkOutAt", "lifecycleState"] });
  return stays.some((r) => !isOff(r.lifecycleState) && (r.checkInAt.getTime() <= now.getTime() || day(r.checkInAt) === day(now)));
}
