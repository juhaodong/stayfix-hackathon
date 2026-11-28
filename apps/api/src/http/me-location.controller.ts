import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { StaffLocationService } from "../domain/staff-location.service.js";
import { CurrentActor } from "./actor.js";
import { parse } from "./zod.js";
import { Access } from "./access.js";

/** A technician's own location sharing; the Board's jobs are `GET /jobs`. */
@Controller()
export class MeLocationController {
  constructor(private readonly locations: StaffLocationService) {}

  @Get("me/location")
  @Access.external("their own")
  @Access.none("the caller's own setting")
  mine(@CurrentActor() actor: C.Actor) {
    return this.locations.mine(staffOf(actor));
  }

  @Put("me/location/sharing")
  @Access.external("their own")
  @Access.none("the caller's own setting")
  sharing(@Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.locations.setSharing(staffOf(actor), parse(C.SetLocationSharing, body));
  }

  @Post("me/location")
  @Access.external("their own")
  @Access.none("the caller's own position")
  report(@Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.locations.report(staffOf(actor), parse(C.ReportLocation, body));
  }

  /** The caller sets off to their own accepted job: its guest sees where they are until they arrive (`StaffLocationService.startOnTheWay`). */
  @Post("jobs/:key/on-my-way")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them")
  onMyWay(@Param("key") key: string, @CurrentActor() actor: C.Actor) {
    return this.locations.startOnTheWay(staffOf(actor), key);
  }
}

const staffOf = (a: C.Actor): string => {
  if (a.type !== "staff") throw new BadRequestException("Only a colleague signed in to the console has a location.");
  return a.staffId;
};
