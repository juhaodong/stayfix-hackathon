import { unitWhere } from "../domain/places.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { GoneException, Injectable, NotFoundException } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { doorCodeWindowOpen } from "../domain/stays.js";
import { timeZoneOf } from "../domain/time.js";
import { CaseSchema, ConversationSchema, FloorPlanSchema, MessageSchema, PlanMarkerSchema, ReservationSchema, UnitSchema, type FloorPlan, type PlanMarker } from "../entities/index.js";

/** A stored marker as the contracts say it. */
export function markerDto(m: PlanMarker): C.PlanMarker {
  return {
    id: m.id,
    floorId: m.floor.id,
    kind: m.kind,
    name: m.name,
    x: m.x,
    y: m.y,
    anchor: m.anchor ?? null,
    note: m.note,
    photoId: m.photoId ?? null,
    applianceKind: m.applianceKind ?? null,
    fileId: m.fileId ?? null,
    visibility: m.visibility,
    aliases: m.aliases ?? [],
  };
}

/** An apartment by its code (or id), else 404 as a missing one. */
export async function unitByCode(em: EntityManager, code: string) {
  const u = await em.findOne(UnitSchema, unitWhere(code), { populate: ["building"] });
  if (!u) throw new NotFoundException(`No apartment ${code}`);
  return u;
}

/**
 * The floors an apartment shows: its own, then its building's shared floors, each in its order.
 * Read-only; the only writer is `FloorPlansService`.
 */
export async function floorsOf(em: EntityManager, unit: { id: string; building: { id: string } }): Promise<{ floor: FloorPlan; markers: PlanMarker[] }[]> {
  const floors = await em.find(FloorPlanSchema, { $or: [{ unit: unit.id }, { building: unit.building.id }] }, { orderBy: { order: "asc", id: "asc" } });
  // A unit's own floors come before the building's at the same order.
  floors.sort((a, b) => a.order - b.order || Number(!!a.building) - Number(!!b.building));
  const markers = await em.find(PlanMarkerSchema, { floor: { $in: floors.map((f) => f.id) } }, { orderBy: { createdAt: "asc", id: "asc" } });
  return floors.map((floor) => ({ floor, markers: markers.filter((m) => m.floor.id === floor.id) }));
}

const floorDto = (floor: FloorPlan, markers: PlanMarker[]): C.PlanFloor => ({
  id: floor.id,
  name: floor.name,
  scope: floor.unit ? "unit" : "building",
  order: floor.order,
  shapes: floor.shapes,
  markers: markers.map(markerDto),
  updatedAt: floor.updatedAt.toISOString(),
  updatedBy: floor.updatedBy,
});

/** The floor plan read models: the team's, the editor's (with the underlay) and the owner's. */
@Injectable()
export class FloorPlanViewService {
  constructor(private readonly em: EntityManager) {}

  /** `GET /apartments/:code/plan`: every floor, every marker (team only). */
  async plan(code: string): Promise<C.FloorPlanView> {
    const em = this.em.fork();
    const unit = await unitByCode(em, code);
    return { code: unit.idReference, floors: (await floorsOf(em, unit)).map(({ floor, markers }) => floorDto(floor, markers)) };
  }

  /** `GET /apartments/:code/plan/edit`: the same with each floor's tracing underlay (only the editor reads it). */
  async edit(code: string): Promise<C.FloorPlanEditView> {
    const em = this.em.fork();
    const unit = await unitByCode(em, code);
    return { code: unit.idReference, floors: (await floorsOf(em, unit)).map(({ floor, markers }) => ({ ...floorDto(floor, markers), underlay: floor.underlay ?? null })) };
  }

  /** `GET /cases/:id/plan`: the plan of the case's apartment, for the team panel's Apartment tab. */
  async ofCase(caseId: string): Promise<C.FloorPlanView> {
    const c = await this.em.fork().findOne(CaseSchema, caseId, { fields: ["id", "unit"] });
    if (!c) throw new NotFoundException(`No case ${caseId}`);
    return this.plan(c.unit.id);
  }

  /**
   * The owner portal's plan (the owner decided): read-only, everyone markers only, no photos and no
   * underlay. Only the apartment's own owner; anyone else's reads as missing.
   */
  async owner(ownerId: string, code: string): Promise<C.OwnerPlanView> {
    const em = this.em.fork();
    const unit = await unitByCode(em, code);
    if (unit.owner.id !== ownerId) throw new NotFoundException(`No apartment ${code}`);
    return {
      code: unit.idReference,
      floors: (await floorsOf(em, unit)).map(({ floor, markers }) => ({
        id: floor.id,
        name: floor.name,
        shapes: floor.shapes,
        markers: markers.filter((m) => m.visibility === "everyone").map((m) => ({ id: m.id, kind: m.kind, name: m.name, x: m.x, y: m.y, note: m.note })),
      })),
    };
  }

  /**
   * Fixie's `where_is`: a marker of the stay's apartment (or its building) by kind, else by its
   * name or one of its other words. Only in the door code's window, only everyone markers located; a
   * team-only one is said by its kind only, with an everyone marker of the same kind as the alternative;
   * keys and keyboxes are neither confirmed nor denied (`access`).
   */
  async whereIs(reservationId: string, input: { kind?: C.MarkerKind; words: string }, now = new Date()): Promise<C.WhereIsResult> {
    // Any key, before anything else: never "not on the plan" (a denial), never where.
    if (C.asksForKey(input.words)) return { status: "access" };
    const em = this.em.fork();
    const r = await em.findOne(ReservationSchema, reservationId, { populate: ["unit", "unit.building"] });
    if (!r) throw new NotFoundException(`No stay ${reservationId}`);
    // Keys and keyboxes: neither confirmed nor denied, before anything else is looked at (a spare key's
    // existence is itself a way in for the wrong person).
    const asked = input.kind && input.kind !== "other" ? [input.kind] : C.kindsIn(input.words);
    if (asked.some((k) => C.TEAM_ONLY_KINDS.includes(k))) return { status: "access" };
    const tz = timeZoneOf(r.unit.city);
    if (!doorCodeWindowOpen(r, now, tz)) {
      const fromLocal = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(r.checkInAt);
      return { status: "not_now", fromLocal };
    }
    const floors = await floorsOf(em, r.unit);
    if (!floors.length) return { status: "no_plan" };
    const words = C.foldWords(input.words);
    const kinds = asked;
    // How well a marker's own name (or another word for it) is in the guest's words: the longest one wins
    // ("main water valve" is the building's, not the apartment's "water valve").
    const nameScore = (m: PlanMarker) =>
      Math.max(0, ...[m.name, ...(m.aliases ?? [])].map((n) => C.foldWords(n.replace(/\(.*?\)/g, " "))).filter((f) => f.length > 2 && words.includes(f)).map((f) => f.length));
    const all = floors.flatMap(({ floor, markers }) => markers.map((m) => ({ floor, m })));
    const best = Math.max(0, ...all.map(({ m }) => nameScore(m)));
    let hits = best ? all.filter(({ m }) => nameScore(m) === best) : [];
    if (!hits.length) hits = all.filter(({ m }) => kinds.includes(m.kind));
    if (!hits.length) return { status: "not_marked", kind: kinds[0] ?? null };
    const found = ({ floor, m }: { floor: FloorPlan; m: PlanMarker }): C.WhereIsFound => {
      const at = C.placeOf({ x: m.x, y: m.y, anchor: m.anchor ?? null }, floor.shapes, floor.name);
      // "The bins, next to the bins": a marker on furniture of its own name says only the room.
      const place = at.anchor && C.foldWords(at.anchor.name) === C.foldWords(m.name) ? { ...at, anchor: null } : at;
      return { name: m.name, kind: m.kind, note: m.note, place, sentence: C.placeSentence(place), card: { type: "plan", markerId: m.id } };
    };
    // A marker of this apartment's own floors before one of the building's.
    const own = (x: { floor: FloorPlan }) => (x.floor.unit ? 0 : 1);
    const seen = hits.filter(({ m }) => m.visibility === "everyone").sort((a, b) => own(a) - own(b));
    if (seen.length === 1) return { status: "found", ...found(seen[0]!) };
    if (seen.length > 1) return { status: "several", markers: seen.slice(0, 3).map(found) };
    const hidden = hits[0]!.m;
    // A key found by the team's own name for it: the same as asking for one.
    if (C.TEAM_ONLY_KINDS.includes(hidden.kind)) return { status: "access" };
    const alt = all.filter(({ m }) => m.visibility === "everyone" && m.kind === hidden.kind).sort((a, b) => own(a) - own(b))[0];
    // Never the team's name for it ("Spare key in the hall cupboard" says where): only its kind.
    return { status: "team_only", kind: hidden.kind, alternative: alt ? found(alt) : null };
  }

  /**
   * A guest's plan card: only a marker a message of this conversation carries, only an everyone
   * one of the stay's apartment or its building, only in the door code's window. A card that was real
   * but is out of its window, or whose marker was removed or made team only, is gone (410).
   */
  async guestCard(conversationId: string, markerId: string, now = new Date()): Promise<C.PlanCard> {
    const em = this.em.fork();
    const conv = await em.findOne(ConversationSchema, conversationId, { fields: ["id", "reservation"] });
    const sent = await em.getConnection().execute<{ n: string }[]>(`select count(*) as n from "message" where "conversation_id" = ? and "audience" = 'everyone' and "parts" @> ?::jsonb`, [conversationId, JSON.stringify([{ type: "plan", markerId }])]);
    if (!conv?.reservation || Number(sent[0]?.n ?? 0) === 0) throw new NotFoundException(`No plan card ${markerId}`);
    const r = await em.findOneOrFail(ReservationSchema, conv.reservation.id, { populate: ["unit", "unit.building"] });
    const gone = () => new GoneException("This plan is no longer available.");
    if (!doorCodeWindowOpen(r, now, timeZoneOf(r.unit.city))) throw gone();
    const m = await em.findOne(PlanMarkerSchema, markerId, { populate: ["floor"] });
    const floor = m?.floor as FloorPlan | undefined;
    if (!m || !floor || m.visibility !== "everyone") throw gone();
    if (floor.unit ? floor.unit.id !== r.unit.id : floor.building!.id !== r.unit.building.id) throw gone();
    return this.cardOf(floor, m);
  }

  /** The team's view of a plan card in a group: the same card, with the apartment it is in. */
  async teamCard(markerId: string): Promise<C.PlanCard & { code: string; visibility: C.MarkerVisibility }> {
    const em = this.em.fork();
    const m = await em.findOne(PlanMarkerSchema, markerId, { populate: ["floor"] });
    if (!m) throw new NotFoundException(`No marker ${markerId}`);
    const floor = m.floor as FloorPlan;
    const unit = floor.unit ? await em.findOneOrFail(UnitSchema, floor.unit.id, { fields: ["idReference"] }) : await em.findOneOrFail(UnitSchema, { building: floor.building!.id }, { fields: ["idReference"], orderBy: { id: "asc" } });
    return { ...this.cardOf(floor, m), code: unit.idReference, visibility: m.visibility };
  }

  /** The photo on a guest's plan card: the same checks as the card. */
  async guestCardPhoto(conversationId: string, markerId: string, now = new Date()): Promise<string> {
    const card = await this.guestCard(conversationId, markerId, now);
    if (!card.marker.photoId) throw new NotFoundException(`No photo for marker ${markerId}`);
    return card.marker.photoId;
  }

  private cardOf(floor: FloorPlan, m: PlanMarker): C.PlanCard {
    return {
      floor: { name: floor.name, shapes: floor.shapes },
      marker: { id: m.id, kind: m.kind, name: m.name, x: m.x, y: m.y, note: m.note, photoId: m.photoId ?? null },
      place: C.placeOf({ x: m.x, y: m.y, anchor: m.anchor ?? null }, floor.shapes, floor.name),
    };
  }
}
