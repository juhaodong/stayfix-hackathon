import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { FIXIE_PERMISSION_LABEL } from "@stayfix/contracts";

import { EventSchema, UnitSchema } from "../entities/index.js";
import { EventBus, makeEvent } from "./event-bus.js";
import { loadTeams } from "./people.js";
import { fixieRulesOfStay, fixieRulesOfUnit, PLACE_POPULATE, unitWhere } from "./places.js";

/** What Fixie may do in an apartment: read for a stay, shown and changed for an apartment. */
@Injectable()
export class FixieRulesService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
  ) {}

  /** A lead of one of the apartment's manager's teams: the managers of that apartment. */
  private async leads(em: EntityManager, actor: C.Actor, managerId: string): Promise<boolean> {
    if (actor.type !== "staff") return false;
    return (await loadTeams(em)).some((t) => t.manager.id === managerId && t.leadId === actor.staffId);
  }

  /** The rules of the apartment a stay is in. */
  ofStay(reservationId: string): Promise<C.FixieRules> {
    return fixieRulesOfStay(this.em.fork(), reservationId);
  }

  /** `GET /apartments/:code/fixie`: the rules with where each comes from, whether the viewer may change them, and the changes. */
  async view(code: string, actor: C.Actor): Promise<C.ApartmentFixieView> {
    const em = this.em.fork();
    const u = await em.findOne(UnitSchema, unitWhere(code), { populate: PLACE_POPULATE });
    if (!u) throw new NotFoundException(`No apartment ${code}`);
    const events = (await em.find(EventSchema, { type: "unit.fixie_changed" }, { orderBy: { at: "desc" } })).filter((e) => e.payload.type === "unit.fixie_changed" && e.payload.unitId === u.id).slice(0, 20);
    return {
      rules: fixieRulesOfUnit(u),
      mayEdit: await this.leads(em, actor, u.manager.id),
      changes: events.map((e) => ({ at: e.at.toISOString(), who: e.actor.type === "staff" ? e.actor.name : e.actor.type, text: changeText(e.payload) })),
    };
  }

  /** `PATCH /apartments/:code/fixie`: a lead of the apartment's manager changes one permission or the refund maximum. */
  async change(code: string, input: C.PatchApartmentFixie, actor: C.Actor): Promise<void> {
    await this.bus.run(async ({ em, emit }) => {
      const u = await em.findOne(UnitSchema, unitWhere(code), { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!u) throw new NotFoundException(`No apartment ${code}`);
      if (!(await this.leads(em, actor, u.manager.id))) throw new ForbiddenException("Only a lead of the apartment's manager changes what Fixie may do here.");
      const own = u.fixie ?? { permissions: {} };
      if ("permission" in input) {
        const permissions = { ...own.permissions };
        if (input.on === null) delete permissions[input.permission];
        else permissions[input.permission] = input.on;
        u.fixie = { ...own, permissions };
        emit(makeEvent("unit.fixie_changed", actor, { unitId: u.id, permission: input.permission, on: input.on }));
      } else {
        u.fixie = { ...own, refundMaxEur: input.refundMaxEur };
        emit(makeEvent("unit.fixie_changed", actor, { unitId: u.id, permission: null, on: null, refundMaxEur: input.refundMaxEur }));
      }
    });
  }
}

/** A change as the apartment's Fixie tab lists it. */
function changeText(e: C.DomainEvent): string {
  if (e.type !== "unit.fixie_changed") return "";
  if (!e.permission) return e.refundMaxEur ? `Refunds Fixie decides alone: at most €${e.refundMaxEur}` : "Refunds Fixie decides alone: the manager's limit";
  const what = FIXIE_PERMISSION_LABEL[e.permission];
  return e.on === null ? `${what}: as the building says` : `${what}: ${e.on ? "on" : "off"}`;
}
