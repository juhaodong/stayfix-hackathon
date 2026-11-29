import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { DevicesService } from "../domain/devices.service.js";
import { env } from "../env.js";
import { Access } from "./access.js";
import { parse } from "./zod.js";

/** The lock vendors' webhook, and the guest app's Home tab: its apartment's lock and devices, the demo door. */
@Controller("devices")
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  /** One vendor event (`LockVendorEvent`); the same vendor event id again answers `stored: false`. */
  @Post("events")
  @HttpCode(200)
  @Access.platform("a lock vendor's event, about any manager's lock")
  ingest(@Body() body: unknown) {
    return this.devices.ingest(parse(C.LockVendorEvent, body));
  }

  /** The guest's apartment as it reports: its own smart lock, its devices; never a code. */
  @Get("conversations/:id/home")
  @Access.guestOf("the guest's own stay's apartment: its lock's state and its devices")
  home(@Param("id") conversationId: string): Promise<C.GuestHome> {
    return this.devices.guestHome(conversationId);
  }

  /** The guest app's lock, on a demo deployment: unlock with their own stay's code, open, close, lock, or a wrong code. */
  @Post("conversations/:id/door")
  @HttpCode(200)
  @Access.guestOf("the guest's own stay's door: no lock or code id comes from the client")
  door(@Param("id") conversationId: string, @Body() body: unknown) {
    if (!env.demoReset) throw new ForbiddenException("The door is a demo control");
    return this.devices.guestDoor(conversationId, parse(C.GuestDoorAction, body));
  }
}
