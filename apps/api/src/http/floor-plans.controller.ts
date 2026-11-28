import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Req, Res } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/postgresql";
import * as C from "@stayfix/contracts";
import type { Request, Response } from "express";
import { FloorPlansService } from "../domain/floor-plans.service.js";
import { AttachmentSchema, FloorPlanSchema, PlanMarkerSchema } from "../entities/index.js";
import { FloorPlanViewService } from "../read/floor-plan.service.js";
import { Access, staffIdOf } from "./access.js";
import { CurrentActor } from "./actor.js";
import { parse } from "./zod.js";

/** The team's plan is the team's: an owner reads theirs through the portal, without team markers. */
function notOwner(actor: C.Actor, what: string): void {
  if (actor.type === "owner") throw new NotFoundException(`No ${what}`);
}

/**
 * The team's plan is a colleague's: its reads (team-only markers, notes, photos),
 * the markers' changes, the drawing editor and the tracing underlay. A request without a staff id (the
 * guest app sends none), an owner or the system reads them as missing; `Access.owns` keeps them to the
 * apartment's manager's people. The guest's one way in is the plan card of their own conversation.
 */
function staffOnly(actor: C.Actor, what: string): void {
  if (actor.type !== "staff") throw new NotFoundException(`No ${what}`);
}

/**
 * Floor plans and markers: an apartment's plan by its
 * code, its floors and markers by id, and the owner portal's read-only plan. Guests never read these: they
 * get one marker at a time in a plan card from Fixie.
 */
@Controller()
export class FloorPlansController {
  constructor(
    private readonly view: FloorPlanViewService,
    private readonly plans: FloorPlansService,
    private readonly em: EntityManager,
  ) {}

  @Get("apartments/:code/plan")
  @Access.owns("unit", "code")
  plan(@Param("code") code: string, @CurrentActor() actor: C.Actor): Promise<C.FloorPlanView> {
    staffOnly(actor, `apartment ${code}`);
    return this.view.plan(code);
  }

  /** The editor's read: the same with each floor's tracing underlay. */
  @Get("apartments/:code/plan/edit")
  @Access.owns("unit", "code")
  edit(@Param("code") code: string, @CurrentActor() actor: C.Actor): Promise<C.FloorPlanEditView> {
    staffOnly(actor, `apartment ${code}`);
    return this.view.edit(code);
  }

  @Post("apartments/:code/plan/floors")
  @Access.owns("unit", "code")
  createFloor(@Param("code") code: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<C.PlanFloor> {
    staffOnly(actor, `apartment ${code}`);
    return this.plans.createFloor(code, parse(C.CreatePlanFloor, body), actor);
  }

  @Patch("floors/:id")
  @Access.owns("floor")
  @HttpCode(204)
  async patchFloor(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<void> {
    staffOnly(actor, `floor ${id}`);
    await this.plans.patchFloor(id, parse(C.PatchPlanFloor, body), actor);
  }

  @Delete("floors/:id")
  @Access.owns("floor")
  @HttpCode(204)
  async deleteFloor(@Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<void> {
    staffOnly(actor, `floor ${id}`);
    await this.plans.deleteFloor(id, actor);
  }

  /** The whole drawing, replacing the stored one; 409 when someone else saved since it was read. */
  @Put("floors/:id/shapes")
  @Access.owns("floor")
  putShapes(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<C.PlanFloor> {
    staffOnly(actor, `floor ${id}`);
    return this.plans.putShapes(id, parse(C.PutFloorShapes, body), actor);
  }

  @Put("floors/:id/underlay")
  @Access.owns("floor")
  putUnderlay(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<C.PlanUnderlay> {
    staffOnly(actor, `floor ${id}`);
    return this.plans.putUnderlay(id, parse(C.PutPlanUnderlay, body), actor);
  }

  @Delete("floors/:id/underlay")
  @Access.owns("floor")
  @HttpCode(204)
  async deleteUnderlay(@Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<void> {
    staffOnly(actor, `floor ${id}`);
    await this.plans.deleteUnderlay(id, actor);
  }

  /** The underlay's image, for the editor only (`?staff=` like photos: an `<img>` sends no headers). */
  @Get("floors/:id/underlay")
  @Access.owns("floor")
  async underlay(@Param("id") id: string, @CurrentActor() actor: C.Actor, @Req() req: Request, @Res() res: Response): Promise<void> {
    // An `<img>` sends no headers: the console's `?staff=` names the colleague, like a marker's photo.
    if (actor.type === "owner" || !staffIdOf(req)) throw new NotFoundException(`No underlay for floor ${id}`);
    const em = this.em.fork();
    const f = await em.findOne(FloorPlanSchema, id, { fields: ["id", "underlay"] });
    const a = f?.underlay && (await em.findOne(AttachmentSchema, { id: f.underlay.attachmentId, ownerKind: "floor_underlay", ownerId: id }, { populate: ["data"] }));
    if (!a) throw new NotFoundException(`No underlay for floor ${id}`);
    send(res, a.mediaType, Buffer.from(a.data));
  }

  @Post("floors/:id/markers")
  @Access.owns("floor")
  createMarker(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<C.PlanMarker> {
    staffOnly(actor, `floor ${id}`);
    return this.plans.createMarker(id, parse(C.CreatePlanMarker, body), actor);
  }

  @Patch("markers/:id")
  @Access.owns("marker")
  patchMarker(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<C.PlanMarker> {
    staffOnly(actor, `marker ${id}`);
    return this.plans.patchMarker(id, parse(C.PatchPlanMarker, body), actor);
  }

  @Delete("markers/:id")
  @Access.owns("marker")
  @HttpCode(204)
  async deleteMarker(@Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<void> {
    staffOnly(actor, `marker ${id}`);
    await this.plans.deleteMarker(id, actor);
  }

  @Put("markers/:id/photo")
  @Access.owns("marker")
  putPhoto(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<C.PlanMarker> {
    staffOnly(actor, `marker ${id}`);
    return this.plans.putMarkerPhoto(id, parse(C.PutMarkerPhoto, body), actor);
  }

  @Delete("markers/:id/photo")
  @Access.owns("marker")
  @HttpCode(204)
  async deletePhoto(@Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<void> {
    staffOnly(actor, `marker ${id}`);
    await this.plans.deleteMarkerPhoto(id, actor);
  }

  /** A marker's photo for the team (`?staff=` from an `<img>`). The guest's card serves its own. */
  @Get("markers/:id/photo")
  @Access.owns("marker")
  async photo(@Param("id") id: string, @CurrentActor() actor: C.Actor, @Req() req: Request, @Res() res: Response): Promise<void> {
    if (actor.type === "owner" || !staffIdOf(req)) throw new NotFoundException(`No photo for marker ${id}`);
    const em = this.em.fork();
    const m = await em.findOne(PlanMarkerSchema, id, { fields: ["id", "photoId"] });
    const a = m?.photoId && (await em.findOne(AttachmentSchema, { id: m.photoId, ownerKind: "marker_photo", ownerId: id }, { populate: ["data"] }));
    if (!a) throw new NotFoundException(`No photo for marker ${id}`);
    send(res, a.mediaType, Buffer.from(a.data));
  }

  /** A plan card Fixie sent, as the team sees it in a group: the card and its apartment. */
  @Get("markers/:id/card")
  @Access.owns("marker")
  teamCard(@Param("id") id: string, @CurrentActor() actor: C.Actor) {
    staffOnly(actor, `marker ${id}`);
    return this.view.teamCard(id);
  }

  /**
   * The guest's plan card: only a marker Fixie sent in this conversation, an everyone one of
   * the stay's apartment or building, in the door code's window; 410 "This plan is no longer available".
   */
  @Get("conversations/:id/plan-cards/:markerId")
  @Access.owns("conversation")
  @Access.guestOf("only a marker Fixie sent in this conversation, an everyone one, in the door code's window")
  guestCard(@Param("id") id: string, @Param("markerId") markerId: string, @CurrentActor() actor: C.Actor): Promise<C.PlanCard> {
    notOwner(actor, `plan card ${markerId}`);
    return this.view.guestCard(id, markerId);
  }

  /** The photo on a guest's plan card: the card's checks, then the image. */
  @Get("conversations/:id/plan-cards/:markerId/photo")
  @Access.owns("conversation")
  @Access.guestOf("the photo of a card the guest may see, after the card's checks")
  async guestCardPhoto(@Param("id") id: string, @Param("markerId") markerId: string, @CurrentActor() actor: C.Actor, @Res() res: Response): Promise<void> {
    notOwner(actor, `plan card ${markerId}`);
    const photoId = await this.view.guestCardPhoto(id, markerId);
    const a = await this.em.fork().findOne(AttachmentSchema, { id: photoId, ownerKind: "marker_photo", ownerId: markerId }, { populate: ["data"] });
    if (!a) throw new NotFoundException(`No photo for marker ${markerId}`);
    send(res, a.mediaType, Buffer.from(a.data));
  }

  /** The team panel's Apartment tab: the plan of the case's apartment. */
  @Get("cases/:id/plan")
  @Access.external("the apartment of a job given to them, while that job is open")
  @Access.owns("case")
  ofCase(@Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<C.FloorPlanView> {
    staffOnly(actor, `case ${id}`);
    return this.view.ofCase(id);
  }

  /** The owner portal: read-only, everyone markers only, only the signed-in owner's own apartment. */
  @Get("owners/:id/apartments/:code/plan")
  @Access.owner("only the signed-in owner reads the plan of their own apartment")
  owner(@Param("id") ownerId: string, @Param("code") code: string, @CurrentActor() actor: C.Actor): Promise<C.OwnerPlanView> {
    if (actor.type !== "owner" || actor.ownerId !== ownerId) throw new ForbiddenException("Sign in as this owner to see the plan");
    return this.view.owner(ownerId, code);
  }
}

function send(res: Response, mediaType: string, data: Buffer): void {
  res
    .status(200)
    .set({
      "content-type": mediaType,
      "content-length": String(data.length),
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    })
    .send(data);
}
