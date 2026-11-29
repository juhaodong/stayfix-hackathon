import { EntityManager } from "@mikro-orm/postgresql";
import { turnOptions } from "../agents/turn-options.js";
import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { DispatcherProposals } from "@stayfix/agents";
import { FIXIE_MEMBER, OPEN_TICKET_STATUSES, SuggestedChange, type Actor, type DomainEvent, type Ticket } from "@stayfix/contracts";
import { playbookFor } from "@stayfix/playbook";
import { AgentsService } from "../agents/agents.service.js";
import { nowText } from "../agents/local-times.js";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { CasesService } from "../domain/cases.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DEMO_RESET, DOMAIN_EVENT } from "../domain/event-bus.js";
import { timeZoneOf } from "../domain/time.js";
import { RelocationService } from "../domain/relocation.service.js";
import { ACCEPTED_PREFIX, SuggestionsService, withdrawalScope } from "../domain/suggestions.service.js";
import { TicketsService } from "../domain/tickets.service.js";
import { everySecretOf } from "../domain/access-codes.js";
import { maskNames } from "../domain/privacy.js";
import { DecisionSchema, EventSchema, ReservationSchema } from "../entities/index.js";
import { withoutAccess } from "../read/assistant-facts.service.js";
import { ApartmentsService } from "../read/apartments.service.js";
import { env } from "../env.js";
import { DISPATCHER } from "../reactions/dispatcher.reaction.js";
import { colleagueReason, type ReasonContext } from "./reason.js";

const DEBOUNCE_MS = 4_000;

/** Where a refund stands, as the brief says it. */
const refundState = (d: { status: string; outcome?: string | null }) => (d.status === "open" ? "waiting to be decided" : d.status === "withdrawn" ? "taken back" : d.outcome === "approved" ? "approved" : "declined");
const isDispatcher = (a: Actor) => a.type === "agent" && a.agentId === "dispatcher";

const SYSTEM: Actor = { type: "system" };

/** The events worth a second look by the model: new facts the playbook rules can't read. */
async function caseToLookAt(e: DomainEvent, cases: CasesService): Promise<string | null> {
  switch (e.type) {
    case "ticket.status_changed":
      // Into or out of blocked, a job done or cancelled: the old suggestions were withdrawn, look again.
      return e.to === "blocked" || e.from === "blocked" || e.to === "done" || e.to === "cancelled" ? e.caseId : null;
    case "ticket.comment":
      // Accepting a suggestion leaves its reason as a comment: that's not news.
      return e.text.startsWith(ACCEPTED_PREFIX) ? null : e.caseId;
    case "ticket.eta_set":
    // The time given passed with the work not started: worth a look (a new time, someone else, a move).
    case "ticket.eta_missed":
    case "ticket.sla_breached":
    case "decision.requested":
      return e.caseId;
    case "decision.decided":
      return e.caseId; // a "no" needs a plan B; a "yes" makes the old suggestions moot
    case "reservation.relocated":
      // A new situation: the apartment's work without a guest waiting there, and the guest in the new one.
      return e.caseId;
    case "case.severity_changed":
      return e.caseId;
    case "message.received": {
      if (e.role !== "guest" || e.internal) return null;
      const c = await cases.openCaseOf(e.conversationId);
      // Before escalation the concierge is still handling it.
      return c && (c.status === "escalated" || c.status === "in_progress") ? c.id : null;
    }
    default:
      return null;
  }
}

/**
 * After the rules (DispatcherReaction), the dispatcher agent reads a brief of the case and
 * proposes changes the rules don't cover. Proposals are stored as pending suggestions
 * (SuggestionsService); people accept or dismiss them on the board. Runs per case, debounced,
 * one at a time, and only with a model.
 */
@Injectable()
export class DispatcherAgentService implements OnModuleDestroy {
  private readonly log = new Logger(DispatcherAgentService.name);
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Map<string, Promise<unknown>>();
  /** Off under tests (they call run() directly); on otherwise when a model is configured. */
  autoRun = !env.test;

  constructor(
    private readonly em: EntityManager,
    private readonly agents: AgentsService,
    private readonly cases: CasesService,
    private readonly conversations: ConversationsService,
    private readonly tickets: TicketsService,
    private readonly workflow: CaseWorkflowService,
    private readonly suggestions: SuggestionsService,
    private readonly relocation: RelocationService,
    private readonly apartments: ApartmentsService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    try {
      if (e.type === "case.status_changed" && (e.to === "resolved" || e.to === "closed")) {
        // Closed by moving the guest: the move withdrew what was about the guest waiting there
        // (withdrawalScope); what is about the apartment's work stays while that work is open.
        if (!(await this.suggestions.openAfterMove(e.caseId))) await this.suggestions.expireForCase(e.caseId, DISPATCHER);
        return;
      }
      // The facts the pending suggestions were written from changed: withdraw every one written
      // before this moment first (rules or model, the same), then the agent looks again (below).
      // The whole case, or only what is about one job (an assignment, a time): withdrawalScope.
      const scope = withdrawalScope(e);
      const changed = scope?.caseId ?? null;
      const withdrawn = scope ? await this.suggestions.withdrawBefore(scope.caseId, new Date(e.at), SYSTEM, scope) : 0;
      if (!this.autoRun || !this.agents.hasModel) return;
      // Whatever withdrew suggestions, whoever caused it (the dispatcher's own rules, a move accepted
      // from a suggestion): the case is looked at again from the facts as they are now.
      if (changed && withdrawn > 0) return this.schedule(changed);
      if (isDispatcher(e.actor)) return;
      const caseId = await caseToLookAt(e, this.cases);
      if (caseId) this.schedule(caseId);
    } catch (err) {
      this.log.warn(`dispatcher agent: ${(err as Error).message}`);
    }
  }

  /** The cases are gone after a demo reset: drop the runs waiting for them. */
  @OnEvent(DEMO_RESET)
  onReset() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  /** Debounced look at a case (exposed for tests: which cases wait for one). */
  get scheduled(): string[] {
    return [...this.timers.keys()];
  }

  private schedule(caseId: string) {
    clearTimeout(this.timers.get(caseId));
    this.timers.set(
      caseId,
      setTimeout(() => {
        this.timers.delete(caseId);
        void this.run(caseId).catch((err) => this.log.warn(`dispatcher agent failed for ${caseId}: ${String(err).slice(0, 200)}`));
      }, DEBOUNCE_MS),
    );
  }

  /** Run once for a case (queued behind a run already going). Returns how many suggestions were stored. */
  run(caseId: string, trigger?: string): Promise<number> {
    const prev = this.running.get(caseId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(() => this.runNow(caseId, trigger));
    this.running.set(caseId, next);
    void next.finally(() => this.running.get(caseId) === next && this.running.delete(caseId)).catch(() => undefined);
    return next;
  }

  private async runNow(caseId: string, trigger?: string): Promise<number> {
    const c = await this.cases.get(caseId);
    // Read once per run: a case closed by moving the guest is still about the apartment's work.
    const moved = (c.status === "resolved" || c.status === "closed") && (await this.suggestions.openAfterMove(caseId));
    if ((c.status === "resolved" || c.status === "closed") && !moved) return 0;
    // One read of the case: the brief the model gets, and what its reasons may name.
    const readAt = new Date();
    const { brief, names } = await this.briefOf(caseId, trigger, moved);
    const out = await this.agents.mastra.getAgent("dispatcher").generate([{ role: "user", content: brief }], {
      structuredOutput: { schema: DispatcherProposals },
      ...turnOptions(),
      abortSignal: AbortSignal.timeout(60_000),
    });
    const { suggestions } = DispatcherProposals.parse(out.object);
    // The reason is a colleague's line: jobs by title, no ticket keys or booking codes.
    // Keys map to the tickets the brief listed: the case's and the apartment's other open ones.
    let stored = 0;
    for (const s of suggestions) {
      const change = toChange(s);
      if (!change) continue;
      const reason = colleagueReason(s.reason, names);
      if (!reason) {
        this.log.warn(`case ${caseId}: dropped a ${change.kind} suggestion whose reason was empty once tidied (“${s.reason.slice(0, 120)}”)`);
        continue;
      }
      if (await this.suggestions.propose(caseId, change, reason, DISPATCHER, undefined, readAt, { openAfterMove: moved })) stored++;
    }
    // The facts changed while the model was thinking: nothing it wrote was stored (decided under the
    // case's lock in propose). Look again from the case as it is now.
    if (suggestions.length && !stored && (await this.suggestions.changedSince(caseId, readAt))) {
      this.log.log(`case ${caseId}: the case changed while the dispatcher read it, ${suggestions.length} suggestion(s) not stored`);
      if (this.autoRun) this.schedule(caseId);
    }
    if (suggestions.length) this.log.log(`case ${caseId}: ${stored}/${suggestions.length} suggestions stored`);
    return stored;
  }

  /** Everything the agent needs, as text. Staff-side: may include internal notes. No reservation codes: the reasons are read by colleagues. */
  async brief(caseId: string, trigger?: string): Promise<string> {
    const c = await this.cases.get(caseId);
    const moved = (c.status === "resolved" || c.status === "closed") && (await this.suggestions.openAfterMove(caseId));
    return (await this.briefOf(caseId, trigger, moved)).brief;
  }

  /** The brief, and from the same reads what a reason may name: the tickets it lists and whose the reservation codes are. */
  private async briefOf(caseId: string, trigger?: string, moved = false): Promise<{ brief: string; names: ReasonContext }> {
    const c = await this.cases.get(caseId);
    // A team case has no guest: the apartment's context without a stay. A case closed by moving the
    // guest is about the apartment it was in: the reservation lives elsewhere now, so its
    // context would describe the new apartment.
    const ctx = c.reservationId && !moved ? await this.workflow.reservationContext(c.reservationId) : await this.workflow.unitContext(c.unitId);
    const own = await this.tickets.list({ caseId });
    const nearby = ctx.openTickets.filter((t) => t.caseId !== caseId);
    // A team case's room has only team-only lines: read them; a guest's room, what the guest saw.
    const messages = (await this.conversations.messages(c.conversationId, { includeInternal: !c.reservationId }))
      // Fixie's team-only lines about jobs say what the events say: left out like system lines.
      .filter((m) => m.role !== "system" && !(m.audience !== "everyone" && m.author?.id === FIXIE_MEMBER.id))
      .slice(-8);
    const em = this.em.fork();
    const stay = c.reservationId ? await em.findOne(ReservationSchema, c.reservationId, { fields: ["unit", "guest"] }) : null;
    const secrets = (await everySecretOf(em, [...new Set([c.unitId, ...(stay ? [stay.unit.id] : [])])])).filter((x) => x.length >= 4).sort((a, b) => b.length - a.length);
    const said = (text: string) => maskNames(withoutAccess(text, secrets), [stay?.guest.fullName]);
    const events = await em.find(EventSchema, { caseId }, { orderBy: { at: "desc" }, limit: 25 });
    const pending = await this.suggestions.list({ caseId });
    const withdrawn = pending.filter((s) => s.status === "stale");
    const proposed = pending.filter((s) => s.status !== "stale");
    const playbook = playbookFor(c.playbookId);
    // Nobody to move after a move.
    const free = moved ? [] : await this.relocation.options(caseId);
    const unit = await this.apartments.detail(ctx.unit.idReference);
    const refunds = await this.em.fork().find(DecisionSchema, { case: caseId, kind: "refund" }, { orderBy: { askedAt: "asc" } as const });

    // Everything in the apartment's local time, so the agent's reasons read right to staff there.
    const fmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timeZoneOf(ctx.unit.city) });
    const at = (iso: string) => fmt.format(new Date(iso));
    const ticketLine = (t: Ticket) =>
      `- ${t.key} [${t.team}] "${t.title}" status=${t.status} priority=${t.priority} scope=${t.scope.kind}` +
      `${t.eta ? ` eta=${at(t.eta)}` : ""}${t.dueAt ? ` due=${at(t.dueAt)}` : ""}${t.assignee ? ` assignee=${t.assignee}` : ""}` +
      `${t.costEstimateEur ? ` cost=€${t.costEstimateEur}` : ""}${t.ownerApproval ? ` owner_approval=${t.ownerApproval.status}` : ""}`;
    const eventLine = (row: (typeof events)[number]) => {
      const e = row.payload;
      const who = e.actor.type === "staff" ? e.actor.name : e.actor.type === "owner" ? `${e.actor.name} (owner)` : e.actor.type === "agent" ? e.actor.agentId : e.actor.type;
      const ticket = own.find((t) => t.id === row.ticketId)?.key ?? "";
      const detail =
        e.type === "ticket.comment" ? `: "${e.text}"` : "to" in e ? ` → ${typeof e.to === "string" ? e.to : "kind" in e.to ? e.to.kind : `${e.to.date} ${e.to.time}`}` : e.type === "ticket.eta_set" || e.type === "ticket.eta_missed" ? ` ${at(e.eta)}` : "";
      return `- ${at(e.at)} ${who} ${e.type} ${ticket}${detail}`;
    };

    // The time it is in the apartment's zone, as the brief's "Now:" says it: an aside stating it is dropped.
    const names: ReasonContext = { tickets: [...own, ...nearby], stayCode: ctx.reservation?.externalId ?? null, nextArrivalCode: ctx.nextArrival?.externalId ?? null, clock: { now: new Date(), timeZone: timeZoneOf(ctx.unit.city) } };
    const brief = [
      // Plain words, nothing a reason could copy as a clock aside; every time below is the apartment's.
      `Now: ${nowText(ctx.unit.city)}. Every time below is the apartment's. Do not write the current time in a reason.`,
      trigger ? `Latest: ${trigger}` : null,
      ``,
      `Case ${c.id}: ${c.summary} (playbook ${playbook.id}, severity ${c.severity}, status ${c.status})`,
      `Apartment ${ctx.unit.idReference} in ${ctx.building.name}, ${ctx.building.city}`,
      ctx.reservation
        ? `The guest in house: ${ctx.reservation.guest.composition.numberOfGuests} guests, checks out ${at(ctx.reservation.checkOutAt)}`
        : moved
          ? `The guest was moved to another apartment: nobody stays in this one now. The work left here is for the next guests.`
          : `No guest: a team found this problem (team case)`,
      `Next arrival: ${ctx.nextArrival ? `the next guests check in ${at(ctx.nextArrival.checkInAt)}` : "none soon"}`,
      `Managed by ${unit.manager.name} (${unit.manager.kind === "first_party" ? "Arbio itself" : "a partner property manager with its own teams"})`,
      `Owner: ${unit.owner.name}; repairs above €${unit.owner.approvalLimitEur} need their OK`,
      moved ? null : `Free apartments for this guest for the rest of the stay: ${free.length ? free.map((o) => `${o.code} (${o.bedrooms}-bedroom, ${o.address}${o.sameBuilding ? ", same building" : ""}${o.openIssues ? `, ${o.openIssues} open issue(s)` : ""})`).join("; ") : "none"}`,
      ``,
      `Tickets of this case:`,
      ...(own.length ? own.map(ticketLine) : ["- none"]),
      `Other open tickets touching the apartment:`,
      ...(nearby.length ? nearby.map(ticketLine) : ["- none"]),
      ``,
      `Refunds of this case (a refund is decided by a person, never a ticket):`,
      ...(refunds.length ? refunds.map((d) => `- ${d.title}: ${refundState(d)}${d.decidedAt ? ` at ${at(d.decidedAt.toISOString())}` : ""}. ${d.reason}`) : ["- none"]),
      ``,
      `Conversation (latest last):`,
      ...messages.map((m) => `- ${m.role}: ${said(m.text).replace(/\s+/g, " ").slice(0, 300)}${m.attachments.length ? ` [sent ${m.attachments.length} photo(s)]` : ""}`),
      ``,
      `Events on this case (latest first):`,
      ...events.map(eventLine),
      ``,
      `Changes already proposed (pending, accepted, or dismissed by a person):`,
      ...(proposed.length ? proposed.map((s) => `- ${s.status}: ${JSON.stringify(s.change)} (${s.reason})`) : ["- none"]),
      `Withdrawn by the system because the facts changed (not a "no": propose one again if it still holds now):`,
      ...(withdrawn.length ? withdrawn.map((s) => `- ${JSON.stringify(s.change)} (${s.reason})`) : ["- none"]),
      ``,
      `Staff tips from the playbook: ${playbook.staffTips.join(" | ") || "none"}`,
      `Open statuses: ${OPEN_TICKET_STATUSES.join(", ")}`,
    ]
      .filter((l) => l !== null)
      .join("\n");
    return { brief, names };
  }

  /** Shutdown: the waiting looks are dropped and no new one is scheduled. */
  onModuleDestroy() {
    this.autoRun = false;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}

/** The agent's flat proposal → a checked SuggestedChange, or null if it's incomplete. */
function toChange(s: DispatcherProposals["suggestions"][number]): SuggestedChange | null {
  // No priority change: the schema does not offer it.
  const raw =
    s.kind === "status"
      ? { kind: s.kind, ticketKey: s.ticketKey, to: s.status }
      : s.kind === "widen"
        ? { kind: s.kind, ticketKey: s.ticketKey, to: s.widenTo }
        : s.kind === "relocate"
          ? { kind: s.kind, unitCode: s.unitCode }
          : { kind: s.kind, title: s.title, description: s.description ?? "", team: s.team, priority: s.priority ?? "p2", scope: s.scope ?? "unit" };
  const parsed = SuggestedChange.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
