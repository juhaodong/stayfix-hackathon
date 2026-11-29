import type { MikroORM } from "@mikro-orm/postgresql";
import { TicketSchema } from "../entities/index.js";
import type { OwnersService } from "../domain/owners.service.js";
import { CAST } from "./cast.js";

/** The pack's job "Repair the washing machine when the part arrives" at Kanalblick Loft (Mehmet Aksoy's, €300 limit). */
const WASHER_REPAIR_JOB = 31143390;

/**
 * One repair waits for its owner's OK in every demo world: the washing machine's repair, estimated
 * above Mehmet Aksoy's limit by the property manager. Does nothing when the job is gone or already asked.
 */
export async function seedOwnerAsk(orm: MikroORM, owners: OwnersService): Promise<void> {
  const job = await orm.em.fork().findOne(TicketSchema, { jobId: WASHER_REPAIR_JOB }, { fields: ["id", "ownerDecision"] });
  if (!job || job.ownerDecision) return;
  await owners.estimate(job.id, { amountEur: 380, note: "New motor carbon brushes from the manufacturer and two hours of fitting by ElektroBlitz Berlin. The machine stays out of order until then." }, CAST.jonas);
}
