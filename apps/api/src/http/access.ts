import { EntityManager } from "@mikro-orm/postgresql";
import { verifyGuestToken } from "../domain/guest-token.js";
import {
  type CallHandler,
  type CanActivate,
  type ExecutionContext,
  Global,
  Injectable,
  Module,
  type NestInterceptor,
  NotFoundException,
  UnauthorizedException,
  SetMetadata,
} from "@nestjs/common";
import { APP_GUARD, APP_INTERCEPTOR, Reflector } from "@nestjs/core";
import { EXTERNAL_TYPES, SIGN_IN_TYPES, type DomainEvent } from "@stayfix/contracts";
import type { Request } from "express";
import { from, mergeMap, type Observable } from "rxjs";
import { scopeUnitIds } from "../domain/tickets.service.js";
import { PersonSchema, ApartmentFileSchema, AttachmentSchema, CaseSchema, ConversationSchema, FloorPlanSchema, MessageSchema, PlanMarkerSchema, ReservationSchema, SuggestionSchema, TeamSchema, TicketSchema, UnitSchema } from "../entities/index.js";
import { PlaybookProposalSchema } from "../learning/entities.js";
import { DecidersService } from "../domain/deciders.js";
import { loadTeams } from "../domain/people.js";

/**
 * Who may see what. A person of a partner manager (one of its teams' people: Katrin of Isar
 * Homes) sees and changes only that manager's apartments and what hangs off them; everyone else
 * (Arbio's people, the platform's own operator, and the system, owners and guests) sees everything.
 * The caller's manager comes from who they are in the data, never from `?manager=`, which stays a
 * filter that can only narrow. Another manager's thing answers 404 with the body of a missing one.
 *
 * The console's sign-in is a mock (headers a caller can set): this closes the product's own doors,
 * not an attacker's.
 *
 * Every route says how it is scoped with `Access` decorators; a route without one refuses a partner's
 * person, and a test walks the app's modules for any left out. Unknown or missing `x-staff-id`:
 * everything, as before.
 */

/** What a route can address by id. Each resolves to the apartment (unit) it belongs to, and so to its manager. */
export type Owned = "unit" | "reservation" | "case" | "conversation" | "ticket" | "suggestion" | "attachment" | "file" | "proposal" | "floor" | "marker";
/** What a route can return a list of, filtered for a partner's person. */
export type Kept = "case" | "ticket" | "suggestion" | "proposal" | "manager";

type Pick = (req: Request) => unknown;
export type Rule =
  | { how: "owns"; kind: Owned; pick: Pick; from: string; label?: string }
  | { how: "platform"; reason: string }
  | { how: "manager" }
  | { how: "keep"; kind: Kept; path?: string }
  | { how: "handler"; reason: string }
  | { how: "none"; reason: string }
  | { how: "guest"; reason: string; conversation?: Pick }
  | { how: "external"; reason: string }
  | { how: "owner"; reason: string }
  | { how: "public"; reason: string };

export const ACCESS = "stayfix:access";
const LABEL: Record<Owned, string> = {
  unit: "apartment",
  reservation: "stay",
  case: "case",
  conversation: "conversation",
  ticket: "ticket",
  suggestion: "suggestion",
  attachment: "attachment",
  file: "file",
  proposal: "proposal",
  floor: "floor",
  marker: "marker",
};

const add = (rule: Rule): MethodDecorator => (target, key, descriptor) => {
  const rules: Rule[] = Reflect.getMetadata(ACCESS, descriptor.value as object) ?? [];
  return SetMetadata(ACCESS, [...rules, rule])(target, key, descriptor);
};
const dig = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), o);

export const Access = {
  /**
   * The route addresses `kind` by a route param (default `id`), `query:name` or `body:path`. The value may be
   * a list (every one is checked). Absent is fine (an optional field); anything else that is not an id refuses.
   */
  owns: (kind: Owned, source = "id", label?: string): MethodDecorator => {
    const [where, name] = source.includes(":") ? (source.split(":") as [string, string]) : ["param", source];
    const pick: Pick = (req) => dig(where === "query" ? req.query : where === "body" ? req.body : req.params, name);
    return add({ how: "owns", kind, pick, from: source, label });
  },
  /** The route takes `?manager=`: a partner's person always gets their own manager there. */
  manager: (): MethodDecorator => add({ how: "manager" }),
  /** The route returns `kind`s (at `path` in the body, else the body): a partner's person gets only theirs. */
  keep: (kind: Kept, path?: string): MethodDecorator => add({ how: "keep", kind, path }),
  /** The handler scopes what it sends itself (a stream, the assistant). */
  handler: (reason: string): MethodDecorator => add({ how: "handler", reason }),
  /** The platform's own action (a learning run, a playbook decision, the demo reset): a partner's person gets 404. */
  platform: (reason: string): MethodDecorator => add({ how: "platform", reason }),
  /** A staff route that addresses nothing a manager owns (the caller themselves, the platform's playbooks). */
  none: (reason: string): MethodDecorator => add({ how: "none", reason }),
  /**
   * The guest app may call it without a staff id: the handler serves only what that
   * conversation's guest may see (their own conversation by its id, the guest audience, an everyone photo).
   */
  guest: (reason: string): MethodDecorator => add({ how: "guest", reason }),
  /**
   * The guest app's routes for one conversation (`:id`): without a staff id they need the guest-session
   * token of that conversation (`x-guest-token`), or its short-lived URL token (`?gt=`) where a request
   * cannot send headers.
   */
  guestOf: (reason: string): MethodDecorator => add({ how: "guest", reason, conversation: (req) => req.params.id }),
  /**
   * A cleaner or a technician (an external partner, signed in) may call it: every id the route addresses
   * must be theirs (`AccessService.externalVisible`: their jobs, those jobs' cases, rooms, stays and
   * apartments). Every other route answers them 404.
   */
  external: (reason: string): MethodDecorator => add({ how: "external", reason }),
  /** The owner portal may call it (`x-owner-id`): the handler serves only the signed-in owner's own. */
  owner: (reason: string): MethodDecorator => add({ how: "owner", reason }),
  /** Anyone, with a reason: the health check, the owner portal's sign-in list, a reset behind its own header. */
  public: (reason: string): MethodDecorator => add({ how: "public", reason }),
};

/**
 * Who a request comes from, for the guard: a colleague (`x-staff-id`, or `?staff=` for an
 * EventSource, an `<img>` or an `<iframe>`), an owner (`x-owner-id`), else nobody signed in (the guest app,
 * a script). Only a colleague is staff: a request without headers never is.
 */
export const callerOf = (req: Request): "staff" | "owner" | "anyone" => (staffIdOf(req) ? "staff" : req.header("x-owner-id") ? "owner" : "anyone");

/** Which routes a caller who is not staff may reach: an owner the owner's and the public ones, anyone else the guest app's and the public ones. */
export const OPEN_TO: Record<"owner" | "anyone", Rule["how"][]> = { owner: ["owner", "public"], anyone: ["guest", "public"] };

/** Matches no manager: what `?manager=<someone else's>` narrows to for a partner's person. */
export const NO_MANAGER = "m__none";

/**
 * The staff id behind a request: the console's header, or `?staff=` on a GET only (an EventSource, an `<img>`,
 * an `<iframe>` cannot send headers; a write always can). The guard accepts it only for a
 * person in the directory; `CurrentActor` reads the same one.
 */
export const staffIdOf = (req: Request): string | null =>
  req.header("x-staff-id") ?? (typeof req.query?.staff === "string" && (req.method === "GET" || req.method === "HEAD") ? req.query.staff : null);

/**
 * The managers a partner's person works for (sorted), or null: the platform's own, who see everything.
 * A person in two partner managers' teams sees both.
 */
export type Partner = readonly string[] | null;
const inside = (p: Partner, manager: string | undefined) => !p || (!!manager && p.includes(manager));

/**
 * What each domain event is about, for /stream/ops: the first id it carries in `eventRef`'s
 * order (ticket, case, conversation, suggestion, reservation), or "platform" when it carries
 * nothing of a manager (the platform's playbooks: it reaches everyone). Every event type has a rule
 * here: the type makes a missing one a compile error, and a test checks the table against the events'
 * own fields.
 */
export const EVENT_SUBJECT = {
  "conversation.started": "conversation",
  "conversation.members_changed": "conversation",
  "conversation.mode_changed": "conversation",
  "message.received": "conversation",
  "conversation.language_changed": "conversation",
  "message.translated": "conversation",
  "call.started": "conversation",
  "call.joined": "conversation",
  "call.ended": "conversation",
  "case.opened": "case",
  "case.status_changed": "case",
  "case.severity_changed": "case",
  "case.steps_handed": "case",
  "case.escalated": "case",
  "case.guest_status_set": "case",
  "case.hold_accepted": "ticket",
  "case.refund_requested": "case",
  "case.refund_settled": "case",
  "ticket.created": "ticket",
  "ticket.status_changed": "ticket",
  "ticket.priority_changed": "ticket",
  "ticket.scope_changed": "ticket",
  "ticket.eta_set": "ticket",
  "ticket.due_set": "ticket",
  "ticket.eta_missed": "ticket",
  "ticket.rescheduled": "ticket",
  "ticket.visit_ended": "ticket",
  "ticket.assigned": "ticket",
  "ticket.comment": "ticket",
  "ticket.guest_facing_changed": "ticket",
  "ticket.sla_breached": "ticket",
  "ticket.cost_estimated": "ticket",
  // The owner's OK on a cost carries the job; a refund's carries none (ticketId null): eventRef then
  // scopes it by its case, which every decision carries.
  "decision.requested": "ticket",
  "decision.decided": "ticket",
  "decision.withdrawn": "case",
  "appointment.offered": "ticket",
  "appointment.booked": "ticket",
  "appointment.entry_set": "ticket",
  "appointment.reminded": "ticket",
  "appointment.missed": "ticket",
  "appointment.no_time_fits": "ticket",
  "appointment.cancelled": "ticket",
  "suggestion.proposed": "ticket",
  "suggestion.resolved": "ticket",
  "reservation.changed": "reservation",
  "reservation.relocated": "case",
  "reservation.times_changed": "case",
  "unit.changed": "unit",
  // A building's gate or door names no apartment (unitId null): only the platform's people hear it.
  "lock.unlocked": "reservation",
  "lock.locked": "reservation",
  "door.opened": "reservation",
  "door.closed": "reservation",
  "lock.code_failed": "reservation",
  "lock.battery_low": "unit",
  "lock.status_changed": "unit",
  "reservation.checked_in": "reservation",
  "unit.fixie_changed": "unit",
  "device.set": "conversation",
  "playbook.proposal_changed": "platform",
  "playbook.published": "platform",
} as const satisfies Record<DomainEvent["type"], Exclude<Owned, "proposal"> | "platform">;

/** How long an external partner keeps their job's case, room and stay after marking the job done. */
const EXTERNAL_GRACE_MS = 24 * 3_600_000;

/**
 * What an external partner hears on /stream/ops: their job's moves and the guest-visible chat of its case.
 * Never decisions, suggestions, refunds or team-only lines.
 */
const EXTERNAL_EVENTS: ReadonlySet<DomainEvent["type"]> = new Set<DomainEvent["type"]>([
  "ticket.created",
  "ticket.status_changed",
  "ticket.scope_changed",
  "ticket.eta_set",
  "ticket.eta_missed",
  "ticket.due_set",
  "ticket.rescheduled",
  "ticket.sla_breached",
  "ticket.assigned",
  "ticket.comment",
  "ticket.visit_ended",
  "message.received",
  "conversation.members_changed",
  "case.status_changed",
]);

/** Whether an event may reach an external partner at all: an allowlisted kind, the guest-visible chat, a comment that is not internal. */
export const externalEvent = (e: DomainEvent): boolean =>
  EXTERNAL_EVENTS.has(e.type) && !(e.type === "message.received" && e.audience !== "everyone") && !(e.type === "ticket.comment" && e.internal);

/** Events that carry nothing of a manager (ids of the platform's playbooks only): they reach everyone. */
const PLATFORM_EVENTS: ReadonlySet<DomainEvent["type"]> = new Set((Object.keys(EVENT_SUBJECT) as DomainEvent["type"][]).filter((t) => EVENT_SUBJECT[t] === "platform"));
const DIRECTORY_MS = 5_000;
const SEEN_MAX = 500;

/** A small map that forgets its oldest entries (a stream's resolved ids). */
export class Seen extends Map<string, string | undefined> {
  override set(key: string, value: string | undefined): this {
    super.set(key, value);
    if (this.size > SEEN_MAX) this.delete(this.keys().next().value!);
    return this;
  }
}

@Injectable()
export class AccessService {
  private directory: { at: number; people: Map<string, Partner>; partners: Set<string>; staff: Set<string>; external: Set<string> } | null = null;

  constructor(private readonly em: EntityManager) {}

  /** Who works for which manager, from the teams' people; read again after a few seconds. */
  private async people() {
    if (this.directory && Date.now() - this.directory.at < DIRECTORY_MS) return this.directory;
    const teams = await loadTeams(this.em.fork());
    const byPerson = new Map<string, { first: boolean; partners: Set<string> }>();
    const partners = new Set<string>();
    for (const t of teams) {
      if (t.manager.kind !== "first_party") partners.add(t.manager.id);
      for (const p of t.people ?? []) {
        const e = byPerson.get(p.id) ?? { first: false, partners: new Set<string>() };
        if (t.manager.kind === "first_party") e.first = true;
        else e.partners.add(t.manager.id);
        byPerson.set(p.id, e);
      }
    }
    const people = new Map<string, Partner>([...byPerson].map(([id, e]) => [id, e.first || !e.partners.size ? null : [...e.partners].sort()]));
    // Everyone who signs in (an employee, a cleaner, a technician), in a team or not: who may be staff at all.
    const persons = await this.em.fork().find(PersonSchema, { type: { $in: [...SIGN_IN_TYPES] } }, { fields: ["id", "type"] });
    const staff = new Set(persons.map((s) => s.id));
    const external = new Set(persons.filter((s) => (EXTERNAL_TYPES as readonly string[]).includes(s.type)).map((s) => s.id));
    this.directory = { at: Date.now(), people, partners, staff, external };
    return this.directory;
  }

  /**
   * The managers a person (a console staff id) works for when they are a partner's
   * only, else null (Arbio's own: everything). A colleague in no team is Arbio's. An id nobody has is never
   * the platform's: it matches no manager.
   */
  async partnerOf(personId: string | null | undefined): Promise<Partner> {
    if (!personId) return null;
    const d = await this.people();
    if (!d.staff.has(personId)) return [NO_MANAGER];
    return d.people.get(personId) ?? null;
  }

  /** Whether a person who signs in is an external partner (a cleaner, a technician): they see only their own work. */
  async isExternal(personId: string | null | undefined): Promise<boolean> {
    return !!personId && (await this.people()).external.has(personId);
  }

  /**
   * Whether an external partner may see `kind` by id: a job given to them; a case, its room and its stay
   * when one of its jobs is theirs, a photo said to everyone in that room; an apartment while a
   * job of theirs there is open. Nothing else.
   */
  async externalVisible(personId: string, kind: Owned, id: string): Promise<boolean> {
    const em = this.em.fork();
    // Only while the job is theirs and open, or done within the last day (their last report).
    const since = new Date(Date.now() - EXTERNAL_GRACE_MS);
    const mine = await em.find(
      TicketSchema,
      { assignee: personId, $or: [{ status: { $in: ["todo", "acknowledged", "in_progress", "blocked"] } }, { status: "done", updatedAt: { $gte: since } }] },
      { fields: ["id", "key", "case", "scope", "status"] },
    );
    switch (kind) {
      case "ticket":
        return mine.some((t) => t.id === id || t.key === id);
      case "case":
        return mine.some((t) => t.case?.id === id);
      case "conversation": {
        const cases = await em.find(CaseSchema, { conversation: id }, { fields: ["id"] });
        return cases.some((c) => mine.some((t) => t.case?.id === c.id));
      }
      case "attachment": {
        const a = await em.findOne(AttachmentSchema, { id, ownerKind: "message" }, { fields: ["id", "ownerId"] });
        const m = a ? await em.findOne(MessageSchema, { id: a.ownerId, audience: "everyone" }, { fields: ["id", "conversation"] }) : null;
        return !!m && (await this.externalVisible(personId, "conversation", m.conversation.id));
      }
      case "reservation":
        return mine.some((t) => t.scope.kind === "reservation" && t.scope.reservationId === id);
      case "unit": {
        const u = await em.findOne(UnitSchema, { $or: [{ id }, { idReference: id.toUpperCase() }] }, { fields: ["id"] });
        return !!u && mine.some((t) => t.status !== "done" && scopeUnitIds(t.scope).includes(u.id));
      }
      default:
        return false;
    }
  }

  /** Whether an id is a colleague on file: only they are staff (the guard's 401 otherwise). */
  async isColleague(personId: string): Promise<boolean> {
    return (await this.people()).staff.has(personId);
  }

  /** The room's manager when it is a partner's (Fixie in a room answers within it), else null. */
  async roomPartner(conversationId: string): Promise<Partner> {
    const m = (await this.managersOf("conversation", [conversationId])).get(conversationId);
    return m && (await this.people()).partners.has(m) ? [m] : null;
  }

  /** Whether `partner` (null: the platform) may see this `kind` by id. Missing is not visible either. */
  async visible(partner: Partner, kind: Owned, id: string): Promise<boolean> {
    if (!partner) return true;
    if (kind === "proposal") {
      // A proposal is the platform's, written from cases of any manager: theirs when one of its cases is.
      const row = await this.em.fork().findOne(PlaybookProposalSchema, id, { fields: ["id", "caseIds"] });
      const managers = await this.managersOf("case", row?.caseIds ?? []);
      return [...managers.values()].some((m) => inside(partner, m));
    }
    // A building's shared floor is every manager's with an apartment in that building.
    if (kind === "floor" || kind === "marker") return (await this.floorManagers(kind, id)).some((m) => inside(partner, m));
    return inside(partner, (await this.managersOf(kind, [id])).get(id));
  }

  /** The managers a floor (or a marker on it) belongs to: its apartment's, or those of every apartment in its building. */
  async floorManagers(kind: "floor" | "marker", id: string): Promise<string[]> {
    const em = this.em.fork();
    const floorId = kind === "marker" ? (await em.findOne(PlanMarkerSchema, id, { fields: ["id", "floor"] }))?.floor.id : id;
    const floor = floorId ? await em.findOne(FloorPlanSchema, floorId, { fields: ["id", "unit", "building"] }) : null;
    if (!floor) return [];
    const units = await em.find(UnitSchema, floor.unit ? { id: floor.unit.id } : { building: floor.building!.id }, { fields: ["id", "manager"] });
    return [...new Set(units.map((u) => u.manager.id))];
  }

  /** 404 with the body of a missing one, unless `partner` may see it. */
  async check(partner: Partner, kind: Owned, id: string, label = LABEL[kind]): Promise<void> {
    if (!(await this.visible(partner, kind, id))) throw new NotFoundException(`No ${label} ${id}`);
  }

  /** `?manager=` as a partner's person may ask it: their own, whatever was asked, or nothing for someone else's. */
  narrow(partner: Partner, asked: string | undefined): string | undefined {
    if (!partner) return asked;
    // A person of two partners names one (the console sends its persona's); without one, the first.
    if (!asked) return partner[0];
    return partner.includes(asked) ? asked : NO_MANAGER;
  }

  /** What of `items` a partner's person may see (proposals: with only their cases as evidence). */
  async keep<T>(partner: Partner, kind: Kept, items: T[]): Promise<T[]> {
    if (!partner) return items;
    const of = (x: T) => x as unknown as { id: string; caseIds?: string[]; headline?: string };
    if (kind === "manager") return items.filter((x) => inside(partner, of(x).id));
    if (kind === "proposal") {
      const managers = await this.managersOf("case", [...new Set(items.flatMap((x) => of(x).caseIds ?? []))]);
      return items.flatMap((x) => {
        const caseIds = (of(x).caseIds ?? []).filter((id) => inside(partner, managers.get(id)));
        // `finding` and the headline's count are written from every manager's cases: a partner reads only how many are theirs.
        const headline = of(x).headline?.replace(/^\d+ guests\b/, `${caseIds.length} of your guests`);
        return caseIds.length ? [{ ...x, caseIds, ...(headline !== undefined ? { headline } : {}), finding: `Seen in ${caseIds.length === 1 ? "one" : caseIds.length} of your cases.` }] : [];
      });
    }
    const managers = await this.managersOf(kind, items.map((x) => of(x).id));
    return items.filter((x) => inside(partner, managers.get(of(x).id)));
  }

  /** Whether a domain event may reach a partner's person on /stream/ops (about their manager, or the platform's playbooks). */
  async eventVisible(partner: Partner, e: DomainEvent, seen: Map<string, string | undefined> = new Seen(), external?: string): Promise<boolean> {
    if (external) {
      if (!externalEvent(e)) return false;
      const ref = eventRef(e);
      return !!ref && (ref.kind === "ticket" || ref.kind === "case" || ref.kind === "conversation") && (await this.externalVisible(external, ref.kind, ref.id));
    }
    if (!partner) return true;
    const ref = eventRef(e);
    // Allowed by list: what cannot be put to a manager goes nowhere, unless it is the platform's.
    if (!ref) return PLATFORM_EVENTS.has(e.type);
    const key = `${ref.kind}:${ref.id}`;
    if (!seen.has(key)) seen.set(key, (await this.managersOf(ref.kind, [ref.id])).get(ref.id));
    return inside(partner, seen.get(key));
  }

  /** An apartment's manager by its code (BER-MIT-101), for lookups by code. */
  async unitManagerByCode(code: string): Promise<string | undefined> {
    return (await this.em.fork().findOne(UnitSchema, { idReference: code.toUpperCase() }, { fields: ["id", "manager"] }))?.manager.id;
  }

  /** id → the manager of the apartment it belongs to (absent: not found). */
  async managersOf(kind: Exclude<Owned, "proposal">, ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!ids.length) return out;
    const em = this.em.fork();
    const via = async (to: Exclude<Owned, "proposal">, pairs: [string, string | null | undefined][]) => {
      const m = await this.managersOf(to, [...new Set(pairs.flatMap(([, v]) => (v ? [v] : [])))]);
      for (const [id, v] of pairs) if (v && m.has(v)) out.set(id, m.get(v)!);
      return out;
    };
    switch (kind) {
      case "unit": {
        // By id or listing reference (LST-7304): the apartment routes address it by its reference.
        const codes = ids.map((x) => x.toUpperCase());
        for (const u of await em.find(UnitSchema, { $or: [{ id: { $in: ids } }, { idReference: { $in: codes } }] }, { fields: ["id", "idReference", "manager"] })) {
          out.set(u.id, u.manager.id);
          for (const x of ids) if (x.toUpperCase() === u.idReference) out.set(x, u.manager.id);
        }
        return out;
      }
      case "reservation":
        return via("unit", (await em.find(ReservationSchema, { id: { $in: ids } }, { fields: ["id", "unit"] })).map((r) => [r.id, r.unit.id]));
      case "case":
        return via("unit", (await em.find(CaseSchema, { id: { $in: ids } }, { fields: ["id", "unit"] })).map((c) => [c.id, c.unit.id]));
      case "conversation": {
        const convs = await em.find(ConversationSchema, { id: { $in: ids } }, { fields: ["id", "reservation"] });
        await via("reservation", convs.map((c) => [c.id, c.reservation?.id]));
        // A team case's conversation has no stay: it belongs to its case's apartment.
        const team = convs.filter((c) => !c.reservation).map((c) => c.id);
        if (team.length) await via("unit", (await em.find(CaseSchema, { conversation: { $in: team } }, { fields: ["id", "conversation", "unit"] })).map((c) => [c.conversation.id, c.unit.id]));
        return out;
      }
      case "ticket": {
        // By id or key (SF-123); like JobView's place, the first apartment of its scope.
        const rows = await em.find(TicketSchema, { $or: [{ id: { $in: ids } }, { key: { $in: ids } }] }, { fields: ["id", "key", "scope"] });
        return via("unit", rows.flatMap((t) => [[t.id, scopeUnitIds(t.scope)[0]] as [string, string | undefined], [t.key, scopeUnitIds(t.scope)[0]] as [string, string | undefined]]));
      }
      case "suggestion":
        return via("case", (await em.find(SuggestionSchema, { id: { $in: ids } }, { fields: ["id", "case"] })).map((s) => [s.id, s.case.id]));
      case "file":
        // An apartment's file, any version: it belongs to its apartment.
        return via("unit", (await em.find(ApartmentFileSchema, { id: { $in: ids } }, { fields: ["id", "unit"] })).map((f) => [f.id, f.unit.id]));
      case "attachment": {
        // A message's file belongs to that message's conversation, private ones included: `photo()` and the caller check the reader.
        // An apartment's file belongs to its apartment, through its `apartment_file` row (any version).
        // Other owner kinds add their branch here: one lookup per kind, so every attachment route is scoped the same way.
        const files = await em.find(AttachmentSchema, { id: { $in: ids } }, { fields: ["id", "ownerKind", "ownerId"] });
        const ofKind = (k: string) => files.filter((a) => a.ownerKind === k);
        const msgs = await em.find(MessageSchema, { id: { $in: ofKind("message").map((a) => a.ownerId) } }, { fields: ["id", "conversation"], filters: { notPrivate: false } });
        const conv = new Map(msgs.map((m) => [m.id, m.conversation.id]));
        await via("conversation", ofKind("message").flatMap((a) => (conv.has(a.ownerId) ? [[a.id, conv.get(a.ownerId)!] as [string, string]] : [])));
        const docs = await em.find(ApartmentFileSchema, { id: { $in: ofKind("apartment_file").map((a) => a.ownerId) } }, { fields: ["id", "unit"] });
        const unit = new Map(docs.map((f) => [f.id, f.unit.id]));
        await via("unit", ofKind("apartment_file").flatMap((a) => (unit.has(a.ownerId) ? [[a.id, unit.get(a.ownerId)!] as [string, string]] : [])));
        // A floor's tracing underlay belongs to its floor; a marker's photo to its marker.
        await via("floor", ofKind("floor_underlay").map((a) => [a.id, a.ownerId]));
        return via("marker", ofKind("marker_photo").map((a) => [a.id, a.ownerId]));
      }
      case "floor": {
        // An apartment's floor is its apartment's. A building's shared floor resolves here to one of its
        // apartments (for lists and events); `visible` checks every manager with an apartment there.
        const floors = await em.find(FloorPlanSchema, { id: { $in: ids } }, { fields: ["id", "unit", "building"] });
        await via("unit", floors.filter((f) => f.unit).map((f) => [f.id, f.unit!.id]));
        const shared = floors.filter((f) => f.building);
        if (!shared.length) return out;
        const units = await em.find(UnitSchema, { building: { $in: shared.map((f) => f.building!.id) } }, { fields: ["id", "building"], orderBy: { id: "asc" } });
        const first = new Map<string, string>();
        for (const u of units) if (!first.has(u.building.id)) first.set(u.building.id, u.id);
        return via("unit", shared.map((f) => [f.id, first.get(f.building!.id)]));
      }
      case "marker":
        return via("floor", (await em.find(PlanMarkerSchema, { id: { $in: ids } }, { fields: ["id", "floor"] })).map((m) => [m.id, m.floor.id]));
    }
  }
}

/** The one thing an event is about, for /stream/ops (null: the platform's, e.g. a playbook published). */
export function eventRef(e: DomainEvent): { kind: Exclude<Owned, "proposal">; id: string } | null {
  const x = e as Partial<Record<"ticketId" | "caseId" | "conversationId" | "reservationId" | "suggestionId" | "unitId", string | null>>;
  if (x.ticketId) return { kind: "ticket", id: x.ticketId };
  if (x.caseId) return { kind: "case", id: x.caseId };
  if (x.conversationId) return { kind: "conversation", id: x.conversationId };
  if (x.suggestionId) return { kind: "suggestion", id: x.suggestionId };
  if (x.reservationId) return { kind: "reservation", id: x.reservationId };
  if (x.unitId) return { kind: "unit", id: x.unitId };
  return null;
}

const rulesOf = (reflector: Reflector, ctx: ExecutionContext): Rule[] => reflector.get<Rule[]>(ACCESS, ctx.getHandler()) ?? [];

/** Checks every id a route addresses, and narrows `?manager=`, for a partner's person. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== "http") return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const rules = rulesOf(this.reflector, ctx);
    // Default deny: every route is the team's unless it says it is the guest app's, the
    // owner portal's or public. A request without headers is never staff, and never the system.
    const caller = callerOf(req);
    if (caller !== "staff") {
      if (!rules.some((r) => OPEN_TO[caller].includes(r.how))) throw new UnauthorizedException(caller === "owner" ? "Owners cannot do this" : "Sign in as a colleague to do this");
      if (caller === "anyone") {
        const header = req.header("x-guest-token");
        const claims = header ? verifyGuestToken(header, "session") : verifyGuestToken(typeof req.query.gt === "string" ? req.query.gt : undefined, "url");
        for (const r of rules)
          if (r.how === "guest" && r.conversation && claims?.conversationId !== r.conversation(req)) throw new UnauthorizedException("Open the guest app again: this guest session has ended");
      }
      return true;
    }
    const staffId = staffIdOf(req)!;
    // A staff id nobody has is not a colleague: `x-staff-id: x` sees nothing.
    if (!(await this.access.isColleague(staffId))) throw new UnauthorizedException("Sign in as a colleague to do this");
    if (await this.access.isExternal(staffId)) {
      if (!rules.some((r) => r.how === "external")) throw new NotFoundException(`Cannot ${req.method} ${req.path}`);
      for (const r of rules) {
        if (r.how !== "owns") continue;
        const value = r.pick(req);
        if (value === undefined || value === null) continue;
        for (const id of Array.isArray(value) ? value : [value])
          if (typeof id !== "string" || !(await this.access.externalVisible(staffId, r.kind, id))) throw new NotFoundException(`No ${r.label ?? LABEL[r.kind]} ${String(id)}`);
      }
      return true;
    }
    const partner = await this.access.partnerOf(staffId);
    if (!partner) return true;
    // A route that says nothing, or the platform's own action, is not there for a partner's person.
    if (!rules.length || rules.some((r) => r.how === "platform")) throw new NotFoundException(`Cannot ${req.method} ${req.path}`);
    for (const r of rules) {
      if (r.how === "owns") {
        const value = r.pick(req);
        if (value === undefined || value === null) continue;
        const ids = Array.isArray(value) ? value : [value];
        const bad = ids.find((id) => typeof id !== "string" || !id);
        if (bad !== undefined) throw new NotFoundException(`No ${r.label ?? LABEL[r.kind]} ${String(bad)}`);
        for (const id of ids as string[]) await this.access.check(partner, r.kind, id, r.label);
      } else if (r.how === "manager") {
        const asked = typeof req.query.manager === "string" ? req.query.manager : undefined;
        // Express 5's req.query is a getter: the narrowed copy shadows it for this request.
        Object.defineProperty(req, "query", { value: { ...req.query, manager: this.access.narrow(partner, asked) }, configurable: true, enumerable: true });
      }
    }
    return true;
  }
}

/** Filters what a route returns (`Access.keep`) for a partner's person. */
@Injectable()
export class AccessInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const keep = rulesOf(this.reflector, ctx).find((r): r is Extract<Rule, { how: "keep" }> => r.how === "keep");
    if (!keep || ctx.getType() !== "http") return next.handle();
    const req = ctx.switchToHttp().getRequest<Request>();
    return from(this.access.partnerOf(staffIdOf(req))).pipe(
      mergeMap((partner) =>
        next.handle().pipe(
          mergeMap(async (body) => {
            if (!partner) return body;
            const at = keep.path ? dig(body, keep.path) : body;
            const list = Array.isArray(at) ? at : [at];
            const kept = await this.access.keep(partner, keep.kind, list);
            const value = Array.isArray(at) ? kept : (kept[0] ?? null);
            if (!Array.isArray(at) && !value) throw new NotFoundException(`No ${keep.kind} ${req.params.id ?? ""}`.trim());
            return keep.path ? { ...(body as object), [keep.path]: value } : value;
          }),
        ),
      ),
    );
  }
}

/** One place for the rule: the service for handlers that scope themselves, the guard and the filter for every route. */
@Global()
@Module({
  providers: [AccessService, DecidersService, { provide: APP_GUARD, useClass: AccessGuard }, { provide: APP_INTERCEPTOR, useClass: AccessInterceptor }],
  exports: [AccessService, DecidersService],
})
export class AccessModule {}
