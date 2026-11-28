import { BadRequestException, Controller, Get, Param, Query } from "@nestjs/common";
import type { Actor } from "@stayfix/contracts";
import { CurrentActor } from "../http/actor.js";
import { CopilotService } from "./copilot.service.js";
import { Access } from "../http/access.js";

@Controller("conversations")
export class CopilotController {
  constructor(private readonly copilot: CopilotService) {}

  /**
   * The copilot's current suggestion for this conversation. `?refresh=1` skips the cache;
   * `?source=rules` answers at once from the playbook rules (or a cached refinement).
   */
  @Get(":id/copilot")
  @Access.owns("conversation")
  suggest(@Param("id") id: string, @CurrentActor() actor: Actor, @Query("refresh") refresh?: string, @Query("source") source?: string) {
    // The draft is the viewer's first words to the guest: it names them.
    const reader = actor.type === "staff" ? { name: actor.name } : null;
    return this.copilot.suggest(id, { refresh: refresh === "1", rulesOnly: source === "rules", reader });
  }

  /** The question that asks this guest whether they want to move to `unit` (an option's unitId or code), written from facts. */
  @Get(":id/move-question")
  @Access.owns("conversation")
  moveQuestion(@Param("id") id: string, @Query("unit") unit?: string) {
    if (!unit) throw new BadRequestException("unit is required");
    return this.copilot.moveQuestion(id, unit);
  }
}
