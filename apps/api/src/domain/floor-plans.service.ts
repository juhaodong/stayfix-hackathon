import { createHash } from "node:crypto";
import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { AttachmentSchema, FloorPlanSchema, PlanMarkerSchema, UnitSchema, type FloorPlan, type PlanMarker } from "../entities/index.js";
import { markerDto, unitByCode } from "../read/floor-plan.service.js";
import { everySecretOf } from "./access-codes.js";
import { isPhotoType, PHOTO_MAX_BYTES } from "./conversations.service.js";
import { EventBus, makeEvent, type Uow } from "./event-bus.js";
import { newId } from "./ids.js";

/** The sentence a refused text gets: no code is ever written on the plan (the owner decided). */
export const NO_CODES = "Codes don't go on the plan. They come from the stay.";
/** A tracing underlay: an image up to 10 MB (a PDF page is rendered to PNG in the browser). */
export const UNDERLAY_MAX_BYTES = 10 * 1024 * 1024;
const UNDERLAY_TYPES = /^image\/(png|jpeg|webp)$/;
/** How long an underlay may stay: a day, then the sweeper removes it (the owner keeps no original drawing). */
export const UNDERLAY_KEPT_MS = 24 * 60 * 60 * 1000;

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const actorName = (a: C.Actor) => (a.type === "staff" ? a.name : a.type);

/** The visibility a marker gets: spare keys and keyboxes are always team; asking for everyone is refused (the seed too). */
export function markerVisibility(kind: C.MarkerKind, asked: C.MarkerVisibility | undefined, was?: C.MarkerVisibility): C.MarkerVisibility {
  if (C.TEAM_ONLY_KINDS.includes(kind)) {
    if (asked === "everyone") throw new BadRequestException("Spare keys and keyboxes are always team only");
    return "team";
  }
  return asked ?? was ?? "everyone";
}

/** `data:<type>;base64,<bytes>` → its type and bytes, or a 400 with `message`. */
function dataUrl(url: string, ok: (type: string) => boolean, max: number, message: string): { mediaType: string; data: Buffer } {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(url);
  if (!m || !ok(m[1]!)) throw new BadRequestException(message);
  const data = Buffer.from(m[2]!, "base64");
  if (!data.length || data.length > max) throw new BadRequestException(message);
  return { mediaType: m[1]!, data };
}

/**
 * Floor plans and their markers: the only writer of `floor_plan` and `plan_marker`. A floor is an
 * apartment's or its building's (drawn once, shared by every apartment there). Rooms are worked out from
 * the walls on every save; no text on the plan may carry a code; spare keys and keyboxes are team only.
 * Every change emits `unit.changed` (a building's floor: once per apartment in it), never a code.
 */
@Injectable()
export class FloorPlansService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
  ) {}

  /** The apartments a floor belongs to: its own, or every one in its building. */
  private async unitsOf(em: EntityManager, floor: FloorPlan): Promise<string[]> {
    if (floor.unit) return [floor.unit.id];
    return (await em.find(UnitSchema, { building: floor.building!.id }, { fields: ["id"], orderBy: { id: "asc" } })).map((u) => u.id);
  }

  /** Every code those apartments have had (the door, the keybox, the Wi-Fi password; current and past). Never leaves here. */
  private codesOf(em: EntityManager, unitIds: string[]): Promise<string[]> {
    return everySecretOf(em, unitIds);
  }

  private async checkCodeFree(em: EntityManager, floor: FloorPlan, texts: (string | undefined | null)[]): Promise<void> {
    const codes = await this.codesOf(em, await this.unitsOf(em, floor));
    if (texts.some((t) => t && !C.codeFree(t, codes))) throw new BadRequestException(NO_CODES);
  }

  /** Whether a text on a plan the apartment sees (its own floors and its building's) carries this code. */
  async planCarries(em: EntityManager, unitId: string, code: string): Promise<boolean> {
    const unit = await em.findOneOrFail(UnitSchema, unitId, { fields: ["building"] });
    const floors = await em.find(FloorPlanSchema, { $or: [{ unit: unitId }, { building: unit.building.id }] });
    const markers = floors.length ? await em.find(PlanMarkerSchema, { floor: { $in: floors.map((f) => f.id) } }) : [];
    const texts = [
      ...floors.flatMap((f) => [f.name, ...f.shapes.rooms.map((r) => r.name), ...f.shapes.furniture.map((x) => x.name), ...f.shapes.openings.flatMap((o) => (o.name ? [o.name] : []))]),
      ...markers.flatMap((m) => [m.name, m.note, ...m.aliases]),
    ];
    const flat = C.alphanumericOnly(code);
    return flat.length >= 3 && texts.some((t) => t && C.alphanumericOnly(t).includes(flat));
  }

  private async changed(uow: Uow, floor: FloorPlan, actor: C.Actor, change: "floor_plan" | "marker"): Promise<void> {
    for (const unitId of await this.unitsOf(uow.em, floor)) uow.emit(makeEvent("unit.changed", actor, { unitId, change, floorId: floor.id }));
  }

  private async floor(em: EntityManager, id: string, lock = false): Promise<FloorPlan> {
    const f = await em.findOne(FloorPlanSchema, id, lock ? { lockMode: LockMode.PESSIMISTIC_WRITE } : {});
    if (!f) throw new NotFoundException(`No floor ${id}`);
    return f;
  }

  private async marker(em: EntityManager, id: string): Promise<PlanMarker> {
    const m = await em.findOne(PlanMarkerSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE, populate: ["floor"] });
    if (!m) throw new NotFoundException(`No marker ${id}`);
    return m;
  }

  /** A new, empty floor of the apartment, or of its building (shared by every apartment there). */
  async createFloor(code: string, input: C.CreatePlanFloor, actor: C.Actor): Promise<C.PlanFloor> {
    return this.bus.run(async (uow) => {
      const { em } = uow;
      const unit = await unitByCode(em, code);
      const place = input.scope === "building" ? { building: unit.building.id } : { unit: unit.id };
      const last = await em.findOne(FloorPlanSchema, { $or: [{ unit: unit.id }, { building: unit.building.id }] }, { orderBy: { order: "desc" } });
      const floor = em.create(FloorPlanSchema, {
        id: newId("fpl"),
        unit: null,
        building: null,
        ...place,
        name: input.name,
        order: (last?.order ?? -1) + 1,
        shapes: { size: [10, 8], walls: [], openings: [], rooms: [], furniture: [] },
        underlay: null,
        updatedBy: actorName(actor),
        updatedAt: new Date(),
      });
      await this.checkCodeFree(em, floor, [input.name]);
      await em.flush();
      await this.changed(uow, floor, actor, "floor_plan");
      return { id: floor.id, name: floor.name, scope: input.scope, order: floor.order, shapes: floor.shapes, markers: [], updatedAt: floor.updatedAt.toISOString(), updatedBy: floor.updatedBy };
    });
  }

  async patchFloor(id: string, input: C.PatchPlanFloor, actor: C.Actor): Promise<void> {
    await this.bus.run(async (uow) => {
      const f = await this.floor(uow.em, id, true);
      await this.checkCodeFree(uow.em, f, [input.name]);
      if (input.name !== undefined) f.name = input.name;
      if (input.order !== undefined) f.order = input.order;
      f.updatedBy = actorName(actor);
      f.updatedAt = new Date();
      await this.changed(uow, f, actor, "floor_plan");
    });
  }

  /** Removes a floor with its markers, their photos and its underlay. */
  async deleteFloor(id: string, actor: C.Actor): Promise<void> {
    await this.bus.run(async (uow) => {
      const { em } = uow;
      const f = await this.floor(em, id, true);
      await this.changed(uow, f, actor, "floor_plan");
      const markers = await em.find(PlanMarkerSchema, { floor: f.id }, { fields: ["id"] });
      await em.nativeDelete(AttachmentSchema, { $or: [{ ownerKind: "floor_underlay", ownerId: f.id }, { ownerKind: "marker_photo", ownerId: { $in: markers.map((m) => m.id) } }] });
      await em.nativeDelete(PlanMarkerSchema, { floor: f.id });
      em.remove(f);
    });
  }

  /**
   * Replaces a floor's drawing. `updatedAt` is the one the editor read: anyone else's save since answers 409.
   * The rooms' outlines and areas are worked out here from the walls (never trusted from the client), names
   * must be free of codes, and a marker on a piece of furniture that is gone keeps its place without it.
   */
  async putShapes(id: string, input: C.PutFloorShapes, actor: C.Actor): Promise<C.PlanFloor> {
    return this.bus.run(async (uow) => {
      const { em } = uow;
      const f = await this.floor(em, id, true);
      if (f.updatedAt.toISOString() !== new Date(input.updatedAt).toISOString())
        throw new ConflictException(`Someone else changed this plan (${f.updatedBy}). Reload to see it.`);
      const s = input.shapes;
      const walls = new Set(s.walls.map((w) => w.id));
      const missing = s.openings.filter((o) => !walls.has(o.wall));
      if (missing.length) throw new BadRequestException(`An opening sits on a wall that is not there: ${missing.map((o) => o.id).join(", ")}`);
      const ids = [...s.walls, ...s.openings, ...s.rooms, ...s.furniture].map((x) => x.id);
      if (new Set(ids).size !== ids.length) throw new BadRequestException("Two parts of the plan have the same id");
      if (s.openings.filter((o) => o.entrance).length > 1) throw new BadRequestException("A floor has one entrance");
      const windowOnInner = s.openings.find((o) => o.type === "window" && !s.walls.find((w) => w.id === o.wall)?.outer);
      if (windowOnInner) throw new BadRequestException("A window sits on an outer wall");
      await this.checkCodeFree(em, f, [...s.rooms.map((r) => r.name), ...s.furniture.map((x) => x.name), ...s.openings.map((o) => o.name)]);
      const shapes: C.FloorShapes = { ...s, rooms: C.findRooms(s).rooms };
      f.shapes = shapes;
      f.updatedBy = actorName(actor);
      f.updatedAt = new Date();
      const furniture = new Set(s.furniture.map((x) => x.id));
      const markers = await em.find(PlanMarkerSchema, { floor: f.id });
      for (const m of markers)
        if (m.anchor && !furniture.has(m.anchor.furnitureId)) {
          m.anchor = null;
          m.updatedAt = new Date();
        }
      await this.changed(uow, f, actor, "floor_plan");
      return { id: f.id, name: f.name, scope: f.unit ? "unit" : "building", order: f.order, shapes, markers: markers.map(markerDto), updatedAt: f.updatedAt.toISOString(), updatedBy: f.updatedBy };
    });
  }

  /** Sets the image to trace over (the editor only; guests, owners and the team panel never get it). */
  async putUnderlay(id: string, input: C.PutPlanUnderlay, actor: C.Actor): Promise<C.PlanUnderlay> {
    const img = dataUrl(input.dataUrl, (t) => UNDERLAY_TYPES.test(t), UNDERLAY_MAX_BYTES, "An underlay is a PNG, JPEG or WebP image up to 10 MB");
    return this.bus.run(async (uow) => {
      const { em } = uow;
      const f = await this.floor(em, id, true);
      await em.nativeDelete(AttachmentSchema, { ownerKind: "floor_underlay", ownerId: f.id });
      const a = em.create(AttachmentSchema, { id: newId("att"), ownerKind: "floor_underlay", ownerId: f.id, sha256: sha256(img.data), mediaType: img.mediaType, size: img.data.length, data: img.data });
      f.underlay = { attachmentId: a.id, pxPerM: input.pxPerM, offset: input.offset };
      f.updatedBy = actorName(actor);
      f.updatedAt = new Date();
      await this.changed(uow, f, actor, "floor_plan");
      return f.underlay;
    });
  }

  /** "Remove the underlay": the image is deleted; the drawing traced over it stays. */
  async deleteUnderlay(id: string, actor: C.Actor): Promise<void> {
    await this.bus.run(async (uow) => {
      const { em } = uow;
      const f = await this.floor(em, id, true);
      await em.nativeDelete(AttachmentSchema, { ownerKind: "floor_underlay", ownerId: f.id });
      f.underlay = null;
      f.updatedBy = actorName(actor);
      f.updatedAt = new Date();
      await this.changed(uow, f, actor, "floor_plan");
    });
  }

  /**
   * The owner keeps no original drawing: an underlay is for tracing only. "Done tracing" removes it
   * (`deleteUnderlay`); any left longer than a day is removed here, by the sweeper. Returns how many went.
   */
  async dropOldUnderlays(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - UNDERLAY_KEPT_MS);
    return this.bus.run(async ({ em }) => {
      const old = await em.find(AttachmentSchema, { ownerKind: "floor_underlay", createdAt: { $lt: before } }, { fields: ["id", "ownerId"] });
      if (!old.length) return 0;
      const ids = old.map((a) => a.id);
      for (const f of await em.find(FloorPlanSchema, { id: { $in: old.map((a) => a.ownerId) } }, { lockMode: LockMode.PESSIMISTIC_WRITE }))
        if (f.underlay && ids.includes(f.underlay.attachmentId)) f.underlay = null;
      await em.nativeDelete(AttachmentSchema, { id: { $in: ids } });
      return ids.length;
    });
  }

  private visibilityOf(kind: C.MarkerKind, asked: C.MarkerVisibility | undefined, was?: C.MarkerVisibility): C.MarkerVisibility {
    return markerVisibility(kind, asked, was);
  }

  private checkMarker(floor: FloorPlan, m: { x: number; y: number; anchor: C.MarkerAnchor | null }) {
    const [w, h] = floor.shapes.size;
    if (m.x < -1 || m.y < -1 || m.x > w + 1 || m.y > h + 1) throw new BadRequestException("The marker is outside the plan");
    if (m.anchor && !floor.shapes.furniture.some((x) => x.id === m.anchor!.furnitureId)) throw new BadRequestException("The marker hangs on furniture that is not on this floor");
  }

  async createMarker(floorId: string, input: C.CreatePlanMarker, actor: C.Actor): Promise<C.PlanMarker> {
    return this.bus.run(async (uow) => {
      const { em } = uow;
      const f = await this.floor(em, floorId);
      this.checkMarker(f, input);
      await this.checkCodeFree(em, f, [input.name, input.note, ...input.aliases]);
      const now = new Date();
      const m = em.create(PlanMarkerSchema, {
        id: newId("pmk"),
        floor: f.id,
        kind: input.kind,
        name: input.name,
        x: input.x,
        y: input.y,
        anchor: input.anchor,
        note: input.note,
        photoId: null,
        applianceKind: input.applianceKind,
        fileId: input.fileId,
        visibility: this.visibilityOf(input.kind, input.visibility),
        aliases: input.aliases,
        createdAt: now,
        updatedAt: now,
      });
      await this.changed(uow, f, actor, "marker");
      return markerDto(m);
    });
  }

  async patchMarker(id: string, input: C.PatchPlanMarker, actor: C.Actor): Promise<C.PlanMarker> {
    return this.bus.run(async (uow) => {
      const { em } = uow;
      const m = await this.marker(em, id);
      const next = { ...markerDto(m), ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) } as C.PlanMarker & { visibility?: C.MarkerVisibility };
      const f = m.floor as FloorPlan;
      this.checkMarker(f, next);
      await this.checkCodeFree(em, f, [input.name, input.note, ...(input.aliases ?? [])]);
      m.kind = next.kind;
      m.name = next.name;
      m.x = next.x;
      m.y = next.y;
      m.anchor = next.anchor;
      m.note = next.note;
      m.applianceKind = next.applianceKind;
      m.fileId = next.fileId;
      m.aliases = next.aliases;
      m.visibility = this.visibilityOf(next.kind, input.visibility, m.visibility);
      m.updatedAt = new Date();
      await this.changed(uow, f, actor, "marker");
      return markerDto(m);
    });
  }

  async deleteMarker(id: string, actor: C.Actor): Promise<void> {
    await this.bus.run(async (uow) => {
      const { em } = uow;
      const m = await this.marker(em, id);
      await em.nativeDelete(AttachmentSchema, { ownerKind: "marker_photo", ownerId: m.id });
      await this.changed(uow, m.floor as FloorPlan, actor, "marker");
      em.remove(m);
    });
  }

  /** A marker's photo (replaces the one it had). Shown to guests with an everyone marker's card. */
  async putMarkerPhoto(id: string, input: C.PutMarkerPhoto, actor: C.Actor): Promise<C.PlanMarker> {
    const img = dataUrl(input.dataUrl, isPhotoType, PHOTO_MAX_BYTES, "Photos must be images up to 5 MB");
    return this.bus.run(async (uow) => {
      const { em } = uow;
      const m = await this.marker(em, id);
      await em.nativeDelete(AttachmentSchema, { ownerKind: "marker_photo", ownerId: m.id });
      const a = em.create(AttachmentSchema, { id: newId("att"), ownerKind: "marker_photo", ownerId: m.id, sha256: sha256(img.data), mediaType: img.mediaType, size: img.data.length, data: img.data });
      m.photoId = a.id;
      m.updatedAt = new Date();
      await this.changed(uow, m.floor as FloorPlan, actor, "marker");
      return markerDto(m);
    });
  }

  async deleteMarkerPhoto(id: string, actor: C.Actor): Promise<void> {
    await this.bus.run(async (uow) => {
      const { em } = uow;
      const m = await this.marker(em, id);
      await em.nativeDelete(AttachmentSchema, { ownerKind: "marker_photo", ownerId: m.id });
      m.photoId = null;
      m.updatedAt = new Date();
      await this.changed(uow, m.floor as FloorPlan, actor, "marker");
    });
  }
}
