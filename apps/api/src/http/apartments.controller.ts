import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { z } from "zod";
import { FixieRulesService } from "../domain/fixie-rules.service.js";
import { ApartmentCommandsService } from "../domain/apartment-commands.service.js";
import { ApartmentsService } from "../read/apartments.service.js";
import { ApartmentViewService } from "../read/apartment-view/service.js";
import { Access } from "./access.js";
import { CurrentActor } from "./actor.js";
import { NotKept } from "./idempotency.js";
import { parse } from "./zod.js";

/** `?manager=m_isar`: only that manager's apartments (a partner's view). */
export const ManagerQuery = z.object({ manager: z.string().min(1).optional() });
const RowsQuery = ManagerQuery.extend({ city: z.string().min(1).optional() });
const staffOf = (a: C.Actor) => (a.type === "staff" ? a.staffId : null);

/**
 * The apartments: the list by city and the city picker, one apartment's
 * page and its tabs, and its own commands (blocked days, the steps of getting in, its codes with a logged
 * Show and a Change). A partner's person sees and changes only their manager's apartments.
 */
@Controller()
export class ApartmentsController {
  constructor(
    private readonly apartments: ApartmentsService,
    private readonly view: ApartmentViewService,
    private readonly commands: ApartmentCommandsService,
    private readonly fixie: FixieRulesService,
  ) {}

  @Get("managers")
  @Access.keep("manager")
  managers() {
    return this.apartments.managers();
  }

  /** One city's apartments (`ApartmentRow[]`); without `city`, the viewer's own city. */
  @Get("apartments")
  @Access.manager()
  async rows(@Query() query: unknown, @CurrentActor() actor: C.Actor): Promise<C.ApartmentRow[]> {
    const q = parse(RowsQuery, query);
    const city = q.city ?? (await this.view.cities(q, staffOf(actor))).find((c) => c.mine)?.city;
    return city ? this.view.rows({ city, manager: q.manager }, staffOf(actor)) : [];
  }

  /** The city picker: the cities with apartments the viewer may see, each with how many. Before `:code`. */
  @Get("apartments/cities")
  @Access.manager()
  cities(@Query() query: unknown, @CurrentActor() actor: C.Actor): Promise<C.CityOption[]> {
    return this.view.cities(parse(ManagerQuery, query), staffOf(actor));
  }

  @Get("apartments/:code")
  @Access.owns("unit", "code")
  @Access.manager()
  one(@Param("code") code: string, @Query() query: unknown, @CurrentActor() actor: C.Actor): Promise<C.ApartmentView> {
    return this.view.view(code, parse(ManagerQuery, query), staffOf(actor));
  }

  @Get("apartments/:code/calendar")
  @Access.owns("unit", "code")
  @Access.manager()
  calendar(@Param("code") code: string, @Query() query: unknown): Promise<C.ApartmentCalendar> {
    return this.view.calendar(code, parse(ManagerQuery, query));
  }

  @Get("apartments/:code/teams")
  @Access.owns("unit", "code")
  @Access.manager()
  teams(@Param("code") code: string, @Query() query: unknown): Promise<C.ApartmentTeamsView> {
    return this.view.teams(code, parse(ManagerQuery, query));
  }

  @Get("apartments/:code/details")
  @Access.owns("unit", "code")
  @Access.manager()
  details(@Param("code") code: string, @Query() query: unknown): Promise<C.ApartmentDetailsView> {
    return this.view.details(code, parse(ManagerQuery, query));
  }

  @Get("apartments/:code/access")
  @Access.owns("unit", "code")
  @Access.manager()
  access(@Param("code") code: string, @Query() query: unknown): Promise<C.ApartmentAccessView> {
    return this.view.access(code, parse(ManagerQuery, query));
  }

  @Post("apartments/:code/blocks")
  @Access.owns("unit", "code")
  block(@Param("code") code: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.commands.block(code, parse(C.CreateUnitBlock, body), actor);
  }

  @Delete("apartments/:code/blocks/:id")
  @Access.owns("unit", "code")
  @HttpCode(204)
  async unblock(@Param("code") code: string, @Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<void> {
    await this.commands.unblock(code, id, actor);
  }

  /** What Fixie may do in this apartment, where each value comes from, and who may change it. */
  @Get("apartments/:code/fixie")
  @Access.owns("unit", "code")
  @Access.manager()
  fixieRules(@Param("code") code: string, @CurrentActor() actor: C.Actor): Promise<C.ApartmentFixieView> {
    return this.fixie.view(code, actor);
  }

  @Patch("apartments/:code/fixie")
  @Access.owns("unit", "code")
  @HttpCode(204)
  async patchFixie(@Param("code") code: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<void> {
    await this.fixie.change(code, parse(C.PatchApartmentFixie, body), actor);
  }

  @Patch("apartments/:code/access")
  @Access.owns("unit", "code")
  @HttpCode(204)
  async patchAccess(@Param("code") code: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<void> {
    await this.commands.patchAccess(code, parse(C.PatchApartmentAccess, body), actor);
  }

  @Post("apartments/:code/access/codes")
  @Access.owns("unit", "code")
  changeCode(@Param("code") code: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.commands.changeCode(code, parse(C.ChangeAccessCode, body), actor);
  }

  /** Shows one code to the colleague asking: logged, then returned (masked again on their page after 30 s). */
  @Post("apartments/:code/access/codes/:which/show")
  @Access.external("their own")
  @Access.owns("unit", "code")
  // Every Show is logged: its answer (the code) is never kept for a repeat of the same key.
  @NotKept()
  show(@Param("code") code: string, @Param("which") which: string, @CurrentActor() actor: C.Actor): Promise<C.ApartmentCodeReveal> {
    return this.commands.show(code, parse(C.AccessSecret, which), actor);
  }
}
