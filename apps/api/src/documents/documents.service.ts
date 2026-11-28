import { staysNow } from "../domain/stays.js";
import { LockMode, UniqueConstraintViolationException } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, UnprocessableEntityException } from "@nestjs/common";
import { EventEmitter2, OnEvent } from "@nestjs/event-emitter";
import type * as C from "@stayfix/contracts";
import { REFUND_TERMS } from "@stayfix/contracts";
import { dateLong, euro, euroInText, firstName, time } from "@stayfix/documents";
import { CasesService, DOCUMENT_REQUEST } from "../domain/cases.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT, makeEvent } from "../domain/event-bus.js";
import { newId } from "../domain/ids.js";
import { allTexts, privacyProblems } from "../domain/privacy.js";
import { HANDOVER_STEP } from "../domain/case-workflow.service.js";
import { EventBus, type Uow } from "../domain/event-bus.js";
import { refundAskOpenSince } from "../domain/refund-ask.js";
import { TicketsService } from "../domain/tickets.service.js";
import { CaseSchema, ConversationSchema, DecisionSchema, EventSchema, ReservationChargeSchema, ReservationSchema, TicketSchema } from "../entities/index.js";
import { answerDecision, askDecision, REFUND_DECISION_MINUTES, withdrawDecision } from "../domain/decisions.js";
import { actorStaffId } from "../domain/people.js";
import { DecidersService } from "../http/deciders.js";
import { DocumentSchema, type DocumentRow } from "./document.entity.js";
import { claimAmountCents, KINDS, MissingFact, payRefundStep, refundAsk, refundFacts, REQUESTABLE, suggestedRefundEur, type DocState, type Rendered, type Siblings } from "./kinds.js";
import { guestNamesOf, inHouseInBuilding, loadCase, loadStay, type CaseRecord } from "./record.js";

/** Fixie writes the documents the rules ask for. */
export const FIXIE: C.Actor = { type: "agent", agentId: "fixie" };
const FIXIE_MEMBER: C.RoomMember = { id: "fixie", name: "Fixie" };

/** The events after which a case's documents may have to change. Never `document.changed`. */
const TRIGGERS = new Set<C.DomainEventType>([
  "ticket.created",
  "ticket.status_changed",
  "ticket.assigned",
  "ticket.scope_changed",
  "ticket.eta_set",
  // A due time moved by the dispatcher's rule: the repair order says "fix by" from it.
  "ticket.due_set",
  "ticket.cost_estimated",
  "decision.requested",
  "decision.decided",
  "case.status_changed",
  "reservation.relocated",
]);

export function caseToWrite(e: C.DomainEvent): string | null {
  if (!TRIGGERS.has(e.type)) return null;
  return "caseId" in e && typeof e.caseId === "string" ? e.caseId : null;
}

/** Never rewritten: a change afterwards is a new document. */
export const FINAL: C.DocumentStatus[] = ["sent", "signed", "accepted", "filed", "declined"];
/** Still moving: the rules may rewrite it, a person may decide on it. */
export const LIVE: C.DocumentStatus[] = ["planned", "draft", "needs_ok", "waiting_lead", "waiting_signature"];

/** In the case's list: what needs an OK first (a person's or a lead's), then what waits for a signature, then the rest. */
const RANK: Partial<Record<C.DocumentStatus, number>> = { needs_ok: 0, waiting_lead: 0, waiting_signature: 1 };

/** Days a sent refund takes to reach the guest (the manager's terms on the paper): the job to pay it is due then. */
const REFUND_WORKING_DAYS = REFUND_TERMS.workingDays;

/** `days` working days after `from` (Monday to Friday), at the same time of day. */
export function addWorkingDays(from: Date, days: number): Date {
  const d = new Date(from);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
}

const isoOrNull = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * A refund's ask to a lead and its answer, read from the paper's decision: who asked,
 * why and on which facts, the lead who approved or declined, and a decline's note.
 */
export function askOf(d: DocumentRow): { askedBy: C.Actor | null; leadBy: C.Actor | null; leadNote: string | null; askReason: string | null; askFacts: string | null } {
  const x = d.decision;
  if (!x) return { askedBy: null, leadBy: null, leadNote: null, askReason: null, askFacts: null };
  return {
    askedBy: x.askedBy,
    leadBy: x.status === "decided" ? (x.decidedBy ?? null) : null,
    leadNote: x.outcome === "declined" ? (x.note ?? null) : null,
    askReason: x.reason,
    askFacts: x.facts ?? null,
  };
}

export function toDocumentDto(d: DocumentRow): C.Document {
  return {
    id: d.id,
    decisionId: d.decision?.id ?? null,
    caseId: d.case?.id ?? null,
    unitId: d.unit?.id ?? null,
    kind: d.kind,
    status: d.status,
    audience: d.audience,
    title: d.title,
    line: d.line,
    body: d.body,
    createdBy: d.createdBy,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    sentAt: isoOrNull(d.sentAt),
    signedAt: isoOrNull(d.signedAt),
    decidedBy: d.decidedBy ?? null,
    remindedAt: isoOrNull(d.remindedAt),
    waitingSince: isoOrNull(d.waitingSince),
    ref: d.ref ?? null,
    amountCents: d.amountCents ?? null,
    ...askOf(d),
    waitingFor: d.waitingFor ?? null,
    undelivered: !!d.undelivered,
  };
}

export function toDocumentSummary(d: DocumentRow): C.DocumentSummary {
  const { body: _body, ...summary } = toDocumentDto(d);
  return summary;
}

/** JSON with sorted keys: Postgres' jsonb does not keep the order we wrote. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

type Fields = Pick<DocumentRow, "status" | "title" | "line" | "body" | "sentAt" | "signedAt" | "ref">;
const stored = (d: Fields) => canonical([d.status, d.title, d.line, d.body, isoOrNull(d.sentAt), isoOrNull(d.signedAt), d.ref]);
/** What the console's list shows: only a change here is announced. */
const shown = (d: Pick<DocumentRow, "status" | "title" | "line">) => canonical([d.status, d.title, d.line]);

/** How a case's papers list when they share a time (written in one sync): not the order the rules run in. */
const ORDER: C.DocumentKind[] = [
  "repair_order",
  "cost_approval",
  "supplier_order",
  "warranty_claim",
  "insurance_notice",
  "building_notice",
  "apartment_change",
  "compensation",
  "stay_confirmation",
  "landlord_confirmation",
  "incident_report",
  "case_file",
];
function listOrder(a: DocumentRow, b: DocumentRow) {
  const ra = RANK[a.status] ?? 2;
  const rb = RANK[b.status] ?? 2;
  return ra - rb || a.createdAt.getTime() - b.createdAt.getTime() || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.serial - b.serial;
}

/** The paper as plain text for the guest's chat: title, what it is about, the paragraphs and the facts. */
export function paperAsText(body: C.DocumentBody, date?: string): string {
  const lines = [`**${body.title}**`, `${body.about.name}${body.about.line ? ` · ${body.about.line}` : ""}`];
  for (const s of body.sections) {
    const head = "heading" in s && s.heading ? [`**${s.heading}**`] : [];
    switch (s.kind) {
      case "text":
        lines.push("", ...head, ...s.paragraphs);
        break;
      case "facts":
        lines.push("", ...head, ...s.rows.map((r) => `${r.label}: ${r.value}`));
        break;
      case "money":
        lines.push("", ...head, ...s.rows.map((r) => `${r.label}: ${euro(r.cents)}`));
        break;
      case "times":
        lines.push("", ...head, ...s.rows.map((r) => `${r.when}: ${r.text}`));
        break;
      case "note":
        lines.push("", ...head, ...s.lines);
        break;
      case "photos":
      case "signatures":
        break;
    }
  }
  // The guest's copy: who issued it and when; no ticket key, no internal paper number.
  lines.push("", date ? `${body.issuer} · ${date}` : body.issuer);
  return lines.join("\n");
}

/** What a request from the guest came to, for the concierge to say truthfully. */
export type GuestRequestOutcome = { doc: C.Document; outcome: "waiting" | "already_sent" | "asked_again" };

const SYSTEM: C.Actor = { type: "system" };
/** A timestamp anywhere in a string (signatures carry them): taken out before the check, the rest is still read. */
const ISO_ANYWHERE = /\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?/g;
/** Papers for someone outside the team. */
const OUTWARD: C.DocumentAudience[] = ["owner", "supplier", "insurer", "guest"];

/** A paper the system withdrew (its work is gone), not one a person said was not needed. */
const withdrawn = (d: DocumentRow) => d.status === "dismissed" && d.decidedBy?.type !== "staff";
/** " Mentions a guest by name and a phone number: read it before you send." */
function warning(problems: string[]): string {
  if (!problems.length) return "";
  const said = [...new Set(problems.map((p) => (p.startsWith("a guest's name") ? "a guest by name" : p)))];
  return ` Mentions ${said.join(" and ")}: read it before you send.`;
}

const sib = (d: DocumentRow) => ({ status: d.status, title: d.title, serial: d.serial, ref: d.ref });

const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Fixie writes a case's documents by rule after
 * the domain events that change them, and on request (a stay confirmation). Nothing leaves the team
 * without a person: only the repair order (to the team) and the case file (a record) are finished by
 * the system, and the cost approval mirrors the approval request the owner portal already shows.
 * Every other paper waits (needs_ok or draft) until a person sends it, and what is sent is exactly
 * the paper they read: if the record changed meanwhile, nothing is sent (409) and the paper is
 * written again for them to read.
 *
 * No loops: documents are written outside the event bus, so no listener sees a ticket or case change
 * from here; a document whose list entry changed is announced with one `document.changed`, which
 * nothing but the console reacts to. Re-entrant: every write is derived from the record as it is
 * now and compared with what is stored, so handling an event twice writes nothing the second time.
 * A final document is never rewritten; something new afterwards is the next one (CA-2). A waiting
 * paper whose work is gone is withdrawn by the system and comes back when its reason does. A waiting
 * paper for someone outside the team warns in its line when it mentions a guest by name, a phone
 * number or an email address. Writes for one case run one after another; a unique index on
 * (case, kind, serial) keeps the rest honest.
 */
/**
 * The person chose in the preview to send or to ask a lead, from the stay's refunds as they read them;
 * the stay's refunds changed since and the rule now says otherwise: nothing is written.
 */
function changedMeanwhile(sentCents: number, waitingCents: number): ConflictException {
  return new ConflictException({ statusCode: 409, message: `This stay's refunds changed meanwhile: ${euroInText(sentCents)} sent, ${euroInText(waitingCents)} waiting for a lead. Read it again.`, reread: true });
}

@Injectable()
export class DocumentsService {
  private readonly log = new Logger(DocumentsService.name);
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly em: EntityManager,
    private readonly emitter: EventEmitter2,
    private readonly conversations: ConversationsService,
    private readonly cases: CasesService,
    // Who may decide and the job that pays a sent refund. Absent in a bare test: no lead rule, no pay job.
    @Optional() private readonly deciders?: DecidersService,
    @Optional() private readonly tickets?: TicketsService,
    // The send of a refund and its job to pay are one unit of work.
    @Optional() private readonly bus?: EventBus,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: C.DomainEvent): Promise<void> {
    // A guest's new message (a photo) refreshes the papers that wait in their cases.
    if (e.type === "message.received" && e.role === "guest" && !e.internal) {
      try {
        const waiting = await this.em.fork().find(DocumentSchema, { case: { conversation: e.conversationId }, status: { $in: LIVE } }, { fields: ["case"] });
        for (const id of new Set(waiting.map((d) => d.case!.id))) await this.syncCase(id);
      } catch (err) {
        this.log.warn(`documents after a guest message in ${e.conversationId}: ${(err as Error).message}`);
      }
      return;
    }
    const caseId = caseToWrite(e);
    if (!caseId) return;
    try {
      await this.syncCase(caseId);
    } catch (err) {
      // Events are published after commit: whatever happens here, the command that sent it stands.
      this.log.warn(`documents for case ${caseId} (${e.type}): ${(err as Error).message}`);
    }
  }

  /** Write the case's documents as the rules want them now. Returns those that changed. */
  syncCase(caseId: string, now = new Date()): Promise<C.Document[]> {
    return this.serial(caseId, () => this.writeByRules(caseId, now));
  }

  /** A case's documents, in the order the console shows them. */
  async listForCase(caseId: string): Promise<C.DocumentSummary[]> {
    const em = this.em.fork();
    if (!(await em.findOne(CaseSchema, caseId))) throw new NotFoundException(`No case ${caseId}`);
    return this.forCases([caseId]);
  }

  /** CASE_DOCUMENTS: the documents of several cases, each case's in list order. */
  async forCases(caseIds: string[]): Promise<C.DocumentSummary[]> {
    if (!caseIds.length) return [];
    const rows = await this.em.fork().find(DocumentSchema, { case: { $in: caseIds } });
    return rows.sort(listOrder).map(toDocumentSummary);
  }

  /** CASE_DOCUMENTS: cases with a paper waiting for a person's OK, open or closed (the board keeps them in "needs you"). */
  async waitingCaseIds(): Promise<string[]> {
    const em = this.em.fork();
    // A paper that waits for an OK; a refund that waits for a lead or whose pay job a lead must look at
    //; a money request asked in the last weeks (the board decides whether it is still open).
    const [rows, lead, undecided] = await Promise.all([
      em.find(DocumentSchema, { status: "needs_ok", case: { $ne: null } }, { fields: ["case"] }),
      em.find(DocumentSchema, { kind: "compensation", waitingFor: { $ne: null }, case: { $ne: null } }, { fields: ["case"] }),
      this.undecidedRefundCaseIds(em),
    ]);
    return [...new Set([...rows.map((d) => d.case!.id), ...lead.map((d) => d.case!.id), ...undecided])];
  }

  /**
   * Cases whose money request nobody has decided, however old and whatever the case's status:
   * the last ask after the last decision (a refund sent, "No refund", "Not a refund request").
   */
  private async undecidedRefundCaseIds(em: EntityManager): Promise<string[]> {
    const events = await em.find(EventSchema, { type: { $in: ["case.refund_requested", "case.refund_settled"] } }, { fields: ["caseId", "type", "at"] });
    const caseIds = [...new Set(events.flatMap((e) => (e.caseId ? [e.caseId] : [])))];
    if (!caseIds.length) return [];
    const sent = await em.find(DocumentSchema, { case: { $in: caseIds }, kind: "compensation", status: "sent" }, { fields: ["case", "sentAt"] });
    return caseIds.filter((id) =>
      refundAskOpenSince([
        ...events.filter((e) => e.caseId === id).map((e) => ({ kind: e.type === "case.refund_requested" ? ("ask" as const) : ("decided" as const), at: e.at })),
        ...sent.filter((x) => x.case?.id === id && x.sentAt).map((x) => ({ kind: "decided" as const, at: x.sentAt! })),
      ]),
    );
  }

  /** An apartment's papers: what was written and not dismissed, newest first. */
  async listForUnit(unitId: string): Promise<C.DocumentSummary[]> {
    const rows = await this.em.fork().find(DocumentSchema, { unit: unitId, status: { $nin: ["planned", "dismissed"] } }, { orderBy: { updatedAt: "desc" } });
    return rows.map(toDocumentSummary);
  }

  /**
   * What the caller may do with these papers, for the console to offer only that: a refund's
   * limit and leads, and whether the caller is one. The api checks again when they act.
   */
  async forCaller<T extends C.DocumentSummary>(docs: T[], actor: C.Actor): Promise<T[]> {
    if (!this.deciders) return docs;
    const refunds = docs.filter((d) => d.kind === "compensation" && d.caseId);
    if (!refunds.length) return docs;
    const em = this.em.fork();
    const cases = await em.find(CaseSchema, { id: { $in: [...new Set(refunds.map((d) => d.caseId!))] } }, { populate: ["unit"] });
    const managerOf = new Map(cases.map((c) => [c.id, c.unit.manager.id]));
    // What each booking already has (sent and waiting for a lead): the limit is the stay's.
    const mine = await em.find(DocumentSchema, { id: { $in: refunds.map((d) => d.id) } }, { fields: ["id", "reservation", "serial"] });
    const serialOf = new Map(mine.map((x) => [x.id, x.serial]));
    const payJobs = await em.find(TicketSchema, { case: { $in: [...new Set(refunds.map((d) => d.caseId!))] }, playbookStep: { $like: "pay_refund:%" } }, { fields: ["id", "status", "playbookStep", "case"] });
    const bookingOf = new Map(mine.map((x) => [x.id, x.reservation?.id ?? null]));
    const bookings = [...new Set(mine.flatMap((x) => (x.reservation ? [x.reservation.id] : [])))];
    const counted = bookings.length ? await em.find(DocumentSchema, { reservation: { $in: bookings }, kind: "compensation", status: { $in: ["sent", "waiting_lead"] } }, { fields: ["id", "reservation", "amountCents"] }) : [];
    const alreadyFor = (id: string) => counted.filter((x) => x.reservation?.id === bookingOf.get(id) && x.id !== id).reduce((n, x) => n + (x.amountCents ?? 0), 0);
    const out: T[] = [];
    for (const d of docs) {
      const m = d.kind === "compensation" && d.caseId ? managerOf.get(d.caseId) : undefined;
      if (!m) {
        out.push(d);
        continue;
      }
      const lead = await this.deciders.isLead(actor, m);
      const leads = (await this.deciders.leadsOf(m)).map((l) => l.name);
      const pay = d.status === "sent" ? payJobs.find((t) => t.playbookStep === payRefundStep(serialOf.get(d.id) ?? -1) && t.case?.id === d.caseId) : undefined;
      out.push({
        ...d,
        decide: { you: d.status === "waiting_lead" ? lead : actor.type === "staff", limitCents: await this.deciders.refundLimitCents(m), alreadyCents: alreadyFor(d.id), lead, leads },
        payJob: pay ? { id: pay.id, status: pay.status } : null,
      });
    }
    return out;
  }

  async get(id: string): Promise<C.Document> {
    const d = await this.em.fork().findOne(DocumentSchema, id);
    if (!d) throw new NotFoundException(`No document ${id}`);
    return toDocumentDto(d);
  }

  /**
   * A person sends it (from needs_ok; a compensation from draft, with its amount), says it is not
   * needed (from needs_ok, planned, draft), or reminds the other side (waiting_signature). Anything
   * else is a conflict. Sending checks first that the paper still applies and can be written as it is
   * now; if not, nothing is sent.
   */
  async decide(id: string, input: C.DecideDocument, actor: C.Actor, now = new Date()): Promise<C.Document> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a person in the team decides on a document");
    const found = await this.em.fork().findOne(DocumentSchema, id);
    if (!found) throw new NotFoundException(`No document ${id}`);
    return this.serial(found.case?.id ?? id, async () => {
      const em = this.em.fork();
      const d = await em.findOneOrFail(DocumentSchema, id, { populate: ["unit"] });
      const rec = d.case ? await loadCase(em, d.case.id) : null;
      if (!rec) throw new ConflictException("This document has no case any more");
      const word = d.status.replace("_", " ");
      if (input.decision === "remind") {
        if (d.status !== "waiting_signature") throw new ConflictException(`Only a document waiting for a signature can be reminded; this one is ${word}`);
        d.remindedAt = now;
        const out = await this.render(em, KINDS[d.kind], rec, this.stateOf(d));
        Object.assign(d, { line: out.line });
        await em.flush();
        this.announce(d, actor);
        return toDocumentDto(d);
      }
      // A sent paper that did not reach the guest's chat: the same paper, posted again; nothing else is repeated.
      if (input.decision === "resend") {
        if (d.status !== "sent" || !d.undelivered) throw new ConflictException("Only a sent paper that did not reach the guest can be sent again");
        const r = await this.deliver(d.kind, d.body, rec, actor, now);
        if (r.failed) throw new ConflictException(`It did not reach ${rec.reservation ? firstName(rec.reservation.guest.fullName) : "the guest"} again. Nothing else was repeated.`);
        Object.assign(d, { undelivered: null, waitingFor: null, waitingSince: null });
        d.line = (await this.render(em, KINDS[d.kind], rec, this.stateOf(d))).line;
        await em.flush();
        this.announce(d, actor);
        return toDocumentDto(d);
      }
      if (input.decision === "dismiss") {
        if (!["needs_ok", "planned", "draft", "waiting_lead"].includes(d.status)) throw new ConflictException(`This document is ${word}; it cannot be dismissed`);
        const leadsAsked = d.status === "waiting_lead" ? (d.waitingFor ?? []) : [];
        // It no longer waits for a lead: the ask is withdrawn, and the room hears it.
        // The paper and its decision change in one locked unit of work.
        const line = `Not needed, said ${actor.name} at ${time(now.toISOString(), rec.tz)}.`;
        const dismissed = await this.onLocked(em, d, async (tx, row) => {
          const ask = row.decision ? await tx.findOne(DecisionSchema, row.decision.id, { lockMode: LockMode.PESSIMISTIC_WRITE }) : null;
          if (ask?.status === "open") withdrawDecision(ask);
          Object.assign(row, { waitingFor: null, decision: null, status: "dismissed", decidedBy: actor, decidedAt: now, waitingSince: null, line });
        });
        Object.assign(d, dismissed, { decision: null });
        if (leadsAsked.length && rec.reservation)
          await this.conversations.post(rec.c.conversation.id, { role: "system", text: `${firstName(actor.name)} said the refund of ${euroInText(d.amountCents ?? 0)} for ${firstName(rec.reservation.guest.fullName)} is not needed. It no longer waits for ${leadsAsked.map((l) => firstName(l.name)).join(" or ")}.`, audience: "team" }, actor);
        this.announce(d, actor);
        await this.refreshLeadCards(d, actor);
        await this.closeRequestCase(rec.c.id);
        // What follows from the decision (a claim not needed → the order applies again).
        await this.followDecision(rec.c.id, now);
        return toDocumentDto(d);
      }
      const spec = KINDS[d.kind];
      const managerName = rec.manager.name.replace(/\s+GmbH$/, "");
      // A lead decides a refund that waits for them: approve sends it as prepared, decline says why.
      if (input.decision === "approve" || input.decision === "decline") {
        if (d.kind !== "compensation" || d.status !== "waiting_lead") throw new ConflictException(`Only a refund that waits for a lead can be approved or declined; this one is ${word}`);
        if (this.deciders && !(await this.deciders.isLead(actor, rec.manager.id))) throw new ForbiddenException(`Only a lead of ${managerName} decides a refund above the limit`);
        if (input.decision === "decline") {
          if (!input.note) throw new BadRequestException("Say in one sentence why (note): the person who asked reads it");
          const first = rec.reservation ? firstName(rec.reservation.guest.fullName) : "the guest";
          const asked = d.amountCents ?? 0;
          const note = input.note;
          const declined = await this.onLocked(em, d, async (tx, row, emit) => {
            const ask = row.decision ? await tx.findOne(DecisionSchema, row.decision.id, { lockMode: LockMode.PESSIMISTIC_WRITE }) : null;
            if (!ask || ask.status !== "open") throw new ConflictException("Someone decided this refund meanwhile. Read it again.");
            answerDecision(ask, false, note, actor, now);
            emit(makeEvent("decision.decided", actor, { decisionId: ask.id, kind: "refund", caseId: rec.c.id, ticketId: null, documentId: row.id, ownerId: null, approved: false, note }));
            Object.assign(row, { status: "draft", waitingFor: null, decidedBy: null, decidedAt: null, waitingSince: now });
            const out = this.warned(row.kind, row.status, await this.render(tx, spec, rec, this.stateOf(row)), rec);
            Object.assign(row, { title: out.title, line: out.line, body: out.body });
          });
          Object.assign(d, declined);
          this.announce(d, actor);
          await this.refreshLeadCards(d, actor);
          // The person who asked reads it where they work: a team note in the room.
          await this.conversations.post(rec.c.conversation.id, { role: "system", text: `${firstName(actor.name)} declined the refund of ${euroInText(asked)} for ${first}: “${input.note}”`, audience: "team" }, actor);
          return toDocumentDto(d);
        }
      }
      // send (approve: send as prepared)
      const approving = input.decision === "approve";
      const fromDraft = d.status === "draft" && spec.needs === "case" && !!spec.sendsFromDraft;
      if (d.status === "waiting_lead" && !approving) throw new ConflictException(`It waits for ${(d.waitingFor ?? []).map((l) => firstName(l.name)).join(" or ") || "a lead"}`);
      if (d.status !== "needs_ok" && !fromDraft && !approving) throw new ConflictException(`Only a document that needs an OK can be sent; this one is ${word}`);
      if (approving) input = { ...input, amountCents: d.amountCents ?? undefined };
      if (d.kind === "compensation" && !input.amountCents) throw new BadRequestException("Set the amount (amountCents) to send a refund");
      if (d.kind !== "compensation" && input.amountCents !== undefined) throw new BadRequestException("Only a refund has an amount");
      if (input.amountCents !== undefined && (input.amountCents < 100 || input.amountCents > 100_000)) throw new BadRequestException("A refund is between €1 and €1,000");
      const gone = spec.needs === "case" ? spec.stillApplies?.(rec, await this.siblings(em, rec.c.id)) : rec.reservation ? null : "This case has no guest booking.";
      if (gone) throw new ConflictException(`It no longer applies, nothing was sent: ${gone}`);
      if (d.kind === "building_notice" && !inHouseInBuilding(rec, now).length) throw new ConflictException("Nobody is staying in the building now: there is nobody to send it to");
      const state: DocState = { ...this.stateOf(d), amountCents: input.amountCents ?? d.amountCents ?? null };
      if (spec.needs === "case" && spec.blocker) {
        const why = spec.blocker(rec, state);
        if (why) throw new UnprocessableEntityException(why);
      }
      // What goes out is what the person read: written again from the record as it is now, it must be the same paper.
      let asNow: Rendered | null = null;
      try {
        asNow = this.warned(d.kind, d.status, await this.render(em, spec, rec, this.stateOf(d)), rec);
      } catch {
        /* cannot be written as the case is now: refused below */
      }
      if (!asNow || canonical([asNow.title, asNow.body]) !== canonical([d.title, d.body])) {
        if (asNow) {
          Object.assign(d, { title: asNow.title, line: asNow.line, body: asNow.body });
          await em.flush();
          this.announce(d, FIXIE);
        }
        throw new ConflictException("The record changed since this was written. Read it again.");
      }
      // Above the manager's limit and not a lead: it goes to a lead, not to the guest. Nothing reaches the guest.
      // The limit is for the booking: what was sent for this stay, what waits for a lead, and this paper.
      const already = d.kind === "compensation" ? await this.bookingRefundCents(em, rec, d.id) : 0;
      // Without the event bus (the unit tests' documents): decided here; with it, in the send's lock below.
      const mayAlone = !!this.bus || d.kind !== "compensation" || approving || !this.deciders || (await this.deciders.may(actor, "refund", rec.manager.id, { amountCents: already + (input.amountCents ?? 0) }));
      if (d.kind === "compensation" && !approving && !this.bus && input.expect && input.expect !== (mayAlone ? "send" : "ask_lead")) {
        const parts = await this.bookingRefundParts(em, rec, d.id);
        throw changedMeanwhile(parts.sent, parts.waiting);
      }
      if (d.kind === "compensation" && !approving && !this.bus && !mayAlone) {
        const leads = await this.deciders!.leadsOf(rec.manager.id);
        if (!leads.length) throw new ConflictException(`Nobody leads ${managerName}'s people: a refund above ${euroInText(await this.deciders!.refundLimitCents(rec.manager.id))} cannot be approved`);
        if (!input.reason) throw new BadRequestException(`Say in one sentence why this amount (reason): ${leads.map((l) => firstName(l.name)).join(" or ")} reads it`);
        const ask = askDecision(em, { kind: "refund", caseId: rec.c.id, documentId: d.id, reservationId: rec.reservation?.id ?? null, decider: "lead", waitingFor: leads, askedBy: actor, askedAt: now, limitCents: await this.deciders!.refundLimitCents(rec.manager.id), amountCents: input.amountCents!, reason: input.reason, facts: refundFacts(rec, now), dueAt: new Date(now.getTime() + REFUND_DECISION_MINUTES * 60_000) });
        Object.assign(d, { status: "waiting_lead", amountCents: input.amountCents, decision: ask, waitingFor: leads, waitingSince: now });
        const out = this.warned(d.kind, d.status, await this.render(em, spec, rec, this.stateOf(d)), rec);
        Object.assign(d, { title: out.title, line: out.line, body: out.body });
        await em.flush();
        this.announce(d, actor);
        // Asking a lead is deciding for now: the money hand-over is the asker's, not done yet.
        await this.takeMoneyHandover(rec.c.id, actor, false);
        return toDocumentDto(d);
      }
      // A paper for the owner goes out only owner-safe: the owner portal serves it as written.
      if (d.audience === "owner") {
        const problems = paperPrivacyProblems(asNow.body, rec);
        if (problems.length) throw new UnprocessableEntityException(`It mentions ${problems.join(", ")}: the owner may not read that. Nothing was sent.`);
      }
      // Approved: it goes out as prepared, signed by the person who prepared it; the lead is kept beside it.
      Object.assign(state, { status: "sent", sentAt: now, decidedBy: approving ? (askOf(d).askedBy ?? actor) : actor, decidedAt: now, ...(approving ? { leadBy: actor } : {}) });
      // A warranty claim keeps the amount it was sent for: its line says so when the estimate changes later.
      if (d.kind === "warranty_claim") state.amountCents = claimAmountCents(rec);
      let out: Rendered;
      try {
        out = await this.render(em, spec, rec, state);
      } catch (err) {
        throw new ConflictException(`Fixie cannot write it as the case is now, nothing was sent: ${(err as Error).message}`);
      }
      if (d.kind === "compensation" && this.bus && this.tickets && rec.reservation) {
        // One unit of work, under a lock on the booking: the total is read inside it and decided
        // there, so two sends on two cases of one stay cannot both pass the limit. Either the paper waits
        // for a lead, or it is sent and its job to pay exists. Then (sent) it is posted to the guest.
        const amount = state.amountCents!;
        const deciders = this.deciders;
        const leads = deciders ? await deciders.leadsOf(rec.manager.id) : [];
        const isLead = deciders ? await deciders.isLead(actor, rec.manager.id) : true;
        const limit = deciders ? await deciders.refundLimitCents(rec.manager.id) : Infinity;
        const parked = this.warned(d.kind, "waiting_lead", await this.render(em, spec, rec, { ...this.stateOf(d), status: "waiting_lead", amountCents: amount, askedBy: actor, waitingFor: leads }), rec);
        const reservationId = rec.reservation.id;
        const outcome = await this.bus.run(async (uow) => {
          await uow.em.findOneOrFail(ReservationSchema, reservationId, { lockMode: LockMode.PESSIMISTIC_WRITE });
          const row = await uow.em.findOneOrFail(DocumentSchema, d.id, { lockMode: LockMode.PESSIMISTIC_WRITE });
          if (row.status !== d.status) throw new ConflictException("Someone decided this paper meanwhile. Read it again.");
          const others = await uow.em.find(DocumentSchema, { reservation: reservationId, kind: "compensation", status: { $in: ["sent", "waiting_lead"] }, id: { $ne: d.id } }, { fields: ["status", "amountCents"] });
          const sum = (st: string) => others.filter((x) => x.status === st).reduce((n, x) => n + (x.amountCents ?? 0), 0);
          const toLead = !approving && !isLead && sum("sent") + sum("waiting_lead") + amount > limit;
          if (!approving && input.expect && input.expect !== (toLead ? "ask_lead" : "send")) throw changedMeanwhile(sum("sent"), sum("waiting_lead"));
          if (toLead) {
            if (!leads.length) throw new ConflictException(`Nobody leads ${managerName}'s people: a refund above ${euroInText(limit)} cannot be approved`);
            if (!input.reason) throw new BadRequestException(`Say in one sentence why this amount (reason): ${leads.map((l) => firstName(l.name)).join(" or ")} reads it`);
            const ask = askDecision(uow.em, { kind: "refund", caseId: rec.c.id, documentId: row.id, reservationId, decider: "lead", waitingFor: leads, askedBy: actor, askedAt: now, limitCents: Number.isFinite(limit) ? limit : null, amountCents: amount, reason: input.reason, facts: refundFacts(rec, now), dueAt: new Date(now.getTime() + REFUND_DECISION_MINUTES * 60_000) });
            uow.emit(makeEvent("decision.requested", actor, { decisionId: ask.id, kind: "refund", caseId: rec.c.id, ticketId: null, documentId: row.id, ownerId: null, amountEur: amount / 100, reason: input.reason }));
            Object.assign(row, {
              status: "waiting_lead",
              amountCents: amount,
              decision: ask,
              waitingFor: leads,
              waitingSince: now,
              title: parked.title,
              line: refundAsk(actor, amount, suggestedRefundEur(rec.unit.bedrooms), sum("sent"), sum("waiting_lead")),
              body: parked.body,
            });
            return "waiting_lead" as const;
          }
          if (approving) {
            const ask = row.decision ? await uow.em.findOne(DecisionSchema, row.decision.id, { lockMode: LockMode.PESSIMISTIC_WRITE }) : null;
            if (!ask || ask.status !== "open") throw new ConflictException("Someone decided this refund meanwhile. Read it again.");
            answerDecision(ask, true, input.note ?? null, actor, now);
            uow.emit(makeEvent("decision.decided", actor, { decisionId: ask.id, kind: "refund", caseId: rec.c.id, ticketId: null, documentId: row.id, ownerId: null, approved: true, note: input.note ?? null }));
          }
          await this.openPayJob(rec, d.serial, amount, actor, now, uow);
          await this.chargeRefund(uow.em, reservationId, row.id, amount, now);
          Object.assign(row, { status: "sent", sentAt: now, decidedBy: state.decidedBy, decidedAt: now, waitingFor: null, amountCents: amount, waitingSince: null, title: out.title, line: out.line, body: out.body, undelivered: null });
          return "sent" as const;
        });
        if (outcome === "waiting_lead") {
          const asked = await em.fork().findOneOrFail(DocumentSchema, d.id);
          this.announce(asked, actor);
          await this.refreshLeadCards(asked, actor);
          // Asking a lead is deciding for now: the money hand-over is the asker's, not done yet.
          await this.takeMoneyHandover(rec.c.id, actor, false);
          return toDocumentDto(asked);
        }
        const r = await this.deliver(d.kind, out.body, rec, actor, now);
        const em2 = em.fork();
        const sent = await em2.findOneOrFail(DocumentSchema, d.id);
        if (r.failed) {
          // Kept as state, and the sender's to put right: "Mei did not get the refund letter."
          sent.undelivered = r.failed;
          const sender = state.decidedBy?.type === "staff" ? state.decidedBy : actor.type === "staff" ? actor : null;
          sent.waitingFor = sender ? [{ id: sender.staffId, name: sender.name }] : null;
          sent.waitingSince = now;
          sent.line = (await this.render(em2, spec, rec, this.stateOf(sent))).line;
          await em2.flush();
        }
        this.announce(sent, actor);
        await this.refreshLeadCards(sent, actor);
        await this.takeMoneyHandover(rec.c.id, actor, true);
        await this.closeRequestCase(rec.c.id);
        await this.followDecision(rec.c.id, now);
        return toDocumentDto(await em.fork().findOneOrFail(DocumentSchema, d.id));
      }
      let failed = 0;
      if (d.audience === "guest") {
        const r = await this.deliver(d.kind, out.body, rec, actor, now);
        failed = r.failed;
        if (d.kind === "building_notice") {
          state.delivered = r.delivered;
          out = await this.render(em, spec, rec, state);
        }
      }
      // A refund a lead approved without the event bus (a bare test): the answer goes on its decision here.
      if (approving && d.decision && d.decision.status === "open") answerDecision(d.decision, true, input.note ?? null, actor, now);
      Object.assign(d, {
        status: state.status,
        sentAt: now,
        decidedBy: state.decidedBy,
        decidedAt: now,
        waitingFor: null,
        amountCents: d.kind === "compensation" || d.kind === "warranty_claim" ? state.amountCents : null,
        delivered: state.delivered,
        waitingSince: null,
        title: out.title,
        line: failed ? `${out.line} ${d.kind === "building_notice" ? `${D_plural(failed)} could not be reached` : "The guest could not be reached"}.` : out.line,
        body: out.body,
      });
      await em.flush();
      this.announce(d, actor);
      await this.closeRequestCase(rec.c.id);
      await this.followDecision(rec.c.id, now);
      return toDocumentDto(await em.fork().findOneOrFail(DocumentSchema, d.id));
    });
  }

  /**
   * A person asks Fixie for a document. A requestable kind waits for their OK; asked again while it
   * waits, it stays as it is. A kind the rules write ("Write it again" after a wrong "Not needed")
   * comes back only when a person dismissed its latest paper: written again by its rule, from the
   * record as it is now.
   */
  async request(caseId: string, input: C.RequestDocument, actor: C.Actor, now = new Date()): Promise<C.Document> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a person in the team asks for a document");
    return this.serial(caseId, async () => {
      if (REQUESTABLE.includes(input.kind)) return this.writeRequested(caseId, input.kind, actor, now, true);
      const em = this.em.fork();
      const rec = await loadCase(em, caseId);
      if (!rec) throw new NotFoundException(`No case ${caseId}`);
      const cur = await em.findOne(DocumentSchema, { case: caseId, kind: input.kind }, { orderBy: { serial: "desc" } });
      const by = `Fixie writes a ${input.kind.replace("_", " ")} by itself when its moment comes`;
      if (!cur) throw new BadRequestException(by);
      if (withdrawn(cur)) throw new ConflictException("Fixie withdrew it because its work is gone; it comes back by itself when the work does");
      if (!(cur.status === "dismissed" && cur.decidedBy?.type === "staff")) return toDocumentDto(cur);
      const spec = KINDS[input.kind];
      const want = spec.needs === "case" ? spec.rule?.(rec, now, await this.siblings(em, caseId)) : null;
      if (!want || want.status === "dismissed") throw new ConflictException(`It no longer applies: ${spec.needs === "case" ? (spec.stillApplies?.(rec, await this.siblings(em, caseId)) ?? "its work is gone") : "nothing to write"}`);
      const written = await this.writeOne(em, rec, input.kind, want, null, cur.serial + 1, actor, now, await this.siblings(em, caseId));
      if (written) this.announce(written.row, actor);
      return toDocumentDto(written?.row ?? cur);
    });
  }

  /**
   * The concierge's request_document. Asked before: what is true (it waits, it was sent, a colleague
   * said no: they are asked to look again). Else the paper hangs on the guest's open problem; without
   * one, on a case of its own (DOCUMENT_REQUEST) that is not the guest's problem and closes by itself
   * once no paper of it waits any more.
   */
  async requestForConversation(conversationId: string, kind: "stay_confirmation" | "landlord_confirmation", actor: C.Actor, now = new Date()): Promise<GuestRequestOutcome> {
    const em = this.em.fork();
    const conv = await em.findOneOrFail(ConversationSchema, conversationId);
    if (!conv.reservation) throw new BadRequestException("This conversation has no guest");
    const prev = await em.findOne(DocumentSchema, { reservation: conv.reservation.id, kind }, { orderBy: { createdAt: "desc" }, populate: ["case"] });
    if (prev && LIVE.includes(prev.status)) return { doc: toDocumentDto(prev), outcome: "waiting" };
    if (prev && FINAL.includes(prev.status)) return { doc: toDocumentDto(prev), outcome: "already_sent" };
    if (prev && prev.status === "dismissed" && prev.decidedBy?.type === "staff" && prev.case) {
      // A colleague said no: the guest asking again does not undo it, but the colleague hears of it.
      await this.conversations.post(prev.case.conversation.id, { role: "system", text: `The guest asked again for the ${kind.replace("_", " ")} that was marked as not needed.`, audience: "team" }, actor);
      return { doc: toDocumentDto(prev), outcome: "asked_again" };
    }
    const open = await this.cases.openCaseOf(conversationId);
    const c = open ?? (await this.cases.openDocumentRequest(conversationId, kind === "stay_confirmation" ? "Asked for a confirmation of stay" : "Asked for a landlord's confirmation", actor));
    const doc = await this.serial(c.id, () => this.writeRequested(c.id, kind, actor, now, false));
    return { doc, outcome: "waiting" };
  }

  // ---------------------------------------------------------------------------------------------

  private stateOf(d: DocumentRow): DocState {
    return {
      status: d.status,
      writtenAt: d.createdAt,
      sentAt: d.sentAt ?? null,
      signedAt: d.signedAt ?? null,
      decidedBy: d.decidedBy ?? null,
      decidedAt: d.decidedAt ?? null,
      remindedAt: d.remindedAt ?? null,
      createdBy: d.createdBy,
      serial: d.serial,
      amountCents: d.amountCents ?? null,
      delivered: d.delivered ?? null,
      askedBy: askOf(d).askedBy,
      waitingFor: d.waitingFor ?? null,
      leadBy: askOf(d).leadBy,
      leadNote: askOf(d).leadNote,
      undelivered: d.undelivered ?? null,
    };
  }

  private async writeByRules(caseId: string, now: Date): Promise<C.Document[]> {
    const em = this.em.fork();
    const rec = await loadCase(em, caseId);
    if (!rec) return [];
    const all = await em.find(DocumentSchema, { case: caseId }, { orderBy: { serial: "asc" } });
    const current = new Map<C.DocumentKind, DocumentRow>();
    for (const d of all) current.set(d.kind, d); // the latest serial wins
    const docs = new Map<C.DocumentKind, { status: C.DocumentStatus; title: string; serial?: number; ref?: string }>([...current].map(([k, d]) => [k, sib(d)]));
    const handled = new Set<C.DocumentKind>();
    const announced: DocumentRow[] = [];
    for (const [kind, spec] of Object.entries(KINDS) as [C.DocumentKind, (typeof KINDS)[C.DocumentKind]][]) {
      if (spec.needs !== "case" || !spec.rule) continue;
      try {
        const want = spec.rule(rec, now, docs);
        if (!want) continue;
        handled.add(kind);
        const cur = current.get(kind) ?? null;
        const live = !!cur && LIVE.includes(cur.status);
        if (want.status === "dismissed") {
          // The system withdraws a live paper whose work is gone, and says why; it never writes a dismissed one.
          if (!cur || !live) continue;
          const before = shown(cur);
          Object.assign(cur, { status: "dismissed", ref: want.ref, decidedBy: FIXIE, decidedAt: now, waitingSince: null, line: want.dismissLine ?? "Not needed any more." });
          await em.flush();
          if (shown(cur) !== before) announced.push(cur);
          docs.set(kind, sib(cur));
          continue;
        }
        // The same thing: a final paper, or one a person said was not needed, stays as it is; one the
        // system withdrew comes back now that its reason has.
        const revive = !!cur && withdrawn(cur) && cur.ref === want.ref;
        if (cur && !live && !revive && cur.ref === want.ref) {
          // A final paper is never rewritten. Only a kind whose line follows the record (who has the job,
          // whether a claim still covers the cost) gets a new line; the others keep the one they were sent with.
          if (cur.status !== "dismissed" && spec.lineFollowsRecord) {
            try {
              const line = this.warned(kind, cur.status, spec.render(rec, this.stateOf(cur), docs), rec).line;
              if (line !== cur.line) {
                cur.line = line;
                await em.flush();
                announced.push(cur);
              }
            } catch (err) {
              this.log.warn(`${kind} ${cur.id}: line not updated (${(err as Error).message})`);
            }
          }
          continue;
        }
        const row = live || revive ? cur : null;
        const written = await this.writeOne(em, rec, kind, want, row, row ? row.serial : (cur?.serial ?? 0) + 1, FIXIE, now, docs, revive);
        if (written?.announce) announced.push(written.row);
        if (written) {
          current.set(kind, written.row);
          docs.set(kind, sib(written.row));
        }
      } catch (err) {
        // One paper that cannot be written must not hold up the others.
        this.log.warn(`${kind} for case ${caseId} skipped: ${(err as Error).message}`);
      }
    }
    // Papers no rule writes (asked for by a person or the guest) are kept current while they wait: a new photo, a move.
    for (const [kind, row] of current) {
      if (handled.has(kind) || !LIVE.includes(row.status)) continue;
      try {
        const state = this.stateOf(row);
        const out = this.warned(kind, row.status, await this.render(em, KINDS[kind], rec, state), rec);
        const saved = await this.save(em, row, rec, kind, KINDS[kind].audience, row.ref, state, out, false, null, now);
        if (saved?.announce) announced.push(saved.row);
      } catch (err) {
        this.log.warn(`${kind} for case ${caseId} not refreshed: ${(err as Error).message}`);
      }
    }
    // A sent refund's line follows its pay job ("Sent, not paid yet" → "Paid on 2 December"); a
    // cancelled pay job is the leads' to look at (the paper names them while it is).
    for (const row of all.filter((x) => x.kind === "compensation" && x.status === "sent")) {
      try {
        const line = KINDS.compensation.needs === "case" ? KINDS.compensation.render(rec, this.stateOf(row), docs).line : row.line;
        const pay = rec.tickets.find((t) => t.playbookStep === payRefundStep(row.serial));
        const cancelled = pay?.status === "cancelled";
        const leads = cancelled && this.deciders ? await this.deciders.leadsOf(rec.manager.id) : [];
        // Not delivered: the sender's to put right; else a cancelled pay job: the leads'.
        const waitingFor = row.undelivered ? (row.waitingFor ?? null) : cancelled ? leads : null;
        if (line !== row.line || JSON.stringify(waitingFor) !== JSON.stringify(row.waitingFor ?? null)) {
          Object.assign(row, { line, waitingFor, waitingSince: waitingFor ? (row.waitingSince ?? now) : null });
          await em.flush();
          announced.push(row);
        }
      } catch (err) {
        this.log.warn(`refund ${row.id}: line not updated (${(err as Error).message})`);
      }
    }
    for (const d of announced) this.announce(d, FIXIE);
    return announced.map(toDocumentDto);
  }

  /**
   * "Pay refund €60 to Mei Rossi": for the manager's guest communication team, not guest-facing, due
   * in 5 working days (what the paper tells the guest). The guest hears nothing new from it.
   */
  /**
   * Writes on a paper and its decision as one unit of work, the paper's row locked (approve,
   * decline and withdraw no longer rest on the in-process queue alone). Refuses when the paper moved
   * since it was read. Without the event bus (a bare test): on the caller's entity manager, no events.
   */
  private async onLocked(em: EntityManager, d: DocumentRow, work: (tx: EntityManager, row: DocumentRow, emit: (e: C.DomainEvent) => void) => Promise<void>): Promise<Partial<DocumentRow>> {
    if (!this.bus) {
      await work(em, d, () => undefined);
      await em.flush();
      return {};
    }
    const fields: Partial<DocumentRow> = {};
    await this.bus.run(async (uow) => {
      const row = await uow.em.findOneOrFail(DocumentSchema, d.id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (row.status !== d.status) throw new ConflictException("Someone decided this paper meanwhile. Read it again.");
      await work(uow.em, row, uow.emit);
      await uow.em.flush();
      Object.assign(fields, { status: row.status, title: row.title, line: row.line, body: row.body, waitingFor: row.waitingFor, waitingSince: row.waitingSince, decidedBy: row.decidedBy, decidedAt: row.decidedAt });
    });
    // The caller's copy reads the new state (its decision too).
    const fresh = await em.fork().findOneOrFail(DocumentSchema, d.id);
    Object.assign(fields, { decision: fresh.decision ?? null });
    return fields;
  }

  /** A sent refund is a charge of the stay, pending until its job to pay is done. */
  private async chargeRefund(em: EntityManager, reservationId: string, documentId: string, cents: number, now: Date): Promise<void> {
    em.create(ReservationChargeSchema, { id: newId("chg"), reservation: reservationId, kind: "refund", title: "Refund", amountCents: cents, status: "pending", documentId, at: now });
  }

  private async openPayJob(rec: CaseRecord, serial: number, cents: number, actor: C.Actor, now: Date, uow: Uow): Promise<void> {
    if (!this.tickets || !rec.reservation) return;
    const due = addWorkingDays(now, REFUND_WORKING_DAYS);
    const first = firstName(rec.reservation.guest.fullName);
    await this.tickets.create(
      {
        caseId: rec.c.id,
        // Named like the hand-over: first name and the apartment.
        title: `Pay refund ${euroInText(cents)} to ${first} (${rec.unit.name})`,
        description: `${rec.number} · CR-${serial}: to ${REFUND_TERMS.paidTo(first)} (booking ${rec.reservation.externalId}), within ${REFUND_WORKING_DAYS} working days of ${dateLong(now.toISOString(), rec.tz)}.`,
        team: "guest_communication",
        scope: { kind: "reservation", reservationId: rec.reservation.id, unitId: rec.reservation.unit.id },
        priority: "p3",
        slaMinutes: Math.max(1, Math.round((due.getTime() - now.getTime()) / 60_000)),
        playbookStep: payRefundStep(serial),
        guestFacing: false,
      },
      actor,
      uow,
    );
  }

  /** What this booking already has: refunds sent plus refunds waiting for a lead, not counting `exceptId`. */
  /** The stay's other refunds, sent and waiting for a lead, apart. */
  private async bookingRefundParts(em: EntityManager, rec: CaseRecord, exceptId: string): Promise<{ sent: number; waiting: number }> {
    if (!rec.reservation) return { sent: 0, waiting: 0 };
    const rows = await em.find(DocumentSchema, { reservation: rec.reservation.id, kind: "compensation", status: { $in: ["sent", "waiting_lead"] }, id: { $ne: exceptId } }, { fields: ["status", "amountCents"] });
    const sum = (st: string) => rows.filter((x) => x.status === st).reduce((n, x) => n + (x.amountCents ?? 0), 0);
    return { sent: sum("sent"), waiting: sum("waiting_lead") };
  }

  private async bookingRefundCents(em: EntityManager, rec: CaseRecord, exceptId: string): Promise<number> {
    if (!rec.reservation) return 0;
    const rows = await em.find(DocumentSchema, { reservation: rec.reservation.id, kind: "compensation", status: { $in: ["sent", "waiting_lead"] }, id: { $ne: exceptId } }, { fields: ["amountCents"] });
    return rows.reduce((n, x) => n + (x.amountCents ?? 0), 0);
  }

  /**
   * Whoever decides the refund has the money hand-over: it is assigned to them and, unless a
   * lead is still asked, marked done. A hand-over called for another reason (urgent) stays as it is.
   */
  private async takeMoneyHandover(caseId: string, actor: C.Actor, done: boolean): Promise<void> {
    if (!this.tickets || actor.type !== "staff") return;
    try {
      const t = await this.em.fork().findOne(TicketSchema, { case: caseId, playbookStep: HANDOVER_STEP, handoverKind: "money", status: { $in: ["todo", "acknowledged", "in_progress", "blocked"] } });
      if (!t) return;
      if (!t.assignee) await this.tickets.assign(t.id, { assigneeId: actorStaffId(actor) }, actor);
      if (done) await this.tickets.changeStatus(t.id, { to: "done", reason: "The refund was decided" }, actor);
    } catch (err) {
      this.log.warn(`money hand-over of ${caseId}: ${(err as Error).message}`);
    }
  }

  /**
   * "No refund" or "Not a refund request" for the guest's money request. Refused while a lead
   * decides a refund for this case; "No refund" withdraws an open draft with its reason, so nothing can
   * go out afterwards. The colleague sends their sentence to the guest themselves.
   */
  async settleRefundRequest(caseId: string, input: C.SettleRefundRequest, actor: C.Actor, now = new Date()): Promise<void> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a person in the team decides on a refund");
    await this.serial(caseId, async () => {
      const em = this.em.fork();
      const rec = await loadCase(em, caseId);
      if (!rec) throw new NotFoundException(`No case ${caseId}`);
      const open = await em.find(DocumentSchema, { case: caseId, kind: "compensation", status: { $in: ["draft", "needs_ok", "waiting_lead"] } });
      const asking = open.find((x) => x.status === "waiting_lead");
      if (asking) throw new ConflictException(`${(asking.waitingFor ?? []).map((l) => firstName(l.name)).join(" or ") || "A lead"} is deciding ${euroInText(asking.amountCents ?? 0)}.`);
      // Either way an open draft is withdrawn, so nothing can go out afterwards.
      for (const x of open) {
        Object.assign(x, { status: "dismissed", decidedBy: actor, decidedAt: now, waitingSince: null, line: input.decision === "no_refund" ? `No refund, said ${firstName(actor.name)}: “${input.text}”` : `Not a refund request, said ${firstName(actor.name)}.` });
        this.announce(x, actor);
      }
      await em.flush();
      if (input.decision === "not_a_request") {
        // A trace a person can see: who said so, and the guest's words it was about.
        const said = (await this.conversations.messages(rec.c.conversation.id, { includeInternal: false })).filter((m) => m.role === "guest").at(-1)?.text ?? "";
        const words = said.length > 120 ? `${said.slice(0, 117).trimEnd()}…` : said;
        await this.conversations.post(rec.c.conversation.id, { role: "system", text: `${firstName(actor.name)}: not a refund request${words ? ` — “${words}”` : ""}`, audience: "team" }, actor);
      }
      await this.cases.settleRefundRequest(caseId, input.decision, input.decision === "no_refund" ? input.text : "", actor);
      await this.takeMoneyHandover(caseId, actor, true);
    });
  }

  /**
   * Where a guest's money ask belongs while a colleague answers: the open case; else the latest
   * case of the conversation while its refund is undecided or the guest is still staying. Null: none.
   */
  async caseForMoneyAsk(conversationId: string): Promise<string | null> {
    const open = await this.cases.openCaseOf(conversationId);
    if (open) return open.id;
    const latest = await this.cases.latestCaseOf(conversationId);
    if (!latest) return null;
    if (await this.refundUndecided(latest.id)) return latest.id;
    const c = await this.em.fork().findOne(CaseSchema, latest.id, { populate: ["reservation"] });
    return !!c?.reservation && staysNow(c.reservation, new Date()) ? latest.id : null;
  }

  /**
   * Why a case cannot be closed yet: a refund request nobody decided, or a refund that waits
   * for a lead. Null when it can.
   */
  async refundUndecided(caseId: string): Promise<string | null> {
    const em = this.em.fork();
    const c = await em.findOne(CaseSchema, caseId, { populate: ["reservation"] });
    if (!c?.reservation) return null;
    const first = firstName(c.reservation.guest.fullName);
    const docs = await em.find(DocumentSchema, { case: caseId, kind: "compensation" });
    const sentence = `${first}'s refund is not decided yet.`;
    if (docs.some((d) => d.status === "waiting_lead")) return sentence;
    const events = await em.find(EventSchema, { caseId, type: { $in: ["case.refund_requested", "case.refund_settled"] } });
    const marks = [
      ...events.map((e) => ({ kind: e.type === "case.refund_requested" ? ("ask" as const) : ("decided" as const), at: e.at })),
      ...docs.flatMap((d) => (d.status === "sent" && d.sentAt ? [{ kind: "decided" as const, at: d.sentAt }] : [])),
    ];
    return refundAskOpenSince(marks) ? sentence : null;
  }

  /** The rules after a person's decision. The decision stands whatever happens here: a failure is logged, not answered. */
  private async followDecision(caseId: string, now: Date): Promise<void> {
    try {
      await this.writeByRules(caseId, now);
    } catch (err) {
      this.log.warn(`documents after a decision on case ${caseId}: ${(err as Error).message}`);
    }
  }

  /** Write one paper as the rule wants it, holding back what would go out alone with the guest's name or contacts in it. */
  private async writeOne(
    em: EntityManager,
    rec: CaseRecord,
    kind: C.DocumentKind,
    want: { ref: string; status: C.DocumentStatus; sentAt?: Date | null; signedAt?: Date | null },
    row: DocumentRow | null,
    serial: number,
    createdBy: C.Actor,
    now: Date,
    docs: Siblings,
    revive = false,
  ) {
    const spec = KINDS[kind];
    if (spec.needs !== "case") return null;
    const state: DocState = {
      ...(row ? this.stateOf(row) : { writtenAt: now, sentAt: null, signedAt: null, decidedBy: null, decidedAt: null, remindedAt: null, createdBy, amountCents: null, delivered: null }),
      ...(revive ? { decidedBy: null, decidedAt: null } : {}),
      status: want.status,
      serial,
      ...(want.sentAt !== undefined ? { sentAt: want.sentAt } : {}),
      ...(want.signedAt !== undefined ? { signedAt: want.signedAt } : {}),
    };
    const out = this.warned(kind, state.status, spec.render(rec, state, docs), rec);
    return this.save(em, row, rec, kind, spec.audience, want.ref, state, out, revive, null, now);
  }

  /**
   * A paper for someone outside the team that waits for a person: its line warns when it mentions a
   * guest by name, a phone number or an email address. A warning, not a gate: the person decides.
   */
  private warned(kind: C.DocumentKind, status: C.DocumentStatus, out: Rendered, rec: CaseRecord): Rendered {
    const audience = KINDS[kind].audience;
    if (!OUTWARD.includes(audience) || (status !== "needs_ok" && status !== "draft")) return out;
    // A paper for the guest themselves names them; of the guests' papers only a notice to everyone is checked.
    if (audience === "guest" && kind !== "building_notice") return out;
    return { ...out, line: out.line + warning(this.privacy(out.body, rec)) };
  }

  private privacy(body: C.DocumentBody, rec: CaseRecord): string[] {
    return paperPrivacyProblems(body, rec);
  }

  private async writeRequested(caseId: string, kind: C.DocumentKind, actor: C.Actor, now: Date, bringBack: boolean): Promise<C.Document> {
    const em = this.em.fork();
    const rec = await loadCase(em, caseId);
    if (!rec) throw new NotFoundException(`No case ${caseId}`);
    const cur = await em.findOne(DocumentSchema, { case: caseId, kind }, { orderBy: { serial: "desc" } });
    if (cur && LIVE.includes(cur.status)) return toDocumentDto(cur); // asked again while it waits: who asked first stays
    if (cur && !bringBack) return toDocumentDto(cur); // the guest asking again does not undo a person's no, nor resend
    const spec = KINDS[kind];
    // A booking's papers are numbered across its cases: R-1 · SC-2 after an earlier SC-1.
    const earlier = rec.reservation ? await em.find(DocumentSchema, { reservation: rec.reservation.id, kind }, { fields: ["serial"] }) : [];
    const serial = Math.max(cur?.serial ?? 0, ...earlier.map((d) => d.serial), 0) + 1;
    const state: DocState = {
      status: kind === "compensation" ? "draft" : "needs_ok",
      writtenAt: now,
      sentAt: null,
      signedAt: null,
      decidedBy: null,
      decidedAt: null,
      remindedAt: null,
      createdBy: actor,
      serial,
      amountCents: null,
      delivered: null,
    };
    let out: Rendered;
    try {
      out = this.warned(kind, state.status, await this.render(em, spec, rec, state), rec);
    } catch (err) {
      if (err instanceof MissingFact) throw new BadRequestException(`Fixie cannot write a ${kind.replace("_", " ")} here: ${err.message.toLowerCase()}`);
      throw err;
    }
    try {
      // "case": a requested insurance notice is the one the rule would write, not a second one.
      const saved = await this.save(em, null, rec, kind, spec.audience, "case", state, out, false, spec.needs === "stay" && rec.reservation ? await this.unitOfBooking(em, rec.reservation.id) : null, now);
      this.announce(saved!.row, actor);
      return toDocumentDto(saved!.row);
    } catch (err) {
      // Two requests at once: the other one wrote it.
      if (!(err instanceof UniqueConstraintViolationException)) throw err;
      const other = await this.em.fork().findOneOrFail(DocumentSchema, { case: caseId, kind }, { orderBy: { serial: "desc" } });
      return toDocumentDto(other);
    }
  }

  /** Where the booking is now (after a move, the new apartment). */
  private async unitOfBooking(em: EntityManager, reservationId: string): Promise<string> {
    return (await loadStay(em, reservationId)).unit.id;
  }

  private async siblings(em: EntityManager, caseId: string): Promise<Siblings> {
    return new Map((await em.find(DocumentSchema, { case: caseId }, { orderBy: { serial: "asc" } })).map((d) => [d.kind, sib(d)]));
  }

  /** Stay and landlord confirmations read the booking as it is now (after a move: the new apartment). */
  private async render(em: EntityManager, spec: (typeof KINDS)[C.DocumentKind], rec: CaseRecord, s: DocState): Promise<Rendered> {
    if (spec.needs === "stay") {
      if (!rec.reservation) throw new MissingFact("This case has no guest booking");
      return spec.render(await loadStay(em, rec.reservation.id), s);
    }
    return spec.render(rec, s, await this.siblings(em, rec.c.id));
  }

  /** Insert or update; null when nothing changed. `announce` when what the list shows changed. */
  private async save(
    em: EntityManager,
    row: DocumentRow | null,
    rec: CaseRecord,
    kind: C.DocumentKind,
    audience: C.DocumentAudience,
    ref: string,
    s: DocState,
    out: Rendered,
    revive = false,
    unitId: string | null = null,
    now: Date = new Date(),
  ): Promise<{ row: DocumentRow; announce: boolean } | null> {
    const next = { status: s.status, title: out.title, line: out.line, body: out.body, sentAt: s.sentAt, signedAt: s.signedAt, ref };
    // Waiting since it became sendable: set on entering a waiting state, kept while it stays there.
    const waits = s.status === "needs_ok" || s.status === "waiting_lead" || (s.status === "draft" && KINDS[kind].needs === "case" && !!(KINDS[kind] as { sendsFromDraft?: boolean }).sendsFromDraft);
    // (A paper that already waited before this field existed keeps its first writing as the start.)
    const waitingSince = waits ? (row && row.status === s.status ? (row.waitingSince ?? row.createdAt) : now) : null;
    if (row) {
      if (!revive && stored(row) === stored(next)) return null;
      const before = shown(row);
      Object.assign(row, next, { waitingSince }, revive ? { decidedBy: null, decidedAt: null } : {});
      await em.flush();
      return { row, announce: shown(row) !== before };
    }
    const d = em.create(DocumentSchema, {
      id: newId("doc"),
      case: rec.c.id,
      unit: unitId ?? rec.unit.id,
      reservation: rec.reservation?.id ?? null,
      kind,
      audience,
      serial: s.serial,
      createdBy: s.createdBy,
      createdAt: s.writtenAt,
      decidedBy: null,
      decidedAt: null,
      remindedAt: null,
      amountCents: null,
      delivered: null,
      waitingSince,
      ...next,
    });
    await em.flush();
    return { row: d, announce: true };
  }

  /**
   * "Sent" to a guest means the guest gets it. A paper for one guest is Fixie's message in their
   * chat; a building notice is a broadcast, not an answer: a visible system line in the chat of every
   * guest in house in the building (the board and the inbox do not count it as answering anyone).
   */
  private async deliver(kind: C.DocumentKind, body: C.DocumentBody, rec: CaseRecord, actor: C.Actor, now: Date): Promise<{ delivered: number; failed: number }> {
    // Only a paper addressed to the guest goes into the guest's chat: never one for the owner, a
    // supplier, the team or an insurer.
    if (KINDS[kind].audience !== "guest") return { delivered: 0, failed: 0 };
    const text = paperAsText(body, dateLong(now.toISOString(), rec.tz));
    if (kind !== "building_notice") {
      if (!rec.c.conversation || !rec.reservation) return { delivered: 0, failed: 1 };
      try {
        await this.conversations.post(rec.c.conversation.id, { role: "agent", text, audience: "everyone", author: FIXIE_MEMBER }, actor);
        return { delivered: 1, failed: 0 };
      } catch (err) {
        this.log.warn(`${kind} for case ${rec.c.id} did not reach the chat: ${(err as Error).message}`);
        return { delivered: 0, failed: 1 };
      }
    }
    const units = new Map<string, boolean>();
    for (const r of inHouseInBuilding(rec, now)) {
      try {
        const conv = await this.conversations.findOrStart({ reservationId: r.id, channel: "app_chat" }, actor);
        // A paper a person read and approved: it goes out as written, never translated.
        await this.conversations.post(conv.id, { role: "system", text, audience: "everyone", author: FIXIE_MEMBER }, actor);
        units.set(r.unit.id, true);
      } catch (err) {
        this.log.warn(`building notice for ${r.externalId} not delivered: ${(err as Error).message}`);
        if (!units.has(r.unit.id)) units.set(r.unit.id, false);
      }
    }
    const delivered = [...units.values()].filter(Boolean).length;
    return { delivered, failed: units.size - delivered };
  }

  /** A document request's case closes by itself, once, when no paper of it waits any more. */
  private async closeRequestCase(caseId: string): Promise<void> {
    const c = await this.em.fork().findOne(CaseSchema, caseId);
    if (!c || c.kind !== DOCUMENT_REQUEST || c.status === "resolved" || c.status === "closed") return;
    if (await this.em.fork().count(DocumentSchema, { case: caseId, status: { $in: LIVE } })) return;
    await this.cases.setStatus(caseId, "resolved", SYSTEM);
  }

  /** Tell the console to refetch. Published only: not stored, and no listener but the console's stream acts on it. */
  private announce(d: DocumentRow, actor: C.Actor) {
    this.emitter.emit(DOMAIN_EVENT, makeEvent("document.changed", actor, { documentId: d.id, caseId: d.case?.id ?? null, status: d.status }));
  }

  /**
   * A refund of a stay moved (asked, approved, declined, withdrawn, sent): the other refunds of that
   * stay that wait for a lead are written again, so each lead card's totals ("€50 already sent and
   * €150 waiting for a lead for this stay") are the stay's as they are now, whichever case moved.
   */
  private async refreshLeadCards(d: DocumentRow, actor: C.Actor): Promise<void> {
    const reservationId = d.reservation?.id;
    if (d.kind !== "compensation" || !reservationId) return;
    const em = this.em.fork();
    const others = await em.find(DocumentSchema, { reservation: reservationId, kind: "compensation", status: "waiting_lead", id: { $ne: d.id }, case: { $ne: null } });
    for (const o of others) {
      const rec = await loadCase(em, o.case!.id);
      if (!rec) continue;
      const line = (await this.render(em, KINDS[o.kind], rec, this.stateOf(o))).line;
      if (line === o.line) continue;
      o.line = line;
      await em.flush();
      this.announce(o, actor);
    }
  }

  /** One write at a time per case, in order. */
  private serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(work);
    const tail = next.catch(() => undefined);
    this.queues.set(key, tail);
    void tail.then(() => {
      if (this.queues.get(key) === tail) this.queues.delete(key);
    });
    return next;
  }
}

const D_plural = (n: number) => (n === 1 ? "The guests of 1 apartment" : `The guests of ${n} apartments`);

/**
 * The guest's name, a phone number or an email address anywhere in a paper (the record's own places
 * and names aside, as whole words; timestamps aside). The console warns with it; a paper for the
 * owner must pass it to be sent, and the owner portal serves only a paper that passes it.
 */
export function paperPrivacyProblems(body: C.DocumentBody, rec: CaseRecord): string[] {
  // The owners' own insurance policy numbers are on file for the insurer, not a guest's number.
  const policies = [rec.owner.policyNumber, ...rec.owners.map((o) => o.policyNumber)].filter((x): x is string => !!x);
  const safe = [rec.building.address, ...rec.building.address.split(","), rec.unit.idReference, rec.unit.city, rec.owner.name, rec.manager.name, ...rec.owners.map((o) => o.name), ...rec.teams.map((t) => t.name), ...policies]
    .map((x) => x.trim())
    .filter((x) => x.length > 2)
    .sort((a, b) => b.length - a.length)
    .map((x) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(x)}(?=$|[^\\p{L}\\p{N}])`, "giu"));
  const texts = allTexts(body).map((t) => safe.reduce((acc, re) => acc.replace(re, "$1 "), t.replace(ISO_ANYWHERE, " ")));
  return privacyProblems(texts, guestNamesOf(rec));
}
