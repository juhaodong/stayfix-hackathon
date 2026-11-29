import { guestVisitOf } from "./visits/guest-visit.js";
import { roomOf } from "./room.js";
import { firstName } from "./names.js";
import { LockMode } from "@mikro-orm/core";
import { moneyUndecided } from "./refund-ask.js";
import { approvalOf } from "./decisions.js";
import { MESSAGE_ORDER, MESSAGE_ORDER_NEWEST } from "./message-order.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import type * as C from "@stayfix/contracts";
import { FIXIE_MEMBER, OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { answerOf, clearLanguageOf, guestLanguage, languageName, languageOf, newFactsOnly, shortTitle } from "@stayfix/agents";
import { handoverTitle } from "../read/case-view/sentences.js";
import { matchedWords, describe, playbookBySignals, selfHelpSkipped, DANGER_LANGS, EU_EMERGENCY, dangerBySignals, saysGone, dangerComms, dangerLangOf, emergencyFor, isDanger, nextMessage, safetyMessage, saysStillThere, FALLBACK_PLAYBOOK_ID, type DangerComms, type DangerFacts, type DangerLang, PERSON_CALL_RANK, PERSON_CALLS, decide, playbooks, dueBeforeArrival, escalatedLine, factsOnly, fill, followUps, genericGuestComms, getPlaybook, instantiateTicket, playbookFor, scopeToWiden, teamRoles, type CaseFacts, type Playbook, type TicketTemplate } from "@stayfix/playbook";
import { CaseSchema, ConversationMemberSchema, ConversationSchema, type BuildingManagement, type Conversation, EventSchema, MessageSchema, ReservationSchema, TeamSchema, TicketSchema, UnitSchema, type Case, type Reservation, type Ticket } from "../entities/index.js";
import { doneInChat, teamFor } from "./routing.js";
import { endedByMove } from "./moves.js";
import { DEFAULT_CONFIRM_REPLIES, guestViewFacts } from "./guest-view.js";
import { CasesService, PROBLEM_CASES } from "./cases.service.js";
import { ConversationsService } from "./conversations.service.js";
import { problemSince } from "./problem-words.js";
import { EventBus, makeEvent, type Uow } from "./event-bus.js";
import { toReservationDto, toUnitDto } from "./mappers.js";
import { currentSecret, guestDoorCode, logAccess, noteGivenToStay } from "./access-codes.js";
import { staysNow, doorCodeWindowOpen, NO_NIGHTS, OFF_STATES, partyOf } from "./stays.js";
import { appliancesOfUnit, buildingViewOf, doorKindOf, guestUnitOf, PLACE_POPULATE, UNIT_PLACE, unitTimeZone } from "./places.js";
import { withoutClockAsides } from "../dispatcher/reason.js";
import { clockTime, localTimeLabel, timeZoneOf } from "./time.js";
import { etaMissed, guestWork, HANDOVER_STEP, TicketsService, waitedForOf } from "./tickets.service.js";
import { jobNow, type JobNow } from "./job-now.js";
import { loadTeams } from "./people.js";
import { actorStaffId } from "./people.js";

/** Which conversation an agent call belongs to. Set by the api, never by the model. */
export interface ConversationScope {
  conversationId: string;
  reservationId: string;
}

type LoadedCase = Case;
/** Words that tell German from English in a short message about a danger. */
const DE_WORDS = new Set("ich ist nicht und die der das den dem ein eine mein meine bitte kein keine wir mit schnell noch auch jetzt hier im beim bei nach riecht rieche riechen stinkt gasgeruch wasser decke wand rohr geplatzt tropft läuft kommt hilfe wohnung bad küche schlafzimmer überall sehr stark immer sind bin habe".split(" "));
const EN_WORDS = new Set("i it is the an and my we there's there it's smell smells smelling stinks like of here now water ceiling wall pipe burst coming pouring dripping leaking help please kitchen bathroom bedroom everywhere very strong still can i'm".split(" "));
/** The languages a danger's texts are written in by hand; any other gets English. */
/** English or German by the words of a short message, when they tell; null when they do not. */
export function dangerWordsLang(text: string | null): DangerLang | null {
  if (!text) return null;
  const clear = clearLanguageOf(text);
  if (clear) return dangerLangOf(clear);
  const words = text.toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);
  const de = words.filter((w) => DE_WORDS.has(w)).length + (text.match(/[äöüß]/gi)?.length ?? 0);
  const en = words.filter((w) => EN_WORDS.has(w)).length;
  return de === en ? null : de > en ? "de" : "en";
}

/**
 * A false alarm, in words that say there is nothing: "false alarm", "it was the cooking",
 * "es war das Kochen", "Fehlalarm", "Entwarnung", "my mistake". Never "it was the neighbours": a
 * neighbour's flat is a gas danger in the building, a new fact for the team (NEIGHBOUR).
 */
const FALSE_ALARM = /\b(false alarm|it was (just |only )?(the |my )?cooking|my mistake|falscher alarm|fehlalarm|entwarnung|(es )?war (nur |doch )?(das |mein )?kochen)/i;
/** A neighbour's flat, said: a new fact for the team note. */
const NEIGHBOUR = /\b(neighbou?rs?|nachbar\w*)/i;
/** "It's not a false alarm" is not one. */
const NOT_FALSE_ALARM = /\b(not|no|kein|keinen|nicht)( a| an| ein| einen)? (false alarm|falscher alarm|fehlalarm)/i;

/** The rule's messages in a danger turn, in order; `messageId` null when it could not be stored; `caseId` null when nothing was. */
export interface DangerReply {
  caseId: string | null;
  messages: { text: string; messageId: string | null }[];
  /** Handled with nothing to say: the concierge does not run on this message either. */
  silent?: boolean;
}
const CASE_POPULATE = ["reservation", ...PLACE_POPULATE.map((p) => `unit.${p}` as const)] as const;
export { HANDOVER_STEP } from "./tickets.service.js";

/** The building for a job's text: its name and who manages it. Team-facing only. */
function buildingVars(b: LoadedCase["unit"]["building"]) {
  const m = b.management as BuildingManagement | null | undefined;
  return { name: b.name, management: m?.name ?? "the building management", managementPhone: m?.emergencyLine ?? m?.phone ?? "no number on file" };
}

/** Who does the work, as the guest may hear it: a role, never a team or a name. */
const ROLE = teamRoles({ capital: true });
/**
 * The guest said it is not fixed and the job went back to the one who did it, by the job's
 * kind: on-site work ("It is back with the technician who worked on it. …"), work done in the chat.
 */
const notFixedBackLine = (job: Pick<Ticket, "team"> | Pick<C.Ticket, "team">): string =>
  doneInChat(job) ? genericGuestComms.notFixedBackInChat : fill(genericGuestComms.notFixedBackOnSite, { role: ROLE[job.team].replace(/^An? /, "").toLowerCase() });
export type ConfirmOutcome = "confirmed" | "reopened" | "person_called";

/** The guest's messages after Fixie's "is it fixed?" (the rule line that is the status line now). */
export function afterQuestionMessages<T extends { role: string; text: string; audience: string; ruleLine?: boolean | null; kind?: string | null; createdAt: Date }>(said: readonly T[], status: string | null): T[] {
  if (!status) return [];
  const i = said.findLastIndex((m) => m.role === "agent" && m.audience === "everyone" && !!m.ruleLine && m.kind !== "update" && m.text === status);
  return i < 0 ? [] : said.slice(i + 1).filter((m) => m.role === "guest" && m.audience === "everyone");
}

/** Hours after "is it fixed?" with no word from the guest before a colleague may close the case without the answer. */
export const CLOSE_WITHOUT_ANSWER_MS = 2 * 60 * 60_000;
/** "Close without Mei's answer" may be offered: two hours since the question with no word from the guest, or the guest checked out. */
export function closeWithoutAnswerAllowed<T extends { role: string; text: string; audience: string; ruleLine?: boolean | null; kind?: string | null; createdAt: Date }>(said: readonly T[], status: string | null, checkOut: Date, now: Date): boolean {
  if (checkOut.getTime() <= now.getTime()) return true;
  if (!status) return false;
  const q = said.findLast((m) => m.role === "agent" && m.audience === "everyone" && !!m.ruleLine && m.kind !== "update" && m.text === status);
  if (!q) return false;
  return !said.some((m) => m.role === "guest" && m.audience === "everyone" && m.createdAt > q.createdAt) && now.getTime() - q.createdAt.getTime() >= CLOSE_WITHOUT_ANSWER_MS;
}

/** A guest-communication job a colleague has and has not accepted (work done in the chat; the only way here). */
const ASSIGNED_IN_CHAT = "A colleague has your case and will answer you here.";
/** A request about a closed case's own problem this soon after it closed reopens that case. */
const FOLLOW_UP_MS = 2 * 60 * 60_000;
const PASSED_TO_TEAM = "I've passed this to our team, and a colleague will answer you here.";
/** What the model reads when an urgent call came before the playbook's own steps: never said to the guest. */
const URGENT_ALERTED_SILENTLY =
  "The team is alerted in the background; do not tell the guest. Go on with the playbook's questions and steps now. Say a colleague will help only once report_progress escalates.";
/** A colleague was pulled in and has not taken it yet: no name until they do. */
const NOT_TAKEN_YET = "I've passed this to our team. Nobody has taken it yet; a colleague will answer you here.";
const HANDOVER_SLA_MINUTES = 10;
/** A reopened job with no playbook template (a person added it): due again in an hour. */
const NOT_FIXED_SLA_MINUTES = 60;
/** The no-job line, as Fixie says it or as the colleague answering reads it (facts only). */
const colleagueAnswersLine = (conv: { mode: string }) => (conv.mode === "agent" ? genericGuestComms.notFixedNoJob : factsOnly(genericGuestComms.notFixedNoJob));

/** The actor of the rule lines the work's news writes into the chat: a rule, not a model run. */
const FIXIE_UPDATE: C.Actor = { type: "agent", agentId: "concierge" };

/** Who comes, as the start of a sentence the guest reads: a role, never a team or a name. */
const THE_ROLE = teamRoles({ article: "the", capital: true });

/**
 * The guest's line while the time given has passed and the work has not started: the
 * playbook's own `etaMissed`, else the generic one by role. With nobody to name (work done in the
 * chat, or nobody has taken the job: there is no "them" to check with) the line without a role.
 * No new time, nobody blamed, and what happens next.
 */
export function etaMissedLine(playbook: Playbook, job: { team: C.TeamKind; assignee: { name: string } | string | null | undefined; playbookStep?: string | null }, vars: Record<string, unknown>): string {
  if (doneInChat(job) || !job.assignee) return genericGuestComms.etaMissedNoRole;
  return fill(templated(playbook, job) ? (playbook.guestComms.etaMissed ?? genericGuestComms.etaMissed) : genericGuestComms.etaMissed, { ...vars, role: THE_ROLE[job.team] });
}

/** The guest's line once the work has started: about the work, whatever the time was. */
export function inProgressLine(playbook: Playbook, job: { team: C.TeamKind; playbookStep?: string | null }, vars: Record<string, unknown>): string {
  if (doneInChat(job)) return genericGuestComms.inProgressInChat;
  return fill(templated(playbook, job) ? (playbook.guestComms.inProgress ?? genericGuestComms.inProgress) : genericGuestComms.inProgress, { ...vars, role: THE_ROLE[job.team] });
}

/** Words, not values: translated with the line. */
const ROLE_VARIABLES = new Set(["role", "theRole", "aRole"]);
/** What `vars` says when it knows nothing: not a value of this case. */
const VAR_DEFAULTS = new Set(["the team", "unknown model", ""]);

/**
 * The values the system filled into a guest line: every text `vars` holds (an apartment's
 * code or name, an appliance, a name) that appears in the line, except who comes by role (words of
 * the sentence). Masked when the line is translated, so the cached sentence carries none of them.
 */
export function filledValuesIn(line: string, vars: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key: string) => {
    if (typeof v === "string") {
      if (!ROLE_VARIABLES.has(key) && !VAR_DEFAULTS.has(v) && v.length >= 2 && line.includes(v)) out.push(v);
    } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(vars, "");
  return [...new Set(out)];
}

/** The day a part arrives, in words the translator carries over: "Monday 30 November". */
const partDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const PART_PREFIX = genericGuestComms.holdForPartNoDay.split(" and ")[0]!;

/** The job comes from one of the playbook's templates: its words fit it. A job a person added does not. */
const templated = (playbook: Playbook, job: { playbookStep?: string | null }) => !!job.playbookStep && playbook.tickets.some((t) => t.id === job.playbookStep);

/**
 * The words for the job the guest waits for: the playbook's own for a job from its
 * templates; for a job a person added by hand, the generic lines by the team's role (a technician,
 * a cleaner, a colleague in the chat), since no playbook text knows what that job is.
 */
export function jobComms(playbook: Playbook, job: { team: C.TeamKind; playbookStep?: string | null }): Pick<Playbook["guestComms"], "escalated" | "ticketAcknowledged" | "etaSet" | "resolvedCheck"> {
  if (templated(playbook, job)) return playbook.guestComms;
  const chat = doneInChat(job);
  const roles = { role: ROLE[job.team], theRole: THE_ROLE[job.team] };
  const g = genericGuestComms;
  // {eta} stays for the caller to fill.
  const keep = (t: string) => fill(t, { ...roles, eta: "{eta}" });
  return {
    escalated: chat ? g.escalatedInChat : fill(g.escalatedByRole, { aRole: ROLE[job.team].replace(/^A/, "a") }),
    ticketAcknowledged: keep(chat ? g.ticketAcknowledgedInChat : g.ticketAcknowledgedByRole),
    etaSet: keep(chat ? g.etaSetInChat : g.etaSetByRole),
    resolvedCheck: keep(chat ? g.resolvedCheckInChat : g.resolvedCheckByRole),
  };
}

/** The values filled into a guest view's status line, kept beside the view, read with it, never sent. */
export const statusValuesOf = new WeakMap<object, string[]>();

/**
 * The fixed lines the rules say to guests, exactly those that go through the translator's
 * `fixed()`: the status lines and Fixie's updates (escalated, taken, a time, late, under way, done and
 * the confirm question, the generic lines by each team's role, assigned, on hold, a time withdrawn,
 * fixed), with a time filled in (its numbers are masked when translated, so any time will do). Not
 * `acknowledge` or `selfServeIntro`: those only appear inside Fixie's own replies. A line that names
 * the apartment, the appliance or the case is left out (its values are masked at delivery anyway).
 */
export function fixedGuestLines(): string[] {
  const out = new Set<string>();
  const add = (template: string | undefined, vars: Record<string, unknown> = {}) => {
    if (!template) return;
    const line = fill(template, { eta: "12:00", ...vars });
    if (!/\{[\w.]+\}/.test(line)) out.add(line);
  };
  const teams = Object.keys(ROLE) as C.TeamKind[];
  for (const p of playbooks) {
    const gc = p.guestComms;
    for (const t of [gc.escalated, gc.ticketAcknowledged, gc.etaSet, gc.resolvedCheck]) add(t);
    for (const team of new Set(p.tickets.map((t) => t.team))) {
      add(gc.etaMissed ?? genericGuestComms.etaMissed, { role: THE_ROLE[team] });
      add(gc.inProgress ?? genericGuestComms.inProgress, { role: THE_ROLE[team] });
    }
  }
  const g = genericGuestComms;
  for (const team of teams) {
    const roles = { role: ROLE[team], theRole: THE_ROLE[team], aRole: ROLE[team].replace(/^A/, "a") };
    for (const t of [g.escalatedByRole, g.ticketAcknowledgedByRole, g.etaSetByRole, g.resolvedCheckByRole, g.etaMissed, g.inProgress]) add(t, roles);
    if (team !== "guest_communication") add(g.notFixedBackOnSite, { role: ROLE[team].replace(/^An? /, "").toLowerCase() });
  }
  for (const t of [g.resolvedConfirmed, g.resolvedByStaff, g.timeWithdrawn, g.etaMissedNoRole, g.inProgressInChat, g.escalatedInChat, g.ticketAcknowledgedInChat, g.etaSetInChat, g.resolvedCheckInChat]) add(t);
  // the chat job's line, the hold in its parts, "not fixed", the approval, the answers to a tap, a close without the answer.
  add(ASSIGNED_IN_CHAT);
  add(PASSED_TO_TEAM);
  add(NOT_TAKEN_YET);
  for (const why of [g.holdForApproval, g.holdGeneric, g.holdForPartNoDay]) for (const gone of [g.holdTimeGone, null]) add([why, gone, g.holdNext].filter(Boolean).join(" "));
  // A part's day in words differs by date: the coming week's, so a hold said this week is warm.
  for (let d = 0; d < 7; d++) for (const gone of [g.holdTimeGone, null]) add([fill(g.holdForPart, { day: partDay(new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10)) }), gone, g.holdNext].filter(Boolean).join(" "));
  for (const t of [g.notFixedBackInChat, g.notFixedBackLocal, g.notFixedNoJob, g.approvedNoTime, g.newTime, g.newTimeInChat, g.closedUnconfirmed, g.answerNoted, g.answerAfterClosed, g.answerWhileOpen]) add(t, { was: "11:00" });
  // While Fixie answers, the reply to "No" starts with the apology.
  for (const line of [...out]) if (line.startsWith("It is back with")) out.add(`${g.notFixedSorry} ${line}`);
  // While a colleague answers, each line in its facts-only form.
  for (const line of [...out]) {
    const facts = factsOnly(line);
    if (facts) out.add(facts);
  }
  return [...out];
}

/**
 * The confirm answers with the question they answer, as it is asked: a playbook's own job
 * asks its `resolvedCheck`; a job a person added asks the generic one by role. Its answers are
 * the playbook's, else the default two.
 */
export function fixedConfirmAnswers(): { text: string; context: string }[] {
  const out = new Map<string, { text: string; context: string }>();
  const put = (text: string, context: string) => out.set(`${text}\n${context}`, { text, context });
  const g = genericGuestComms;
  for (const p of playbooks) {
    const answers = [p.guestComms.confirmYes ?? DEFAULT_CONFIRM_REPLIES[0], p.guestComms.confirmNo ?? DEFAULT_CONFIRM_REPLIES[1]];
    const questions = new Set<string>();
    for (const team of new Set(p.tickets.map((t) => t.team))) questions.add(fill(p.guestComms.resolvedCheck, { theRole: THE_ROLE[team] }));
    for (const team of Object.keys(ROLE) as C.TeamKind[]) questions.add(fill(g.resolvedCheckByRole, { theRole: THE_ROLE[team] }));
    questions.add(g.resolvedCheckInChat);
    for (const q of questions) if (!/\{[\w.]+\}/.test(q)) for (const a of answers) put(a, q);
  }
  return [...out.values()];
}

/**
 * The case lifecycle the agents drive: gather facts → ask the playbook → open tickets.
 * Decisions come from @stayfix/playbook; this service only collects facts and writes.
 */
/**
 * Nobody has accepted the work the guest waits for (or there is none): to do, whoever it is given to
 * (assigned and not accepted is "We're on it", never "a technician has your case"), except
 * work done in the chat given to a colleague, who answers the guest themselves.
 */
const untaken = (visit: Pick<Ticket, "status" | "assignee" | "team"> | null): boolean => !visit || (visit.status === "todo" && (!visit.assignee || !doneInChat(visit)));

/**
 * The guest's line is the escalation's: nobody has the work and no time is set on it (a
 * time is told, item 7). A job blocked before anyone took it is not untaken: the delay line.
 */
export const escalationLineFor = (visit: Pick<Ticket, "status" | "assignee" | "eta" | "team"> | null): boolean => untaken(visit) && !visit?.eta;

/** One sentence: trimmed, ends with a full stop; null when empty. */
function asSentence(text: string | undefined): string | null {
  const t = text?.replace(/\s+/g, " ").trim();
  if (!t) return null;
  return /[.!?]$/.test(t) ? t : `${t}.`;
}
/** The reason for the team: one sentence, at most 160 characters, cut at a word. */
function capReason(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= 160 ? t : `${t.slice(0, 159).replace(/\s+\S*$/, "")}…`;
}

@Injectable()
export class CaseWorkflowService {
  private readonly log = new Logger(CaseWorkflowService.name);
  /** A danger reported in a turn whose unit of work failed: opened on the guest's next message, whatever it says. */
  private readonly unraised = new Map<string, string>();
  /** The rule's messages of a turn in which the model opened a danger case (raiseDanger → takeRaised). */
  private readonly raised = new Map<string, DangerReply>();

  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly cases: CasesService,
    private readonly tickets: TicketsService,
    private readonly conversations: ConversationsService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Full context for staff and staff-side agents. */
  async reservationContext(reservationId: string, now = new Date()): Promise<C.ReservationContext> {
    const em = this.em.fork();
    const r = await em.findOneOrFail(ReservationSchema, reservationId, { populate: UNIT_PLACE });
    const next = await this.nextArrival(em, r.unit.id, r.id, r.checkInAt);
    return {
      reservation: toReservationDto(r),
      // Staff-side agents: never the door code; the Wi-Fi password only while this guest stays,
      // and every such reveal is logged.
      unit: toUnitDto(r.unit, { wifi: await this.wifiForStaffAgent(em, r, now) }),
      building: buildingViewOf(r.unit.building),
      nextArrival: next ? toReservationDto(next) : null,
      openTickets: await this.tickets.list({ unitId: r.unit.id, status: "open" }),
      localTime: localTimeLabel(now, unitTimeZone(r.unit)),
    };
  }

  /** The Wi-Fi password for a staff-side agent's context: only while the guest stays, one log row each time. */
  private async wifiForStaffAgent(em: EntityManager, r: Reservation, now: Date): Promise<string | null> {
    if (!staysNow(r, now)) return null;
    const wifi = await currentSecret(em, r.unit.id, "wifi", now);
    if (!wifi) return null;
    logAccess(em, { unitId: r.unit.id, which: "wifi", kind: "shown", reservationId: r.id, detail: `The Wi-Fi password was given to a staff-side assistant for ${r.externalId}.`, at: now });
    await em.flush();
    return wifi;
  }

  /** The same for a case without a guest (a team case): the apartment, its building and what is open there. */
  async unitContext(unitId: string, now = new Date()): Promise<Omit<C.ReservationContext, "reservation"> & { reservation: null }> {
    const em = this.em.fork();
    const u = await em.findOneOrFail(UnitSchema, unitId, { populate: PLACE_POPULATE });
    const next = await em.findOne(ReservationSchema, { unit: u.id, checkInAt: { $gte: now }, lifecycleState: { $nin: OFF_STATES } }, { orderBy: { checkInAt: "asc" } });
    return {
      reservation: null,
      // No guest: no secret at all.
      unit: toUnitDto(u),
      building: buildingViewOf(u.building),
      nextArrival: next ? toReservationDto(next) : null,
      openTickets: await this.tickets.list({ unitId: u.id, status: "open" }),
      localTime: localTimeLabel(now, unitTimeZone(u)),
    };
  }

  /**
   * The open case whose "is it fixed?" the guest's latest message answers: of each open case
   * at its confirm stage, the most recent time we asked it, when the guest has not answered since
   * (whatever was said after it: a status update about the other case does not count); the most
   * recent of those. None asked: null.
   */
  async askedFixedCaseOf(conversationId: string, em: EntityManager = this.em.fork()): Promise<LoadedCase | null> {
    const open = await em.find(CaseSchema, { conversation: conversationId, status: { $nin: ["resolved", "closed"] }, ...PROBLEM_CASES }, { orderBy: { createdAt: "desc" }, populate: CASE_POPULATE });
    if (!open.length) return null;
    const said = await em.find(MessageSchema, { conversation: conversationId, audience: "everyone", role: { $in: ["guest", "agent", "staff"] } }, { orderBy: { createdAt: "asc" }, fields: ["role", "text", "createdAt"] });
    let best: { c: LoadedCase; at: number } | null = null;
    for (const c of open) {
      if ((await this.guestCaseView(c.id, em)).stage !== "confirm") continue;
      const p = playbookFor(c.playbookId);
      const asks = [fill(p.guestComms.resolvedCheck, this.vars(c, p)), ...(p.danger ? DANGER_LANGS.map((l) => fill(p.danger!.texts[l].comms.resolvedCheck, this.vars(c, p, {}, l))) : [])];
      const visits = await em.find(TicketSchema, { case: c.id, guestFacing: true }, { fields: ["playbookStep", "team"] });
      for (const v of visits) asks.push(fill(jobComms(p, v).resolvedCheck, this.vars(c, p)));
      const at = said.findLastIndex((m) => m.role !== "guest" && asks.some((a) => m.text.includes(a)));
      if (at < 0) continue;
      // Answered since: a guest message after it before the latest one.
      if (said.slice(at + 1).filter((m) => m.role === "guest").length > 1) continue;
      if (!best || at > best.at) best = { c, at };
    }
    return best?.c ?? null;
  }

  /**
   * The open case a guest's message is about, when two are open (a danger beside another):
   * the case whose "is it fixed?" it answers; else the danger; else the newest.
   */
  async answeringCaseOf(conversationId: string, em: EntityManager = this.em.fork()): Promise<C.Case | null> {
    const open = await em.find(CaseSchema, { conversation: conversationId, status: { $nin: ["resolved", "closed"] }, ...PROBLEM_CASES }, { orderBy: { createdAt: "desc" } });
    if (open.length <= 1) return open[0] ? this.cases.get(open[0].id) : null;
    const asked = await this.askedFixedCaseOf(conversationId, em);
    const danger = open.find((c) => isDanger(c.playbookId));
    if (asked ?? danger) return this.cases.get((asked ?? danger)!.id);
    const said = (await this.lastGuestText(conversationId)) ?? "";
    const named = open.filter((c) => c.playbookId && c.playbookId !== FALLBACK_PLAYBOOK_ID && matchedWords(playbookFor(c.playbookId), said).length);
    return this.cases.get((named.length === 1 ? named[0]! : open[0]!).id);
  }

  /**
   * The guest says it is fixed (confirm_fixed). The case whose "is it fixed?" they answer is resolved;
   * with none asked and no danger open, the newest open case. While a danger is open, nothing is closed
   * on the guest's word unless it was asked: any other attempt changes nothing, says so in a
   * result the model reads (`refused`), and a team-only note says what the guest wrote.
   */
  async confirmByGuest(conversationId: string, actor: C.Actor): Promise<C.GuestCaseView & { refused?: string; done?: string }> {
    const em = this.em.fork();
    const asked = await this.askedFixedCaseOf(conversationId, em);
    const open = await em.find(CaseSchema, { conversation: conversationId, status: { $nin: ["resolved", "closed"] }, ...PROBLEM_CASES }, { orderBy: { createdAt: "desc" }, populate: CASE_POPULATE });
    // With a danger open, only a question asked is confirmed: "It's fine now" about nothing asked closes
    // nothing, the hot water beside the gas included. Without one, the newest open case, as before.
    const danger = open.find((c) => isDanger(c.playbookId));
    // A danger at its own confirm stage was marked done and asked (its status line asks, whatever was said
    // since, "Still waiting" included): the guest's word answers it.
    const dangerAsked = danger && (await this.guestCaseView(danger.id)).stage === "confirm" ? danger : null;
    let target = asked ?? (danger ? dangerAsked : (open[0] ?? null));
    // Two ordinary problems open: the one asked about, else the one at its confirm stage, else the one the
    // guest's words name, else the one whose steps the guest answers; still unclear, nothing closes and Fixie asks which.
    if (!asked && !danger && open.length > 1) {
      const views = await Promise.all(open.map(async (c) => ({ c, view: await this.guestCaseView(c.id) })));
      const atConfirm = views.filter((v) => v.view.stage === "confirm");
      const said = (await this.lastGuestText(conversationId)) ?? "";
      const named = open.filter((c) => c.playbookId && c.playbookId !== FALLBACK_PLAYBOOK_ID && matchedWords(getPlaybook(c.playbookId) ?? playbookFor(c.playbookId), said).length);
      // The steps Fixie gave in the reply right before the guest's message: the guest answers those.
      const guestSaidSince = (at: Date) => em.count(MessageSchema, { conversation: conversationId, role: "guest", audience: "everyone", createdAt: { $gt: at } });
      const answeredSteps = (
        await Promise.all(open.map(async (c) => ((c.status === "triage" || c.status === "self_serve") && c.stepsHandedAt && (await guestSaidSince(c.stepsHandedAt)) === 1 ? [c] : [])))
      ).flat();
      const pick = atConfirm.length === 1 ? atConfirm[0]!.c : named.length === 1 ? named[0]! : answeredSteps.length === 1 ? answeredSteps[0]! : null;
      if (!pick) {
        const which = open.map((c) => getPlaybook(c.playbookId)?.title ?? c.summary).join(" or ");
        return { ...(await this.guestCaseView(open[0]!.id)), refused: `Nothing was closed: two problems are open (${which}). Ask the guest, in their words, which one works now.` };
      }
      target = pick;
    }
    if (!target) {
      if (!danger) throw new NotFoundException("No open case in this conversation. Call open_case first.");
      const said = (await this.lastGuestText(conversationId)) ?? "";
      const first = danger.reservation?.guest.fullName.split(" ")[0] ?? "The guest";
      await this.bus.run(async (uow) =>
        this.fixieNote(
          await uow.em.findOneOrFail(CaseSchema, danger.id, { populate: CASE_POPULATE }),
          `${first} wrote “${said.trim().slice(0, 200)}”; Fixie was asked to close a case on it. Nothing was changed: while a danger is open, a case closes on the guest's word only once its job is marked done and they were asked.`,
          actor,
          uow,
        ),
      );
      return {
        ...(await this.guestCaseView(danger.id)),
        refused: "Nothing was closed: a colleague checks it first and then asks you here. Until then, please keep to the safety instructions.",
      };
    }
    if (!asked) {
      // Nothing asked: the guest's word closes a case only while they try the steps alone.
      const view = await this.guestCaseView(target.id);
      const selfServe = (target.status === "triage" || target.status === "self_serve") && !view.progress;
      if (view.stage !== "confirm" && !selfServe) {
        const said = (await this.lastGuestText(conversationId)) ?? "";
        const first = target.reservation?.guest.fullName.split(" ")[0] ?? "The guest";
        const settled = await this.settleOnGuestWord(target.id, first, said, actor);
        if (settled) return { ...(await this.guestCaseView(target.id)), ...settled };
        await this.bus.run(async (uow) =>
          this.fixieNote(await uow.em.findOneOrFail(CaseSchema, target.id, { populate: CASE_POPULATE }), `${first} says it works now: “${said.trim().slice(0, 200)}”. The job is still open: check and close it.`, actor, uow),
        );
        return {
          ...view,
          refused:
            "Nothing was closed: the guest's word alone does not close it while a colleague has work open on it. Be glad with the guest that it works again and thank them; say a colleague from our team will check it and close it. Never mention jobs, status lines or anything being marked done.",
        };
      }
    }
    const checked = target.status;
    const resolved = await this.bus.run(async (uow) => {
      const c = await uow.em.findOneOrFail(CaseSchema, target.id, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
      if (c.status !== checked) return false;
      await this.resolve({ caseId: c.id, guestConfirmed: true }, actor, uow);
      // Never escalated: an urgent hand-over raised while the guest still tried the steps is no longer needed, unless someone took it
      // or it also carries a money request still undecided (one hand-over per case keeps the strongest kind).
      if ((checked === "triage" || checked === "self_serve") && !(await moneyUndecided(uow.em, c.id))) {
        const silent = await uow.em.find(TicketSchema, { case: c.id, playbookStep: HANDOVER_STEP, handoverKind: "urgent", status: { $in: OPEN_TICKET_STATUSES }, assignee: null });
        for (const t of silent) await this.tickets.changeStatus(t.id, { to: "cancelled", reason: "The guest says it works now; nobody had taken the urgent hand-over." }, actor, uow);
      }
      return true;
    });
    if (!resolved) return { ...(await this.guestCaseView(target.id)), refused: "Nothing was closed: the case changed a moment ago. Tell the guest a colleague from our team will check it." };
    return this.guestCaseView(target.id);
  }

  /**
   * The guest says it works again while the case still has work open. Only the case's own repair for
   * the symptom is cancelled on their word, and only while nobody has taken it: the playbook's first
   * job of a team, for this flat or stay, not due before the next arrival, carrying no insurance
   * notice, not a sub-job. Everything else (a building's repair, a lock change, a check before the next
   * guest, work someone has taken) stays open: the room asks whether it is still needed and Fixie
   * suggests cancelling it. With nothing left open the case is resolved and `done` tells Fixie what to
   * say. Null when the case has no work of a team (the old path decides).
   */
  private async settleOnGuestWord(caseId: string, first: string, said: string, actor: C.Actor): Promise<{ done: string } | { refused: string } | null> {
    const em = this.em.fork();
    const c = await em.findOneOrFail(CaseSchema, caseId, { populate: CASE_POPULATE });
    const work = (await em.find(TicketSchema, { case: caseId, status: { $nin: ["done", "cancelled"] } })).filter((t) => t.playbookStep !== HANDOVER_STEP && t.team !== "guest_communication");
    if (!work.length) return null;
    const own = (c.playbookId ? playbookFor(c.playbookId) : undefined)?.tickets.find((t) => t.team !== "guest_communication");
    const ownRepair = (t: Ticket) =>
      !!own && t.playbookStep === own.id && own.scope !== "building" && !own.dueBeforeNextArrivalMinutes && !own.insuranceNotice && t.scope.kind !== "building" && !t.parentId && !t.assignee;
    const cancel = work.filter(ownRepair);
    const ask = work.filter((t) => !ownRepair(t));
    if (cancel.length)
      await this.bus.run(async (uow) => {
        for (const t of cancel) await this.tickets.changeStatus(t.id, { to: "cancelled", reason: `${first} reports it is fixed` }, actor, uow);
      });
    if (!ask.length) {
      await this.resolve({ caseId, guestConfirmed: true }, actor);
      return { done: "The case is closed and the visit nobody had taken yet is cancelled. Be glad with the guest, say the visit is cancelled and they can write here if it stops working again." };
    }
    const takers = [...new Set(ask.flatMap((t) => (t.assignee ? [t.assignee.name.split(" ")[0]] : [])))];
    await this.bus.run(async (uow) => {
      await this.conversations.post(
        c.conversation.id,
        { role: "agent", text: `${takers.length ? `${takers.join(" and ")}: ` : ""}${first} says it works now (“${said.trim().slice(0, 160)}”). Is ${ask.map((t) => t.key).join(" and ")} still needed?`, audience: "team" },
        actor,
        uow,
      );
    });
    // Imported when needed: suggestions import relocation, which imports this file.
    const { SuggestionsService } = await import("./suggestions.service.js");
    const suggestions = this.moduleRef?.get(SuggestionsService, { strict: false });
    if (!suggestions) this.log.warn(`No suggestions service: "cancel" not suggested for ${ask.map((t) => t.key).join(", ")}`);
    else for (const t of ask) await suggestions.propose(caseId, { kind: "status", ticketKey: t.key, to: "cancelled" }, `${first} says it works now.`, actor);
    const what = cancel.length ? "The visit nobody had taken is cancelled; a colleague is asked whether the rest is still needed." : "Nothing was closed yet: a colleague is asked whether the remaining work is still needed.";
    return {
      refused: `${what} Be glad with the guest that it works again; say a colleague will confirm and close it here. Never mention jobs or anything being marked done.`,
    };
  }

  /** What the guest-facing agent may know (see GuestSafeContext). `codes: false`: the apartment does not let Fixie share them. */
  async guestContext(scope: ConversationScope, now = new Date(), opts: { codes?: boolean } = {}): Promise<C.GuestSafeContext> {
    const em = this.em.fork();
    const r = await em.findOneOrFail(ReservationSchema, scope.reservationId, { populate: UNIT_PLACE });
    const tz = unitTimeZone(r.unit);
    const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d); // YYYY-MM-DD
    const next = await this.nextArrival(em, r.unit.id, r.id, r.checkInAt);
    const open = await this.answeringCaseOf(scope.conversationId, em);
    // the move and the last case's outcome are facts, so the concierge never reads the stay
    // in the new apartment as if it had always been there, or "no open case" as "nothing was done".
    const move = await this.lastMove(scope, em);
    const lastCase = open ? null : await this.lastCaseOf(scope.conversationId, em);
    const wordsSince = await problemSince(em, scope.conversationId, open?.id ?? null, move?.at);
    // The secrets: the door code from check-in day on; the Wi-Fi password only while the guest
    // stays. The first time each is given to this stay, the access log says so (never the code).
    // Only to a stay that is on now: from its check-in day to its check-out, never cancelled or checked out,
    // and the code valid for that stay: before check-in time, the one valid at check-in (a code changing at
    // the turnover is the new guest's), never one set for after they leave. The keybox code likewise.
    const doorOpen = opts.codes !== false && doorCodeWindowOpen(r, now, tz);
    const codesAt = now.getTime() < r.checkInAt.getTime() ? r.checkInAt : now;
    const door = doorOpen ? await guestDoorCode(em, { id: r.id, unitId: r.unit.id }, codesAt) : null;
    const keybox = doorOpen ? await currentSecret(em, r.unit.id, "keybox", codesAt) : null;
    const wifi = opts.codes !== false && staysNow(r, now) ? await currentSecret(em, r.unit.id, "wifi", now) : null;
    const given = { unitId: r.unit.id, reservationId: r.id, reservationCode: r.externalId, how: "stay" as const, at: now };
    if (door) await noteGivenToStay(em, { ...given, which: "door" });
    if (keybox) await noteGivenToStay(em, { ...given, which: "keybox" });
    if (wifi) await noteGivenToStay(em, { ...given, which: "wifi" });
    if (door || keybox || wifi) await em.flush();
    return {
      reservation: {
        code: r.externalId,
        guestName: r.guest.fullName,
        language: r.guest.preferredLanguage,
        checkIn: r.checkInAt.toISOString(),
        checkOut: r.checkOutAt.toISOString(),
        guests: partyOf(r),
        composition: r.guest.composition,
      },
      unit: guestUnitOf(r.unit, { wifi, door, keybox }),
      nextArrivalAt: next?.checkInAt.toISOString() ?? null,
      activeCase: open ? await this.guestCaseView(open.id) : null,
      localTime: localTimeLabel(now, tz),
      ...(move ? { movedFrom: { apartment: move.from, at: move.at.toISOString(), because: move.because } } : {}),
      ...(lastCase ? { lastCase } : {}),
      ...(wordsSince ? { wordsSince } : {}),
    };
  }

  /**
   * The latest move of this stay (`reservation.relocated`), with the apartments by name and the
   * problem that caused it by its playbook's title. Null when the stay was never moved.
   */
  async lastMove(scope: ConversationScope, em: EntityManager = this.em.fork()): Promise<{ at: Date; caseId: string | null; from: string; to: string; because: string | null } | null> {
    // By the reservation (the stay is what moved), not by the conversation the event was written in.
    const rows = await em.find(EventSchema, { type: "reservation.relocated", payload: { reservationId: scope.reservationId } }, { orderBy: { at: "desc" }, limit: 1 });
    const e = rows.map((r) => ({ at: r.at, p: r.payload })).find((x) => x.p.type === "reservation.relocated" && x.p.reservationId === scope.reservationId);
    if (!e || e.p.type !== "reservation.relocated") return null;
    const { fromUnitId, toUnitId, caseId } = e.p;
    const units = await em.find(UnitSchema, { id: { $in: [fromUnitId, toUnitId] } });
    const name = (id: string) => units.find((u) => u.id === id)?.name ?? "the previous apartment";
    const c = caseId ? await em.findOne(CaseSchema, caseId, { fields: ["playbookId"] }) : null;
    return { at: e.at, caseId, from: name(fromUnitId), to: name(toUnitId), because: c ? (getPlaybook(c.playbookId)?.title ?? null) : null };
  }

  /** Where the guest's words about this case start, given the stay's latest move (the caller asked for it once). */
  async wordsSince(conversationId: string, caseId: string | null, movedAt?: Date | null): Promise<string | null> {
    return problemSince(this.em.fork(), conversationId, caseId, movedAt);
  }

  /** The conversation's latest problem when it is over, and how it ended for the guest. */
  private async lastCaseOf(conversationId: string, em: EntityManager): Promise<NonNullable<C.GuestSafeContext["lastCase"]> | null> {
    const c = await this.cases.latestCaseOf(conversationId);
    if (!c || (c.status !== "resolved" && c.status !== "closed")) return null;
    const rows = await em.find(EventSchema, { caseId: c.id, type: { $in: ["reservation.relocated", "case.status_changed"] } }, { orderBy: { at: "asc" } });
    const over = (s: C.CaseStatus) => s === "resolved" || s === "closed";
    // The end: the last step from an open status into resolved or closed (closing a resolved case is no news).
    const end = rows.filter((r) => r.payload.type === "case.status_changed" && !over(r.payload.from) && over(r.payload.to)).at(-1);
    const endedTo = end?.payload.type === "case.status_changed" ? end.payload.to : c.status;
    const outcome = endedByMove(rows.map((r) => r.payload)) ? "moved" : endedTo === "resolved" ? "fixed" : "closed";
    const title = getPlaybook(c.playbookId)?.title ?? "Something else";
    const meaning = {
      moved: `The guest was moved to another apartment because of this problem (${title}). The case is over for them: they live in the new apartment now, and the repair of the old apartment goes on without them.`,
      fixed: `This problem (${title}) was fixed and the case is over.`,
      closed: `A colleague closed this case (${title}).`,
    }[outcome];
    return { playbookId: c.playbookId ?? FALLBACK_PLAYBOOK_ID, title, outcome, endedAt: end?.at.toISOString() ?? null, meaning };
  }

  /**
   * The conversation's latest case ended by a move and no case is open: when the guest was
   * moved, for which kind of problem, and what the guest last wrote since, so open_case does not open
   * that problem again unasked. Null otherwise.
   */
  async afterMove(conversationId: string): Promise<{ at: Date; playbookId: string; lastGuestText: string | null } | null> {
    if (await this.cases.openCaseOf(conversationId)) return null;
    const latest = await this.cases.latestCaseOf(conversationId);
    if (!latest) return null;
    const em = this.em.fork();
    if (!(await this.closedByMove(em, latest.id))) return null;
    const move = await em.findOne(EventSchema, { caseId: latest.id, type: "reservation.relocated" }, { orderBy: { at: "desc" } });
    if (!move) return null;
    const last = await em.findOne(MessageSchema, { conversation: conversationId, role: "guest", audience: "everyone", createdAt: { $gt: move.at } }, { orderBy: MESSAGE_ORDER_NEWEST });
    return { at: move.at, playbookId: latest.playbookId ?? FALLBACK_PLAYBOOK_ID, lastGuestText: last?.text ?? null };
  }


  /**
   * The guest's view of a case. ETA only from tickets the guest waits for. "visit" only when
   * someone comes: work done in the chat (guest communication) stays "working".
   */
  async guestCaseView(caseId: string, em: EntityManager = this.em.fork()): Promise<C.GuestCaseView> {
    const c = await em.findOneOrFail(CaseSchema, caseId, { populate: ["unit", "unit.manager"] });
    const visit = await this.visitOf(em, caseId);
    const open = visit && OPEN_TICKET_STATUSES.includes(visit.status);
    const over = c.status === "resolved" || c.status === "closed";
    // Over because the guest was moved: "moved", never "fixed" (the repair stays with the old apartment).
    // Reopened after the move and closed again is "fixed".
    const moved = over && (await this.closedByMove(em, caseId));
    // Closed by a colleague without the guest's answer: "Closed", never "Fixed".
    const unconfirmed = over && !moved && (await this.closedUnconfirmed(em, caseId));
    const stage: C.GuestStage = moved ? "moved" : over ? "fixed" : visit?.status === "done" ? "confirm" : open && !doneInChat(visit) ? "visit" : "working";
    // A time that passed with the work not started is no time any more: the line says it is running late.
    // Only a time still promised: not on hold, not missed, not once the work is under way.
    const eta = open && (visit.status === "todo" || visit.status === "acknowledged") && !etaMissed(visit) ? (visit.eta ?? null) : null;
    // The time ready to say, in the apartment's zone: the same as the status line's (applyGuestLine).
    const etaLocal = eta ? clockTime(eta, timeZoneOf(c.unit.city)) : null;
    // The same condition under which applyGuestLine writes the escalation's line.
    // Not when a told time was withdrawn: that line is news, not the escalation's.
    const statusIsEscalation = !!c.reservation && c.status === "escalated" && escalationLineFor(visit) && !(visit && (await this.timeWithdrawn(em, visit)));
    // "Passed to a colleague, I'll tell you when someone has it" is over once a colleague has written to the guest since.
    const answeredSince = statusIsEscalation && (!visit || doneInChat(visit)) && (await this.colleagueWroteSinceStatus(em, c));
    // The headline's state, the quick replies' facts and the number to call.
    // Steps handed (a recorded fact): has the guest answered, or a colleague written, since?
    const trying = (c.status === "triage" || c.status === "self_serve") && !!c.stepsHandedAt;
    const saidSinceSteps = trying
      ? await em.find(MessageSchema, { conversation: c.conversation.id, role: { $in: ["guest", "staff"] }, audience: "everyone", createdAt: { $gt: c.stepsHandedAt! } }, { fields: ["role", "createdAt"] })
      : [];
    const facts = guestViewFacts({
      caseStatus: c.status,
      stage,
      visit,
      // A danger's answers are the playbook's own in the guest's language.
      playbook: (await this.linesOf(c)).playbook,
      appliances: appliancesOfUnit(c.unit),
      missed: !!visit && etaMissed(visit),
      // Approved with no time yet: the line is the approval's news, the headline not "Delayed".
      withdrawn: !!visit && (await this.timeWithdrawn(em, visit)) && !(await this.approvedWithoutTime(em, visit)),
      stepsHandedAt: c.stepsHandedAt ?? null,
      saidSinceSteps,
    });
    const booked = !over ? await guestVisitOf(em, caseId) : null;
    const view: C.GuestCaseView = { caseId, playbookId: c.playbookId ?? FALLBACK_PLAYBOOK_ID, status: c.status, stage, guestStatus: answeredSince ? null : (c.guestStatus ?? null), eta: eta?.toISOString() ?? null, etaLocal, openedAt: c.createdAt.toISOString(), statusIsEscalation: statusIsEscalation && !answeredSince, ...facts, ...(c.guestStatusAsWritten ? { guestStatusAsWritten: true } : {}), ...(unconfirmed ? { closedUnconfirmed: true } : {}), ...(booked ? { visit: booked } : {}) };
    // The values filled into the status line, from the same read as the line (never in the DTO: they are the guest's own).
    statusValuesOf.set(view, c.guestStatusValues ?? []);
    return view;
  }

  /** The case's last close was "Close without the guest's answer", and it was not reopened since. */
  private async closedUnconfirmed(em: EntityManager, caseId: string): Promise<boolean> {
    const last = await em.findOne(EventSchema, { caseId, type: "case.status_changed" }, { orderBy: { at: "desc" } });
    return last?.payload.type === "case.status_changed" && !!last.payload.unconfirmed;
  }

  /** The case ended by a move of the guest (endedByMove: moved, and not reopened since). */
  private async closedByMove(em: EntityManager, caseId: string): Promise<boolean> {
    const rows = await em.find(EventSchema, { caseId, type: { $in: ["reservation.relocated", "case.status_changed"] } }, { orderBy: { at: "asc" } });
    return endedByMove(rows.map((e) => e.payload));
  }

  /** The latest ticket the guest waits for (cancelled ones don't count). */
  private async visitOf(em: EntityManager, caseId: string) {
    return waitedForOf(await em.find(TicketSchema, { case: caseId, guestFacing: true }));
  }

  /**
   * Make the guest's status line match the work as it is now: the guest-facing ticket's current
   * status and ETA under a lock on the case. Idempotent, so concurrent triggers converge; the
   * "is it fixed?" question is posted once.
   */
  async syncGuestStatus(caseId: string, actor: C.Actor, cause?: string): Promise<void> {
    await this.bus.run(async (uow) => {
      const c = await uow.em.findOneOrFail(CaseSchema, caseId, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
      // A change that comes from the work (not from the guest's own turn) is also said in the chat,
      // with the event that caused it, so the room shows it under the team's line of that event.
      await this.applyGuestLine(c, actor, uow, { announce: true, cause });
    });
  }

  /**
   * The playbook whose lines a case's guest hears: for a danger, its `guestComms` replaced by
   * the hand-written ones in the guest's language (`danger` then holds the generic lines too).
   */
  private async linesOf(c: LoadedCase, uow?: Uow): Promise<{ playbook: Playbook; danger: DangerComms | null }> {
    const base = playbookFor(c.playbookId);
    if (!base.danger) return { playbook: base, danger: null };
    const comms = dangerComms(base, await this.dangerLanguage(c.conversation.id, null, uow));
    return comms ? { playbook: { ...base, guestComms: comms }, danger: comms } : { playbook: base, danger: null };
  }

  /**
   * The guest's status line as a function of the work's current state (the caller holds the case
   * lock): nobody has it → the escalation's line; somebody has it but has not accepted → a neutral
   * line by role that promises nothing about arriving; accepted, an ETA, in progress, blocked, done
   * → the playbook's texts; an ETA that passed with the work not started → running late. Going back a state brings back that state's line. It is about the work:
   * it never names a person or says who is in the room (the guest app's presence shows that).
   */
  private async applyGuestLine(c: LoadedCase, actor: C.Actor, uow: Uow, opts: { announce?: boolean; cause?: string } = {}): Promise<void> {
    const { em } = uow;
    if (c.status === "resolved" || c.status === "closed") return;
    // A team case has no guest: no status line, nothing said in its room on a guest's behalf.
    if (!c.reservation) return;
    const visit = await this.visitOf(em, c.id);
    // A danger case's lines are the playbook's own in the guest's language, set and said as written:
    // never translated.
    const { playbook, danger } = await this.linesOf(c, uow);
    const generic = { visitDelayed: danger?.onHold ?? genericGuestComms.holdGeneric, timeWithdrawn: danger?.timeWithdrawn ?? genericGuestComms.timeWithdrawn };
    // Only the playbook's hand-written lines go out as written; a job a person added gets the generic
    // role lines, delivered in the guest's language like any rule line.
    const own = (v: Ticket | null) => !!danger && (!v || (templated(playbook, v) && !doneInChat(v)));
    // A colleague answers the guest: Fixie's lines say the facts only, never a promise it cannot keep.
    const conv = await em.findOneOrFail(ConversationSchema, c.conversation.id);
    const colleague = conv.mode !== "agent";
    /**
     * Set the line. News about the work (`news`) that no event line of the guest's group shows
     * (`shown`) also goes into the chat as a system line, never as Fixie: once per change, in any
     * mode. Not inside the guest's own turn (`announce` false).
     */
    const known = this.vars(c, playbook);
    const set = async (said: string, news?: { shown?: boolean }, asWritten = !!danger) => {
      // A danger's own lines are kept as written: `factsOnly` reads English promises only.
      const line = colleague && !asWritten ? factsOnly(said) : said;
      // A line with no fact in it (only a promise) is not said while a colleague answers.
      if (!line) return;
      // The same state said is the same line, whichever form it was said in: a take-over or a
      // hand-back changes the form, not the news.
      if (c.guestStatus === line || (c.guestStatus && factsOnly(c.guestStatus) === factsOnly(said))) return;
      const values = filledValuesIn(line, known);
      await this.cases.setGuestStatus(c.id, line, actor, uow, { values, asWritten });
      // A danger's own words say how to stay safe: said even when an event line shows the step.
      if (!opts.announce || !news || (news.shown && !(danger && asWritten))) return;
      // Never the same bubble twice in a row with nothing between (late → back on late keeps the hold between).
      const last = await em.findOne(MessageSchema, { conversation: c.conversation.id, audience: "everyone" }, { orderBy: MESSAGE_ORDER_NEWEST, fields: ["text"] });
      if (last?.text === line || (last && factsOnly(last.text) === factsOnly(line))) return;
      await this.conversations.post(c.conversation.id, { role: "system", text: line, audience: "everyone", kind: "update", filledValues: values, asWritten, ...(opts.cause ? { cause: opts.cause } : {}) }, FIXIE_UPDATE, uow);
    };
    if (!visit || untaken(visit)) {
      // Nobody has it (again), or no work the guest waits for: the escalation's line, and the case
      // is waiting for a team.
      // The job the guest waited for was cancelled or no longer theirs: nothing is coming, the
      // case waits for a team again, and the guest is told (never "is it fixed?" about an older job).
      const lost = !visit && c.status === "in_progress";
      const waiting = c.status === "escalated" || (c.status === "in_progress" && (!!visit || lost));
      if (c.status === "in_progress") await this.cases.setStatus(c.id, "escalated", actor, uow);
      // A time on the job the guest waits for is told, whoever has or has not taken it; once
      // it has passed with nobody started, that it is running late.
      // The guest said it is not fixed and the job went back to the person who did it: that is
      // what is true, and it comes before anything about a time of the job's earlier story (the
      // reopening starts a new one). Read with this unit of work's own events (`uow`).
      if (waiting && visit && (await this.backAfterNotFixed(em, visit, uow))) await set(notFixedBackLine(visit), {}, false);
      else if (waiting && !escalationLineFor(visit) && etaMissed(visit!)) await set(etaMissedLine(playbook, visit!, this.vars(c, playbook)), {}, own(visit) && !!visit!.assignee);
      else if (waiting && !escalationLineFor(visit) && own(visit)) await set(fill(jobComms(playbook, visit!).etaSet, this.vars(c, playbook, { eta: clockTime(visit!.eta!, timeZoneOf(c.unit.city)) })), { shown: guestWork(visit!) });
      else if (waiting && !escalationLineFor(visit)) await set(await this.timeLine(em, c, playbook, visit!, uow), { shown: guestWork(visit!) }, false);
      // The owner approved and no time is set yet: that is the news, not "the time no longer holds".
      else if (waiting && visit && (await this.approvedWithoutTime(em, visit, uow))) await set(genericGuestComms.approvedNoTime, {}, false);
      // Given back after a time was told: that time no longer holds, said once.
      else if (waiting && visit && (await this.timeWithdrawn(em, visit, uow))) await set(generic.timeWithdrawn, {});
      // A job a person added and nobody has taken yet: the role's words, said in the chat.
      // "Thanks for trying." only for a guest who tried the steps: `guestTried`, as the reply.
      else if (waiting && visit && !templated(playbook, visit)) await set(fill(escalatedLine(jobComms(playbook, visit).escalated, await this.triedSteps(em, c.id)), this.vars(c, playbook)), {}, false);
      else if (waiting && danger) await set(fill(playbook.guestComms.escalated, this.vars(c, playbook)), lost ? {} : undefined);
      else if (waiting) await set(fill(escalatedLine(playbook.guestComms.escalated, await this.triedSteps(em, c.id)), this.vars(c, playbook)), lost ? {} : undefined);
      return;
    }
    if (visit.status === "blocked") {
      // Don't keep promising the old time. A danger: its own line. Otherwise say why when the
      // system knows it, and that a time given before no longer holds, in the same message.
      if (danger) await set(generic.visitDelayed, { shown: guestWork(visit) });
      else await set(await this.holdLine(em, c, visit, uow), { shown: guestWork(visit) });
      return;
    }
    if (visit.status === "done") {
      const ask = fill(jobComms(playbook, visit).resolvedCheck, this.vars(c, playbook));
      if (c.guestStatus === ask) return;
      const asWritten = own(visit);
      const askValues = filledValuesIn(ask, known);
      await this.cases.setGuestStatus(c.id, ask, actor, uow, { values: askValues, asWritten });
      // Asked in the chat whoever answers: its answer chips are read by rule in both modes.
      await this.conversations.post(c.conversation.id, { role: "agent", text: ask, audience: "everyone", ruleLine: true, filledValues: askValues, asWritten }, { type: "agent", agentId: "concierge" }, uow);
      return;
    }
    if (c.status === "escalated") await this.cases.setStatus(c.id, "in_progress", actor, uow);
    const tz = timeZoneOf(c.unit.city);
    if (visit.status === "in_progress") {
      // Under way: the line is about the work, whatever the time was. No clock.
      await set(inProgressLine(playbook, visit, this.vars(c, playbook)), { shown: guestWork(visit) }, own(visit));
    } else if (visit.eta && etaMissed(visit)) {
      // The time passed and the work has not started: running late, no new time.
      await set(etaMissedLine(playbook, visit, this.vars(c, playbook)), {}, own(visit) && !!visit.assignee);
    } else if (visit.eta) {
      if (own(visit)) await set(fill(jobComms(playbook, visit).etaSet, this.vars(c, playbook, { eta: clockTime(visit.eta, tz) })), { shown: guestWork(visit) });
      else await set(await this.timeLine(em, c, playbook, visit, uow), { shown: guestWork(visit) }, false);
    } else if (await this.approvedWithoutTime(em, visit, uow)) {
      // The owner approved and no time is set yet: that is the news.
      await set(genericGuestComms.approvedNoTime, {}, false);
    } else if (await this.timeWithdrawn(em, visit, uow)) {
      // The time the guest was told went (reassigned, the owner's decision) with no new one: say so.
      await set(generic.timeWithdrawn, {});
    } else {
      // Work done in the chat taken by the colleague who answers the guest: they speak for
      // themselves, a bubble saying "a colleague has your case" would only repeat them.
      const theirOwn = doneInChat(visit) && conv.mode !== "agent" && !!visit.assignee && visit.assignee.id === roomOf(conv).assigneeId;
      const news = theirOwn ? undefined : {};
      // Assigned, not accepted: the playbook's "acknowledged" text would promise too much. The guest
      // hears it in the chat once someone accepts (taking a job assigns and accepts: one bubble).
      // A job passed to someone who has not accepted it is to do again (TicketsService.assign): not "taken".
      // Back with the colleague who looked at it after the guest said it is not fixed.
      if (visit.status === "todo" && own(visit)) await set(danger!.assigned);
      else if (visit.status === "todo") await set((await this.backAfterNotFixed(em, visit, uow)) ? notFixedBackLine(visit) : ASSIGNED_IN_CHAT, undefined, false);
      else await set(fill(jobComms(playbook, visit).ticketAcknowledged, this.vars(c, playbook)), news && { shown: guestWork(visit) }, own(visit));
    }
  }

  /**
   * The time line: the playbook's (or the role's) sentence; when the guest was told another
   * time for this job before, "New time: around 11:36 (it was 12:05)." in its place.
   */
  private async timeLine(em: EntityManager, c: LoadedCase, playbook: Playbook, visit: Ticket, uow?: Uow): Promise<string> {
    const tz = timeZoneOf(c.unit.city);
    const now = clockTime(visit.eta!, tz);
    const before = (await this.jobNowOf(em, visit.id, uow)).previousEta;
    const was = before ? clockTime(before, tz) : null;
    if (was && was !== now) return fill(doneInChat(visit) ? genericGuestComms.newTimeInChat : genericGuestComms.newTime, { eta: now, was });
    return fill(jobComms(playbook, visit).etaSet, this.vars(c, playbook, { eta: now }));
  }


  /**
   * The hold line: why, when the system knows it (an approval is asked; never whose, never an
   * amount), "The time we gave you no longer holds." only when a time the guest was told still stood
   * when this hold began, and only once in this hold, then what happens next.
   */
  private async holdLine(em: EntityManager, c: LoadedCase, visit: Ticket, uow?: Uow): Promise<string> {
    const g = genericGuestComms;
    const part = visit.hold?.kind === "part" ? visit.hold : null;
    const why =
      approvalOf(visit)?.status === "pending" ? g.holdForApproval : part?.arrives ? fill(g.holdForPart, { day: partDay(part.arrives) }) : part ? g.holdForPartNoDay : g.holdGeneric;
    const now = await this.jobNowOf(em, visit.id, uow);
    let timeGone = !!now.etaAtHold && !!now.holdSince;
    const standing = c.guestStatus ?? "";
    // Told already in this hold, under another reason (the owner declined since): not again. Only a
    // hold line counts as told in this hold, never a line from before it.
    const holdSaid = (text: string) => (text.startsWith(g.holdGeneric) || text.startsWith(g.holdForApproval) || text.startsWith(PART_PREFIX)) && text.includes(g.holdTimeGone);
    if (timeGone && !(standing.startsWith(why) && holdSaid(standing))) {
      const told = holdSaid(standing) || (await em.find(MessageSchema, { conversation: c.conversation.id, audience: "everyone", createdAt: { $gte: now.holdSince! } }, { fields: ["text"] })).some((m) => holdSaid(m.text));
      if (told) timeGone = false;
    }
    return [why, timeGone ? g.holdTimeGone : null, g.holdNext].filter(Boolean).join(" ");
  }

  /**
   * What holds now for a job (`jobNow`): the one reading the line, the hold and the copilot
   * share. Inside a unit of work its own events count too (they are stored only at commit).
   */
  private async jobNowOf(em: EntityManager, ticketId: string, uow?: Uow): Promise<JobNow> {
    const stored = await em.find(EventSchema, { ticketId }, { orderBy: { at: "asc" } });
    const seen = new Set(stored.map((r) => r.id));
    const mine = (uow?.pending?.() ?? []).filter((e) => "ticketId" in e && e.ticketId === ticketId && !seen.has(e.id)).map((e) => ({ at: new Date(e.at), payload: e }));
    return jobNow([...stored.map((r) => ({ at: r.at, payload: r.payload })), ...mine]);
  }

  /** The job went back to the one who did it because the guest said it is not fixed, and nothing moved since. */
  private async backAfterNotFixed(em: EntityManager, visit: Ticket, uow?: Uow): Promise<boolean> {
    if (visit.status !== "todo" || !visit.assignee) return false;
    return (await this.jobNowOf(em, visit.id, uow)).backWithSame;
  }

  /** The owner approved the cost and no time was given since in this story: the guest hears the approval first. */
  private async approvedWithoutTime(em: EntityManager, visit: Ticket, uow?: Uow): Promise<boolean> {
    if (visit.eta || (visit.status !== "todo" && visit.status !== "acknowledged") || approvalOf(visit)?.status !== "approved") return false;
    return (await this.jobNowOf(em, visit.id, uow)).approvedSinceTime;
  }

  /**
   * The job had a time the guest was told and has none now, with the work not started: it
   * was given back, passed to someone else or cleared by the owner's decision. A time given in this
   * story (since the job was last reopened), with this unit of work's own events.
   */
  private async colleagueWroteSinceStatus(em: EntityManager, c: Case): Promise<boolean> {
    const set = await em.findOne(EventSchema, { caseId: c.id, type: "case.guest_status_set" }, { orderBy: { at: "desc" }, fields: ["at"] });
    if (!set) return false;
    return (await em.count(MessageSchema, { conversation: c.conversation.id, role: "staff", audience: "everyone", createdAt: { $gt: set.at } })) > 0;
  }

  private async timeWithdrawn(em: EntityManager, visit: Ticket, uow?: Uow): Promise<boolean> {
    if (visit.eta || (visit.status !== "todo" && visit.status !== "acknowledged")) return false;
    return (await this.jobNowOf(em, visit.id, uow)).etaGiven;
  }

  /**
   * The agent reports how the case is going; the playbook decides. All writes (tickets, case
   * status, guest status, note) commit together. The case row is locked, so two escalations
   * of one case run one after the other and the second opens nothing new.
   */
  async escalate(raw: C.EscalateCase, actor: C.Actor, now = new Date(), outer?: Uow): Promise<C.EscalationResult> {
    return this.bus.within(outer, async (uow) => {
      const result = await this.escalateOne(raw, actor, now, uow);
      if (result.escalated) await this.escalateWithSupply(result.case, raw, actor, now, uow);
      return result;
    });
  }

  /** An open case of the same supply in this chat (the heating beside the hot water) escalates with the one that did. */
  private async escalateWithSupply(c: C.Case, raw: C.EscalateCase, actor: C.Actor, now: Date, uow: Uow): Promise<void> {
    const with_ = getPlaybook(c.playbookId)?.escalatesWith ?? [];
    if (!with_.length || !c.conversationId) return;
    const open = await uow.em.find(CaseSchema, { conversation: c.conversationId, playbookId: { $in: with_ }, status: { $in: ["triage", "self_serve"] }, id: { $ne: c.id } });
    for (const sibling of open) {
      // The supply is down, whatever made the first case escalate: the sibling's own steps cannot help either.
      await this.escalateOne({ caseId: sibling.id, selfServeFailed: true, selfServeRounds: Math.max(1, raw.selfServeRounds), guestRequestedHuman: false, note: `Escalated with "${c.summary}": the same supply.` }, actor, now, uow);
    }
  }

  private async escalateOne(raw: C.EscalateCase, actor: C.Actor, now: Date, outer?: Uow): Promise<C.EscalationResult> {
    // In the caller's unit of work when there is one (a danger: open, escalate and the safety message together).
    return this.bus.within(outer, async (uow) => {
      const { em } = uow;
      const c = await em.findOneOrFail(CaseSchema, raw.caseId, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
      // A model's note for the team (Fixie's, as an agent) without a sentence or an aside that only
      // states the time it is ("Local time Fri 01:02.", "(it is 23:24 Thu local)").
      // What a colleague typed is kept as written.
      const cleaned = raw.note !== undefined && actor.type === "agent" ? withoutClockAsides(raw.note, { now, timeZone: timeZoneOf(c.unit.city) }).trim() || undefined : raw.note;
      const input: C.EscalateCase = { ...raw, note: cleaned };
      const playbook = playbookFor(c.playbookId);
      const facts = await this.facts(em, c, input, now);
      const decision = decide(playbook, facts);

      // The guest asked for a person: Fixie says in the chat (not in the status line) who will answer,
      // or, with nobody on duty, that the team was told. The status line is about the work.
      // A danger calls a person at once, as if the guest had asked for one.
      const callsPerson = input.guestRequestedHuman || !!playbook.danger;
      const personLine = callsPerson && c.reservation ? await this.personLine(em, c) : null;
      // Told already that the team has it: when the guest now asks for a person, the reply is only who
      // will answer them (`personLine`), not the team's news again.
      const toldBefore = c.status === "escalated" || c.status === "in_progress";
      // Only the guest's "still not working" (the concierge reporting that the steps or the fix did not
      // help) brings finished work back: a guest who only asks for a person, or a colleague escalating
      // again, does not reopen done jobs. The guest's own "No" chip counts the same.
      const guestSaysNotWorking = input.selfServeFailed && ((actor.type === "agent" && actor.agentId === "concierge") || actor.type === "guest");
      // "Is it fixed?" was asked about a job marked done: "still not working" is about that job,
      // whatever made it (a playbook, a person, a follow-up), never through the playbook's decision.
      if (guestSaysNotWorking && c.reservation) {
        const asked = await this.visitOf(em, c.id);
        if (asked?.status === "done") {
          if (input.note) {
            if (actor.type === "agent") await this.fixieNote(c, input.note, actor, uow);
            else await this.conversations.post(c.conversation.id, { role: "agent", text: input.note, audience: "team", author: FIXIE_MEMBER }, actor, uow);
          }
          const out = await this.notFixedIn(c, asked, actor, uow);
          // Asked for a person too: the person is called, not only promised.
          const handover = input.guestRequestedHuman ? await this.ensureHandover(c, input.handover, input.note, actor, uow) : null;
          // The concierge says it with its apology in its own turn (the rules: "I'm sorry it's still not right. …").
          const told = [out.line, personLine].filter(Boolean).join(" ");
          const tickets = [out.ticket, handover].filter((t): t is C.Ticket => !!t);
          return { escalated: true, reasons: ["the guest says it is not fixed"], case: await this.cases.get(c.id, uow), tickets, guestMessage: told };
        }
      }

      if (!decision.escalate) {
        const handover = input.guestRequestedHuman ? await this.ensureHandover(c, input.handover, input.note, actor, uow) : null;
        const updated = c.status === "triage" ? await this.cases.setStatus(c.id, "self_serve", actor, uow) : await this.cases.get(c.id);
        return { escalated: false, reasons: [], case: updated, tickets: handover ? [handover] : [], guestMessage: personLine };
      }

      if (input.note) {
        // Fixie's own words, for the people who take over: a team-only message. Never shown to the guest.
        // The first is the summary; later ones only what is new, or nothing. A colleague's note is kept as written.
        if (actor.type === "agent") await this.fixieNote(c, input.note, actor, uow);
        else await this.conversations.post(c.conversation.id, { role: "agent", text: input.note, audience: "team", author: FIXIE_MEMBER }, actor, uow);
      }

      const existing = new Map((await em.find(TicketSchema, { case: c.id })).map((t) => [t.playbookStep, t]));
      const unitIds = (await em.find(UnitSchema, { building: c.unit.building.id }, { fields: ["id"] })).map((u) => u.id);
      const vars = this.vars(c, playbook);
      const why = decision.reasons.map((r) => `- ${r}`).join("\n");
      const opened: C.Ticket[] = [];
      // "Anything else" has no work but a person's answer: an open hand-over already is that job.
      const answered = playbook.id === FALLBACK_PLAYBOOK_ID && [...existing.values()].some((t) => t.playbookStep === HANDOVER_STEP && OPEN_TICKET_STATUSES.includes(t.status));
      for (const template of answered ? [] : decision.tickets) {
        const prior = existing.get(template.id);
        // A job marked done comes back only as the job the guest was asked about (above).
        if (prior?.status === "done") continue;
        if (prior?.status === "cancelled") {
          if (!guestSaysNotWorking) continue;
          // "Still not working": the same team gets the same ticket back, with a fresh SLA.
          // Work due before the next arrival stays due before it when it comes back.
          const dueAt = dueBeforeArrival(template, facts.now, facts.nextCheckIn);
          opened.push(await this.tickets.reopen(prior.id, { reason: `guest says it's still not working (${decision.reasons.join("; ")})`, slaMinutes: template.slaMinutes, dueAt }, actor, uow));
          continue;
        }
        if (prior) continue;
        // The building's job is one, whichever guest reported it first.
        const building = template.scope === "building" ? await em.findOne(TicketSchema, { playbookStep: template.id, status: { $in: OPEN_TICKET_STATUSES }, scope: { buildingId: c.unit.building.id } }) : null;
        if (building) {
          await this.conversations.post(c.conversation.id, { role: "agent", text: `The building's job for this is open already: ${building.key} (${building.title}).`, audience: "team", author: FIXIE_MEMBER }, actor, uow);
          continue;
        }
        const ticket = this.instantiate(template, c, unitIds, vars);
        const dueAt = dueBeforeArrival(template, facts.now, facts.nextCheckIn);
        opened.push(await this.tickets.create({ ...ticket, description: `${ticket.description}\n\nWhy:\n${why}` }, actor, uow, dueAt ? { dueAt } : {}));
      }

      // The guest asked for a person, or it is a danger: whatever the playbook sends, guest comms
      // must answer them. A danger calls the person as urgent, with what the guest reported as the reason.
      if (callsPerson) {
        const danger = !input.guestRequestedHuman && playbook.danger ? fill(playbook.danger.callPerson, vars) : null;
        const handover = await this.ensureHandover(c, danger ? { kind: "urgent", reason: `${danger}.` } : input.handover, input.note, actor, uow, danger ?? undefined);
        if (handover) opened.push(handover);
      }

      await this.cases.setStatus(c.id, "escalated", actor, uow);
      if (c.playbookId) uow.emit(makeEvent("case.escalated", actor, await this.escalationFacts(c, playbook, input, decision.reasons, opened, existing, callsPerson)));
      if (!c.reservation) return { escalated: true, reasons: decision.reasons, case: await this.cases.get(c.id, uow), tickets: opened, guestMessage: null };
      // "Thanks for trying" only when the guest tried something (a skipped reset was not tried).
      // One fact, stored: the guest said the steps did not help (now or at an earlier escalation).
      // Asking for a person is not trying. The reply and the status line both read it.
      if (input.selfServeFailed && !c.guestTried) c.guestTried = true;
      const tried = c.guestTried;
      const guestMessage = toldBefore && personLine ? personLine : [fill(escalatedLine(playbook.guestComms.escalated, tried), vars), personLine].filter(Boolean).join(" ");
      // The status line follows the work as it is now (a reopened or already assigned ticket included).
      await this.applyGuestLine(c, actor, uow);
      return { escalated: true, reasons: decision.reasons, case: await this.cases.get(c.id, uow), tickets: opened, guestMessage };
    });
  }

  /**
   * A ticket for guest comms to answer the guest in person (puts the conversation in "Needs a
   * person"). One per case; asked again after it was closed, it comes back. It carries the real reason
   *: its kind and one sentence, which the team-only line says ("Fixie added Lena Meyer: Mei
   * asks when the technician comes; there is no time yet."). A stronger reason replaces a weaker one
   * on the open ticket (money over a person over urgency over an answer).
   */
  private async ensureHandover(c: LoadedCase, handover: C.EscalateCase["handover"], note: string | undefined, actor: C.Actor, uow: Uow, titled?: string): Promise<C.Ticket | null> {
    if (!c.reservation) return null; // a team case has no guest to answer
    const first = c.reservation.guest.fullName.split(" ")[0]!;
    const kind: C.HandoverKind = handover?.kind ?? "asked_for_person";
    const reason = asSentence(handover?.reason) ?? `${handoverTitle(kind, first)}.`;
    // A danger's own words for it: "Anna reports a smell of gas", not "says it is urgent".
    const title = `${titled ?? handoverTitle(kind, first)} (${c.unit.idReference})`;
    // Who is on duty is the guest communication team's (teams carry their people).
    const onDuty = await this.onDutyFor(uow.em, c);
    const added = onDuty ? await this.pullIn(c, onDuty, reason.replace(/[.!?]+$/, ""), actor, uow) : false;
    // Already in the room, or nobody on duty: the reason is still written down, once.
    if (!added) await this.fixieNote(c, reason, actor, uow);
    // Money is recorded on the case whoever is already in the room: it stays until decided.
    if (kind === "money") uow.emit(makeEvent("case.refund_requested", actor, { caseId: c.id }));
    const prior = await uow.em.findOne(TicketSchema, { case: c.id, playbookStep: HANDOVER_STEP });
    const priority = kind === "urgent" ? "p1" : "p2";
    if (prior && OPEN_TICKET_STATUSES.includes(prior.status)) {
      if (PERSON_CALL_RANK[kind] > PERSON_CALL_RANK[prior.handoverKind ?? "asked_for_person"]) await this.tickets.setHandoverKind(prior.id, { kind, title, reason }, actor, uow);
      if (priority === "p1" && prior.priority !== "p1") await this.tickets.changePriority(prior.id, { to: "p1", reason: `Urgent: ${reason}` }, actor, uow);
      return null;
    }
    if (prior) {
      const reopened = await this.tickets.reopen(prior.id, { reason: `the guest needs a person again: ${reason}`, slaMinutes: HANDOVER_SLA_MINUTES, handover: { kind, title } }, actor, uow);
      return priority === "p1" && reopened.priority !== "p1" ? this.tickets.changePriority(prior.id, { to: "p1" }, actor, uow) : reopened;
    }
    return this.tickets.create(
      {
        caseId: c.id,
        title,
        description: `Take over the chat and answer the guest yourself.\n\nWhy: ${reason}${note ? `\n\nAgent's note: ${note}` : ""}`,
        team: "guest_communication",
        scope: { kind: "reservation", reservationId: c.reservation.id, unitId: c.unit.id },
        priority,
        slaMinutes: HANDOVER_SLA_MINUTES,
        playbookStep: HANDOVER_STEP,
        guestFacing: false,
        handoverKind: kind,
      },
      actor,
      uow,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Dangers to people: by rule, whoever answers the guest

  /**
   * A guest message about a danger to people, handled by rule before any concierge runs (model or
   * rules, also while a person answers): every message is the playbook's own text in the guest's
   * language, posted as written, never left to a model to word or to a machine to translate.
   * - Reported and not yet a case of that kind (or reported in a turn that failed, or a danger case
   *   left not escalated): the case is opened beside any other, escalated at once (an Urgent job, the
   *   colleague on duty pulled in) and the safety message posted, then who answers. One unit of work;
   *   when it fails the guest still gets the safety text (`fallback`).
   * - Inside an open danger case, in this order: the danger said again, still / again about it, or a no
   *   to our false-alarm or "is it gone?" question → the safety message again in full (a job marked
   *   done comes back); then a false alarm (never "not a false alarm") → noted, and the guest asked to
   *   confirm; then an answer to an intake question → noted, and the next one (the first is asked after
   *   the guest's first message following the safety message).
   * While a colleague answers the chat the rule posts only the safety message and its repeat; the
   * questions and thanks are the colleague's (answers are still noted). Anything else: null.
   */
  async dangerTurn(conversationId: string, text: string, actor: C.Actor, opts: { chip?: C.GuestChip } = {}): Promise<DangerReply | null> {
    if (!text.trim()) return null;
    const em = this.em.fork();
    const conv = await em.findOne(ConversationSchema, conversationId, { populate: ["reservation", "reservation.unit", "reservation.unit.building"] });
    if (!conv?.reservation) return null;
    const lang = await this.dangerLanguage(conversationId, text);
    const reported = dangerBySignals(text);
    const open = await em.find(CaseSchema, { conversation: conversationId, status: { $nin: ["resolved", "closed"] }, ...PROBLEM_CASES }, { orderBy: { createdAt: "desc" }, populate: CASE_POPULATE });
    // A danger case left not escalated (its turn failed half-way): escalated now, whatever this message says.
    const stuck = open.find((c) => isDanger(c.playbookId) && (c.status === "triage" || c.status === "self_serve"));
    if (stuck) return this.withFallback(conv, stuck.playbookId ?? FALLBACK_PLAYBOOK_ID, lang, "raise", () => this.bus.run((uow) => this.raiseIn(uow, stuck.id, lang, text, actor)));
    // Reported now, or reported in a turn that failed before anything was stored.
    const pending = this.unraised.get(conversationId);
    const toOpen = reported && !open.some((c) => c.playbookId === reported.id) ? reported.id : pending && !open.some((c) => c.playbookId === pending) ? pending : null;
    if (toOpen) {
      this.unraised.set(conversationId, toOpen);
      const reply = await this.withFallback(conv, toOpen, lang, "raise", () =>
        this.bus.run(async (uow) => {
          const opened = await this.cases.open({ conversationId, playbookId: toOpen, summary: text.trim().slice(0, 120) }, actor, uow);
          return this.raiseIn(uow, opened.id, lang, text, actor);
        }),
      );
      if (reply.caseId) this.unraised.delete(conversationId);
      return reply;
    }
    const d = reported ? open.find((c) => c.playbookId === reported.id) : open.find((c) => isDanger(c.playbookId));
    if (!d) return null;
    return this.inDanger(conv, d, lang, text, actor, opts.chip);
  }

  /** A guest message inside an open danger case (dangerTurn). */
  private async inDanger(conv: Conversation, d: LoadedCase, lang: DangerLang, text: string, actor: C.Actor, chip?: C.GuestChip): Promise<DangerReply | null> {
    const em = this.em.fork();
    const p = playbookFor(d.playbookId);
    const t = p.danger!.texts[lang];
    const first = d.reservation?.guest.fullName.split(" ")[0] ?? "The guest";
    const quote = `“${text.trim().slice(0, 200)}”`;
    const colleague = conv.mode !== "agent";
    const view = await this.guestCaseView(d.id, em);
    const since = await em.find(MessageSchema, { conversation: conv.id, audience: "everyone", createdAt: { $gte: d.createdAt } }, { orderBy: { createdAt: "asc" } });
    // The last question we asked that the guest has not answered since (this message is the answer):
    // a status update after it does not make it any less open.
    const askedAt = since.findLastIndex((m) => (m.role === "agent" || m.role === "staff") && this.askedIn(d, p, m.text) !== null);
    const open = askedAt >= 0 && since.slice(askedAt + 1).filter((m) => m.role === "guest").length <= 1;
    const asked = open ? this.askedIn(d, p, since[askedAt]!.text) : null;
    const answer = answerOf(text);
    const gone = saysGone(text);
    const noAnswers = DANGER_LANGS.map((l) => p.danger!.texts[l].comms.confirmNo?.toLowerCase()).filter(Boolean);
    // "Still" alone is no "no" here: "Still waiting, it's been an hour" asks about
    // the wait; "still" with the danger's own words is `saysStillThere` below.
    const stillOnly = answer === "no" && answerOf(text.replace(/\b(still|noch)\b/gi, " ")) !== "no";
    const no = !gone && (chip === "confirm_no" || (answer === "no" && !stillOnly) || noAnswers.includes(text.trim().toLowerCase()));
    const yes = chip === "confirm_yes" || answer === "yes";
    // "Is everything all right now?" → no; the false-alarm question ("did you notice anything when you
    // were last inside?") → yes: still there. Gone is always the answer, never a new report.
    const notOver = (no && (asked === "resolved_check" || (chip === "confirm_no" && view.stage === "confirm"))) || (asked === "false_alarm" && yes && !gone && answer !== "mixed");
    if (!gone && (dangerBySignals(text)?.id === d.playbookId || saysStillThere(text, p.danger!.rule) || notOver)) {
      // The safety message again in full; the team reads what the guest wrote. The technician marked it
      // done and the guest says it is not: the job comes back. 
      const line = `${first} wrote ${quote}; Fixie said the safety message again.`;
      return this.withFallback(conv, d.playbookId ?? FALLBACK_PLAYBOOK_ID, lang, "repeat", () =>
        this.bus.run(async (uow) => {
          const c = await uow.em.findOneOrFail(CaseSchema, d.id, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
          if (view.stage === "confirm") await this.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: line }, actor, new Date(), uow);
          else await this.fixieNote(c, line, actor, uow);
          const repeat = `${t.repeat}\n\n${this.safetyText(c, p, lang)}`;
          const m = await this.postDanger(c, repeat, actor, uow);
          return { caseId: c.id, messages: [{ text: repeat, messageId: m.id }] };
        }),
      );
    }
    // The guest answers an "is it fixed?" (this case's, or the hot water's beside the gas): that is for
    // the concierge, which may close only the case asked (confirmByGuest).
    const note = (line: string) => this.bus.run(async (uow) => this.fixieNote(await uow.em.findOneOrFail(CaseSchema, d.id, { populate: CASE_POPULATE }), line, actor, uow));
    // "Still waiting" after "is it gone?" answers neither way: the team reads it, nothing reopens and
    // nobody is sent out again. Fixie says nothing it cannot know.
    if ((asked === "resolved_check" || view.stage === "confirm") && stillOnly) {
      await note(`${first} wrote ${quote} after being asked whether it is gone. Nothing was reopened.`);
      return { caseId: d.id, messages: [], silent: true };
    }
    if (asked === "resolved_check" || (await this.askedFixedCaseOf(conv.id, em))) return null;
    const say = async (line: string): Promise<DangerReply> => {
      if (colleague) return { caseId: d.id, messages: [] };
      const m = await this.postDanger(d, line, actor);
      return { caseId: d.id, messages: [{ text: line, messageId: m.id }] };
    };
    if (FALSE_ALARM.test(text) && !NOT_FALSE_ALARM.test(text)) {
      await note(`${first} says it was a false alarm: ${quote}. The Urgent job stays open until a colleague has checked and closes it.`);
      return say(t.falseAlarm);
    }
    if (asked === "false_alarm" && (no || gone)) {
      await note(`${first}, asked whether they noticed anything when last inside: ${quote}. The Urgent job stays open until a colleague has checked and closes it.`);
      return say(t.thanks);
    }
    // A neighbour's flat is a new fact for the team, never a false alarm.
    if (NEIGHBOUR.test(text)) await note(`${first}: ${quote}`);
    // Gone, with nothing asked: noted; whoever answers the guest replies.
    if (gone) {
      await note(`${first}: ${quote}`);
      return null;
    }
    // A question of the guest's own is for whoever answers the guest.
    if (text.trim().endsWith("?")) return null;
    if (typeof asked === "number") {
      await note(`${p.intake[asked]!.question} ${first}: ${quote}`);
      return say(t.intake[asked + 1] ?? t.thanks);
    }
    // The first question, after the guest's first message following the safety message.
    const anyAsked = since.some((m) => (m.role === "agent" || m.role === "staff") && typeof this.askedIn(d, p, m.text) === "number");
    if (!anyAsked && t.intake.length && !colleague) {
      if (!NEIGHBOUR.test(text)) await note(`${first}: ${quote}`);
      return say(t.intake[0]!);
    }
    return null;
  }

  /** Which of the danger's questions a message of ours asked: an intake question (its index), the false-alarm question, the "is it gone?" question. */
  private askedIn(c: LoadedCase, p: Playbook, said: string): number | "false_alarm" | "resolved_check" | null {
    const text = said.trim();
    for (const l of DANGER_LANGS) {
      const t = p.danger!.texts[l];
      const i = t.intake.findIndex((q) => text.endsWith(q));
      if (i >= 0) return i;
      if (text === t.falseAlarm) return "false_alarm";
      if (text.includes(fill(t.comms.resolvedCheck, this.vars(c, p, {}, l)))) return "resolved_check";
    }
    return null;
  }

  /**
   * A danger case was opened by a concierge's open_case (a language the rule does not read): escalate
   * it at once and post the safety message, then who answers. The turn's own text is replaced
   * by these messages (`takeRaised`). When it fails the guest still gets the safety text, and the case
   * left not escalated is escalated on the guest's next message.
   */
  async raiseDanger(caseId: string, guestText: string | null, actor: C.Actor): Promise<DangerReply> {
    const em = this.em.fork();
    const c = await em.findOneOrFail(CaseSchema, caseId, { populate: ["conversation"] });
    const conv = await em.findOneOrFail(ConversationSchema, c.conversation.id, { populate: ["reservation", "reservation.unit", "reservation.unit.building"] });
    const lang = await this.dangerLanguage(conv.id, guestText ?? "");
    const reply = await this.withFallback(conv, c.playbookId ?? FALLBACK_PLAYBOOK_ID, lang, "raise", () => this.bus.run((uow) => this.raiseIn(uow, caseId, lang, guestText, actor)));
    this.raised.set(conv.id, reply);
    return reply;
  }

  /** The rule's messages of a turn in which the model opened a danger case: the turn's reply instead of the model's text. */
  takeRaised(conversationId: string): DangerReply | undefined {
    const r = this.raised.get(conversationId);
    this.raised.delete(conversationId);
    return r;
  }

  /** Escalate a danger case (when not yet) and post its safety message, then who answers: in the caller's unit of work. */
  private async raiseIn(uow: Uow, caseId: string, lang: DangerLang, guestText: string | null, actor: C.Actor): Promise<DangerReply> {
    const c = await uow.em.findOneOrFail(CaseSchema, caseId, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
    if (c.status === "triage" || c.status === "self_serve") {
      await this.escalate({ caseId, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false, ...(guestText ? { note: `Guest wrote: “${guestText.trim().slice(0, 300)}”` } : {}) }, actor, new Date(), uow);
    }
    const p = playbookFor(c.playbookId);
    const t = p.danger!.texts[lang];
    const safety = this.safetyText(c, p, lang);
    const messages = [{ text: safety, messageId: (await this.postDanger(c, safety, actor, uow)).id as string | null }];
    // Who answers, as a second message; not while a colleague answers the chat (they are there).
    const conv = await uow.em.findOneOrFail(ConversationSchema, c.conversation.id);
    if (conv.mode === "agent") {
      const person = await this.onDutyFor(uow.em, c);
      const next = nextMessage(t, person ? person.name.split(" ")[0]! : null);
      messages.push({ text: next, messageId: (await this.postDanger(c, next, actor, uow)).id });
    }
    return { caseId: c.id, messages };
  }

  /** The safety message for this apartment: its country's numbers, where its stop valve is, in this language. */
  private safetyText(c: LoadedCase, p: Playbook, lang: DangerLang): string {
    return safetyMessage(p.danger!.texts[lang], this.dangerFacts(p, c.unit.building, appliancesOfUnit(c.unit), lang));
  }

  private dangerFacts(p: Playbook, building: { id: string; country?: string | null; gasEmergencyLine?: string | null }, appliances: C.Appliance[], lang: DangerLang): DangerFacts {
    const n = emergencyFor(p, building);
    // A building whose country has no numbers is a data error (the seed refuses it): no number is guessed.
    if (!n) this.log.error(`building ${building.id}: no emergency numbers for country ${building.country ?? "(none)"} in ${p.id}; "Emergency: 112" said instead`);
    const appliance = p.danger?.appliance ? appliances.find((a) => a.kind === p.danger!.appliance) : undefined;
    const where = (lang === "en" ? appliance?.location : appliance?.locations?.[lang]) ?? null;
    return { fire: n?.fire ?? null, gas: n?.gas ?? null, where };
  }

  /**
   * Run a danger's unit of work; when it fails (the database, the escalation), the guest still gets
   * the playbook's text in this turn: the safety message (then `unreachable`, which never says anyone
   * was told) or its repeat, from the playbook with the country's numbers. It is stored if the database takes it now;
   * nothing retries it later. The error is logged.
   */
  private async withFallback(conv: Conversation, playbookId: string, lang: DangerLang, kind: "raise" | "repeat", work: () => Promise<DangerReply>): Promise<DangerReply> {
    try {
      return await work();
    } catch (err) {
      this.log.error(`danger ${playbookId} in ${conv.id}: ${kind} failed, the playbook's text is sent as it is: ${(err as Error).message}`);
      const p = playbookFor(playbookId);
      const t = p.danger!.texts[lang];
      const unit = conv.reservation!.unit;
      const safety = safetyMessage(t, this.dangerFacts(p, unit.building, appliancesOfUnit(unit), lang));
      const texts = kind === "raise" ? [safety, ...(t.unreachable ? [t.unreachable] : [])] : [`${t.repeat}\n\n${safety}`];
      const messages: DangerReply["messages"] = [];
      for (const text of texts) {
        const stored = await this.conversations.post(conv.id, { role: "agent", text, audience: "everyone", asWritten: true }, FIXIE_UPDATE).catch(() => null);
        messages.push({ text, messageId: stored?.id ?? null });
      }
      return { caseId: null, messages };
    }
  }

  /** Posts a danger message as Fixie's, visible to the guest, as written: never translated. */
  private postDanger(c: LoadedCase, text: string, actor: C.Actor, uow?: Uow) {
    return this.conversations.post(c.conversation.id, { role: "agent", text, audience: "everyone", asWritten: true }, actor, uow);
  }

  /** The guest's latest message in a conversation, or null. */
  /**
   * What the playbook decided at this escalation, for `case.escalated` and the trace: the rules
   * that fired, the jobs opened and those not opened with why, and how the self-help went (the playbook's
   * rounds beside the guest's tries; skipped by a published rule such as F28; never offered).
   */
  private async escalationFacts(
    c: LoadedCase,
    playbook: Playbook,
    input: C.EscalateCase,
    firedRules: string[],
    opened: C.Ticket[],
    existing: Map<string | null | undefined, Ticket>,
    callsPerson: boolean,
  ): Promise<Omit<Extract<C.DomainEvent, { type: "case.escalated" }>, "id" | "at" | "type" | "actor">> {
    const openedSteps = new Set(opened.map((t) => t.playbookStep));
    const skipped = playbook.tickets.flatMap((t) => {
      if (openedSteps.has(t.id)) return [];
      const prior = existing.get(t.id);
      if (prior && prior.status !== "done" && prior.status !== "cancelled") return [];
      const reason = t.when ? `only when ${describe(t.when)}` : prior?.status === "done" ? "done before" : prior?.status === "cancelled" ? "cancelled before" : "not opened";
      return [{ templateId: t.id, reason }];
    });
    let selfHelp: Extract<C.DomainEvent, { type: "case.escalated" }>["selfHelp"] = null;
    if (playbook.selfServe) {
      const rounds = playbook.selfServe.maxRounds;
      const tries = input.selfServeRounds || (input.selfServeFailed ? 1 : 0);
      const said = c.stepsHandedAt ? null : await this.lastGuestText(c.conversation.id);
      const skip = said ? selfHelpSkipped(playbook, said) : null;
      const outcome = skip ? "skipped" : input.selfServeFailed ? "still_not_working" : input.guestRequestedHuman || callsPerson ? "asked_for_person" : c.stepsHandedAt ? "still_not_working" : "not_offered";
      selfHelp = { outcome, tries, rounds, skippedBy: skip?.phrase ?? null };
    }
    return { caseId: c.id, playbookId: playbook.id, revision: c.playbookRevision ?? null, firedRules, opened: opened.map((t) => t.key), skipped, selfHelp };
  }

  async lastGuestText(conversationId: string): Promise<string | null> {
    const m = await this.em.fork().findOne(MessageSchema, { conversation: conversationId, role: "guest" }, { orderBy: { createdAt: "desc" } });
    return m?.text ?? null;
  }

  /**
   * The language a danger's texts are said in: the conversation's; while it is not
   * known, English or German by the message's words, else the guest's profile. Any language without
   * hand-written texts gets English.
   */
  async dangerLanguage(conversationId: string, latest: string | null, uow?: Uow): Promise<DangerLang> {
    // The conversation's own language (the one the guest writes clearly, this message included).
    const conv = await (uow?.em ?? this.em.fork()).findOne(ConversationSchema, conversationId, { populate: ["reservation"] });
    if (conv?.language) return dangerLangOf(conv.language);
    // Not known yet (a first message too short to tell): English or German by its words, else the profile.
    return dangerWordsLang(latest) ?? dangerLangOf(conv?.reservation?.guest.preferredLanguage);
  }

  /**
   * What the guest hears when a person is pulled in. A colleague is named only once they answer the
   * guest; until then nobody has it yet, so the team was told, honestly.
   */
  private async personLine(em: EntityManager, c: LoadedCase): Promise<string> {
    const answering = await em.findOne(ConversationMemberSchema, { conversation: c.conversation.id, kind: "staff", answering: true, leftAt: null }, { populate: ["staff"] });
    if (!answering?.staff) return PASSED_TO_TEAM;
    // The guest hears a colleague's name only once that colleague has written to them.
    const wrote = (await em.count(MessageSchema, { conversation: c.conversation.id, role: "staff", audience: "everyone", author: { id: answering.staff.id } })) > 0;
    return wrote ? `${firstName(answering.staff.name)} from our team will answer you here.` : NOT_TAKEN_YET;
  }

  /**
   * Fixie's team-only note in the case's room. The first is the summary; a later one keeps
   * only its new facts, as one line, and nothing is written when nothing is new. The first note of the
   * conversation says which language the guest writes when it is not English, once.
   */
  /** Whether the guest tried the steps in this case: the one fact the escalation recorded (`guestTried`). */
  private async triedSteps(em: EntityManager, caseId: string): Promise<boolean> {
    return !!(await em.findOne(CaseSchema, caseId, { fields: ["guestTried"] }))?.guestTried;
  }

    private async fixieNote(c: LoadedCase, text: string, actor: C.Actor, uow: Uow): Promise<void> {
    const all = await uow.em.find(MessageSchema, { conversation: c.conversation.id }, { orderBy: MESSAGE_ORDER });
    const fixie = all.filter((m) => m.audience !== "everyone" && m.role === "agent" && m.author?.id === FIXIE_MEMBER.id);
    const line = newFactsOnly(text, fixie.filter((m) => m.createdAt >= c.createdAt).map((m) => m.text));
    if (!line) return;
    await this.conversations.postFixieNote(c.conversation.id, this.withLanguage(line, all, fixie), actor, uow);
  }

  /** "… Guest writes in German.", once per conversation, when the guest does not write English. */
  private withLanguage(line: string, all: { role: string; audience: string; text: string }[], fixie: { text: string }[]): string {
    const lang = guestLanguage(all.filter((m) => m.role === "guest" && m.audience === "everyone").map((m) => m.text));
    const said = (t: string) => /\b(writes|writing|speaks|speaking) (in )?[A-Z]\w+/.test(t);
    if (!lang || lang === "en" || said(line) || fixie.some((m) => said(m.text))) return line;
    return `${line.replace(/\s+$/, "")}${/[.!?]$/.test(line.trim()) ? "" : "."} Guest writes in ${languageName(lang)}.`;
  }

  /** A team-only note from Fixie on the conversation's open case (only new facts). */
  async noteOnOpenCase(conversationId: string, text: string, actor: C.Actor): Promise<void> {
    const open = await this.cases.openCaseOf(conversationId);
    if (!open) return;
    await this.bus.run(async (uow) => {
      const c = await uow.em.findOneOrFail(CaseSchema, open.id, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
      await this.fixieNote(c, text, actor, uow);
    });
  }

  /**
   * The concierge pulls a person in, now, for a reason: the same path as "I want a person".
   * The open case escalates as always; a case of this stay that is over (the guest was moved, it was
   * fixed) gets the hand-over without being reopened (a follow-up after a move belongs to it); with no
   * case at all, one is opened for it.
   */
  async callPerson(scope: ConversationScope, input: { kind: C.HandoverKind; reason: string; topic?: string }, actor: C.Actor): Promise<C.GuestSafeProgress> {
    const handover = { kind: input.kind, reason: capReason(input.reason) };
    // The case this message is about, when two are open (as reportProgress).
    let open = await this.answeringCaseOf(scope.conversationId);
    // Urgent, but Fixie has not been through the playbook's own questions and steps yet: the team is
    // alerted, the guest is not told; a person is promised once the steps fail or cannot be done.
    if (input.kind === "urgent") {
      const said = open ? null : playbookBySignals((await this.lastGuestText(scope.conversationId)) ?? "");
      if (!open && said && !said.danger && (said.selfServe || said.intake.length)) open = await this.cases.open({ conversationId: scope.conversationId, playbookId: said.id, summary: said.title }, actor);
      if (open && (open.status === "triage" || open.status === "self_serve") && !isDanger(open.playbookId)) {
        await this.bus.run(async (uow) => {
          const c = await uow.em.findOneOrFail(CaseSchema, open!.id, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
          await this.ensureHandover(c, handover, undefined, actor, uow);
        });
        return { escalated: false, guestMessage: URGENT_ALERTED_SILENTLY, case: await this.guestCaseView(open.id) };
      }
    }
    const target = open ? { c: open, fresh: false, earlier: [] as string[] } : await this.caseForRequest(scope, input, actor);
    // Asked again for what a colleague already has: say so; nothing new is opened (a new reason may still add a line).
    const already = await this.openHandoverOf(target.c.id);
    const answer = (r: C.GuestSafeProgress): C.GuestSafeProgress =>
      already && PERSON_CALL_RANK[already.handoverKind ?? "asked_for_person"] >= PERSON_CALL_RANK[input.kind] ? { ...r, alreadyAsked: true } : r;
    // Only the guest asking for a person escalates the work through the playbook; money, an answer or
    // urgency pull a person into the room and nothing else. A case without a playbook ("other")
    // has no work but the answer, which the hand-over is.
    const escalates = PERSON_CALLS.find((k) => k.kind === input.kind)?.escalatesWork ?? false;
    if (open && escalates && open.playbookId !== FALLBACK_PLAYBOOK_ID) {
      return answer(await this.reportProgress(scope, { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true, handover }, actor));
    }
    const guestMessage = await this.bus.run(async (uow) => {
      const c = await uow.em.findOneOrFail(CaseSchema, target.c.id, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
      // A case of its own: the team reads first which earlier cases of this stay there were.
      if (target.earlier.length) await this.fixieNote(c, `Earlier in this stay: ${target.earlier.join("; ")}.`, actor, uow);
      await this.ensureHandover(c, handover, undefined, actor, uow);
      if (target.fresh) {
        await this.cases.setStatus(c.id, "escalated", actor, uow);
        await this.applyGuestLine(c, actor, uow);
      }
      return this.personLine(uow.em, c);
    });
    // The playbook escalates on what the guest said (a follow-up, every tap cold): calling a colleague does not stop it.
    if (open && (open.status === "triage" || open.status === "self_serve") && (await this.guestSaysEscalates(open, scope.conversationId))) {
      await this.escalate({ caseId: open.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, actor);
    }
    return answer({ escalated: true, guestMessage, case: await this.guestCaseView(target.c.id) });
  }

  private async guestSaysEscalates(c: C.Case, conversationId: string): Promise<boolean> {
    const said = ((await this.lastGuestText(conversationId)) ?? "").toLowerCase();
    return (getPlaybook(c.playbookId)?.escalateWhen ?? []).some((w) => w.kind === "guest_says" && matchedWords({ signals: w.anyOf }, said).length > 0);
  }

  /**
   * The case a request without an open case belongs to: the one that ended with the guest's
   * move in this stay; the one whose money request is still undecided; the same problem closed within
   * `FOLLOW_UP_MS`, reopened; else a case of its own, titled by the request, with the earlier cases named
   * for the team. A closed case never takes a new request while it stays closed.
   */
  private async caseForRequest(
    scope: ConversationScope,
    input: { kind: C.HandoverKind; reason: string; topic?: string },
    actor: C.Actor,
  ): Promise<{ c: C.Case; fresh: boolean; earlier: string[] }> {
    const em = this.em.fork();
    const stay = await em.find(CaseSchema, { conversation: scope.conversationId, reservation: scope.reservationId, ...PROBLEM_CASES }, { orderBy: { createdAt: "asc" } });
    for (const c of [...stay].reverse()) if (await this.closedByMove(em, c.id)) return { c: await this.cases.get(c.id), fresh: false, earlier: [] };
    // Money: the stay's case whose money request is still undecided takes it, as in the console's
    // assisted mode, so one request never makes two needs.
    if (input.kind === "money") for (const c of [...stay].reverse()) if (await moneyUndecided(em, c.id)) return { c: await this.cases.get(c.id), fresh: false, earlier: [] };
    // The same problem soon after it was closed ("the heating is off again"): that case, reopened.
    // "isn't" reads as "is not", the way the playbooks' signal phrases are written.
    const words = `${input.topic ?? ""} ${input.reason}`.replace(/n['’]t\b/gi, " not");
    for (const c of [...stay].reverse()) {
      const playbook = getPlaybook(c.playbookId);
      if (!playbook || c.playbookId === FALLBACK_PLAYBOOK_ID || !matchedWords(playbook, words).length) continue;
      // When it was closed: the step from an open status, not a later "resolved" to "closed".
      const steps = await em.find(EventSchema, { caseId: c.id, type: "case.status_changed" }, { orderBy: { at: "asc" } });
      const over = (x: C.CaseStatus) => x === "resolved" || x === "closed";
      const closed = steps.findLast((e) => e.payload.type === "case.status_changed" && !over(e.payload.from) && over(e.payload.to));
      if (closed && Date.now() - closed.at.getTime() <= FOLLOW_UP_MS) return { c: await this.cases.get(c.id), fresh: true, earlier: [] };
    }
    const fallback: Record<C.HandoverKind, string> = { money: "Refund request", asked_for_person: "Request for a person", needs_answer: "Question for the team", urgent: "Urgent request" };
    const title = input.kind === "money" ? fallback.money : input.topic?.trim() ? shortTitle(input.topic) : fallback[input.kind];
    const c = await this.cases.open({ conversationId: scope.conversationId, playbookId: FALLBACK_PLAYBOOK_ID, summary: title }, actor);
    const earlier = stay.map((x) => `${getPlaybook(x.playbookId) && x.playbookId !== FALLBACK_PLAYBOOK_ID ? getPlaybook(x.playbookId)!.title : x.summary} (${x.status === "resolved" || x.status === "closed" ? "closed" : x.status})`);
    return { c, fresh: true, earlier };
  }

  /** The case's open "asked for a person" ticket, if any. */
  private async openHandoverOf(caseId: string | undefined): Promise<Ticket | null> {
    if (!caseId) return null;
    return this.em.fork().findOne(TicketSchema, { case: caseId, playbookStep: HANDOVER_STEP, status: { $in: [...OPEN_TICKET_STATUSES] } });
  }

  /** The colleague on duty in the guest communication team that answers this apartment's guests. */
  private async onDutyFor(em: EntityManager, c: LoadedCase): Promise<C.RoomMember | null> {
    const teams = await loadTeams(em, { kind: "guest_communication" });
    const team = teamFor(teams, "guest_communication", c.unit.city, c.unit.manager.id);
    const p = team?.people?.find((x) => x.id === team.onDutyId);
    return p ? { id: p.id, name: p.name } : null;
  }

  /**
   * A room starts with the guest and the AI concierge; people are pulled in when one is needed.
   * Adds the colleague (once) and leaves a team-only line saying why.
   */
  private async pullIn(c: LoadedCase, who: C.RoomMember, why: string, actor: C.Actor, uow: Uow): Promise<boolean> {
    const conv = await this.conversations.get(c.conversation.id, uow);
    if (conv.members.some((m) => m.id === who.id)) return false;
    await this.conversations.setMember(conv.id, who, true, actor, uow);
    // One name for the AI wherever a colleague reads: Fixie. The real reason.
    const all = await uow.em.find(MessageSchema, { conversation: conv.id }, { orderBy: MESSAGE_ORDER });
    const fixie = all.filter((m) => m.audience !== "everyone" && m.role === "agent" && m.author?.id === FIXIE_MEMBER.id);
    await this.conversations.post(conv.id, { role: "agent", text: this.withLanguage(`Fixie added ${who.name}: ${why}.`, all, fixie), audience: "team", author: FIXIE_MEMBER }, actor, uow);
    return true;
  }

  /**
   * A colleague starts (or stops) answering the guest. Answering is taking the work: the open
   * guest-communication tickets of the conversation's case that nobody has taken become theirs, in
   * the same unit of work, so the case reads as theirs and on track (the "asked for a person"
   * ticket is answered by the takeover itself and stays out). Handing back to the AI releases what
   * they got this way and have not started, so the team is told again. A team case's conversation
   * has no guest to answer.
   */
  async answerGuest(conversationId: string, input: C.SetConversationMode, actor: C.Actor, outer?: Uow): Promise<C.Conversation> {
    return this.bus.within(outer, async (uow) => {
      const before = await uow.em.findOneOrFail(ConversationSchema, conversationId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!before.reservation) throw new BadRequestException(`Conversation ${conversationId} has no guest: nobody answers it`);
      const said = roomOf(before);
      const was = said.assigneeId ? { staffId: said.assigneeId, name: said.assigneeName ?? said.assigneeId } : null;
      const wasMode = before.mode;
      const conv = await this.conversations.setMode(conversationId, input, actor, uow);
      // Handed back from a colleague: the guest reads once that Fixie answers again.
      if (input.mode === "agent" && wasMode !== "agent") await this.conversations.post(conversationId, { role: "system", text: "Fixie is back to help.", audience: "everyone" }, actor, uow);
      const c = await uow.em.findOne(CaseSchema, { conversation: conversationId, status: { $nin: ["resolved", "closed"] }, ...PROBLEM_CASES }, { orderBy: { createdAt: "desc" } });
      if (!c) return conv;
      const open = (await uow.em.find(TicketSchema, { case: c.id, team: "guest_communication", status: { $in: [...OPEN_TICKET_STATUSES] } }, { orderBy: { createdAt: "asc" } })).filter(
        (t) => t.playbookStep !== HANDOVER_STEP,
      );
      // Handing back (or handing to someone else): release what the one answering took this way and has not started.
      if (was && (input.mode === "agent" || input.assigneeId !== was.staffId)) {
        for (const t of open.filter((x) => x.status === "todo" && x.assignee?.id === was.staffId)) {
          if (await this.selfAssigned(uow.em, t.id, was.staffId)) await this.tickets.assign(t.id, { assignee: null }, actor, uow);
        }
      }
      if (input.mode === "agent" || actor.type !== "staff" || input.assigneeId !== actor.staffId) return conv;
      for (const t of open.filter((x) => !x.assignee)) await this.tickets.assign(t.id, { assigneeId: actorStaffId(actor) }, actor, uow);
      return conv;
    });
  }

  /**
   * The colleague has a job of one of the conversation's open cases that is the work itself (not guest
   * communication's, not the hand-over): a technician in the case's group. What they write
   * to everyone is said in the group; it does not make them the one who answers the guest.
   */
  async worksOnCase(conversationId: string, actor: C.Actor): Promise<boolean> {
    if (actor.type !== "staff") return false;
    const em = this.em.fork();
    const open = await em.find(CaseSchema, { conversation: conversationId, status: { $nin: ["resolved", "closed"] }, ...PROBLEM_CASES }, { fields: ["id"] });
    if (!open.length) return false;
    const jobs = await em.find(TicketSchema, { case: { $in: open.map((c) => c.id) }, assignee: actorStaffId(actor) ?? "", team: { $ne: "guest_communication" }, status: { $ne: "cancelled" } }, { fields: ["id", "playbookStep"] });
    return jobs.some((t) => t.playbookStep !== HANDOVER_STEP);
  }

  /** The ticket's current assignment was made by that colleague themselves (a takeover), not handed to them by a lead. */
  private async selfAssigned(em: EntityManager, ticketId: string, staffId: string): Promise<boolean> {
    const last = await em.findOne(EventSchema, { ticketId, type: "ticket.assigned" }, { orderBy: { at: "desc" } });
    return !!last && last.actor.type === "staff" && last.actor.staffId === staffId;
  }

  /**
   * A colleague answers the guest (takes over, or writes in the room): every open "asked for a person"
   * ticket of the conversation is answered, whichever case it hangs on (a refund asked on an
   * older case is not left open for ever).
   */
  async closeHandover(conversationId: string, actor: C.Actor): Promise<C.Ticket[]> {
    const em = this.em.fork();
    const cases = await em.find(CaseSchema, { conversation: conversationId }, { fields: ["id"] });
    if (!cases.length) return [];
    const open = await em.find(TicketSchema, { case: { $in: cases.map((c) => c.id) }, playbookStep: HANDOVER_STEP, status: { $in: [...OPEN_TICKET_STATUSES] } });
    const who = actor.type === "staff" ? actor.name : "A colleague";
    const closed: C.Ticket[] = [];
    for (const t of open) closed.push(await this.tickets.changeStatus(t.id, { to: "done", reason: `${who} answered the guest` }, actor));
    return closed;
  }

  /** escalate() for the guest-facing agent: the case comes from the conversation, the answer is guest-safe. */
  async reportProgress(scope: ConversationScope, input: Omit<C.EscalateCase, "caseId">, actor: C.Actor): Promise<C.GuestSafeProgress> {
    // The case this message answers, when two are open.
    const open = await this.answeringCaseOf(scope.conversationId);
    if (!open) throw new NotFoundException("No open case in this conversation. Open one first.");
    // The guest's words may name another problem no open case has: the model is told, and opens it if so.
    const words = (await this.lastGuestText(scope.conversationId)) ?? "";
    const said = playbookBySignals(words);
    const aboutOpen = open.playbookId && open.playbookId !== FALLBACK_PLAYBOOK_ID && matchedWords(playbookFor(open.playbookId), words).length > 0;
    let otherProblem: C.GuestSafeProgress["otherProblem"];
    if (said && !aboutOpen && said.id !== open.playbookId && !said.danger && !said.answerOnly && !said.settle && !isDanger(open.playbookId)) {
      const others = await this.cases.list({ conversationId: scope.conversationId });
      if (!others.some((c) => c.playbookId === said.id && c.status !== "resolved" && c.status !== "closed")) {
        otherProblem = { playbookId: said.id, title: said.title, hint: `If the guest reports this as a new problem (not a wish, not part of the open one), open it with open_case ("${said.id}") and handle it as its playbook says; never say a job was asked for it before.` };
      }
    }
    const r = await this.escalate({ ...input, caseId: open.id }, actor);
    return { escalated: r.escalated, guestMessage: r.guestMessage, case: await this.guestCaseView(open.id), ...(otherProblem ? { otherProblem } : {}) };
  }

  /**
   * Keep a case's tickets true to what's happening (the dispatcher's rules): widen
   * reservation-scoped tickets to the apartment when the next guest is close, and open follow-ups
   * whose condition now holds. Under a case lock, idempotent: safe to call on every event.
   */
  async dispatch(caseId: string, actor: C.Actor, now = new Date()): Promise<{ widened: string[]; opened: C.Ticket[] }> {
    return this.bus.run(async (uow) => {
      const { em } = uow;
      const c = await em.findOneOrFail(CaseSchema, caseId, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
      if (c.status === "resolved" || c.status === "closed") return { widened: [], opened: [] };
      const playbook = playbookFor(c.playbookId);
      const facts = await this.facts(em, c, { caseId, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, now);
      const own = await em.find(TicketSchema, { case: caseId }, { orderBy: { createdAt: "asc" } });

      const widened: string[] = [];
      for (const t of own) {
        if (t.status === "done" || t.status === "cancelled") continue;
        const reason = scopeToWiden(t.scope, playbook.tickets.find((x) => x.id === t.playbookStep), facts);
        if (!reason) continue;
        await this.tickets.changeScope(t.id, { scope: { kind: "unit", unitId: c.unit.id }, reason }, actor, uow);
        widened.push(t.key);
      }

      const opened: C.Ticket[] = [];
      // Follow-ups are for a guest's problem; on a team case the team that opened it decides the work.
      if (c.reservation && (c.status === "escalated" || c.status === "in_progress")) {
        const already = new Set(own.map((t) => t.playbookStep));
        const unitIds = (await em.find(UnitSchema, { building: c.unit.building.id }, { fields: ["id"] })).map((u) => u.id);
        for (const { template, reason } of followUps(playbook, facts)) {
          if (already.has(template.id)) continue;
          const ticket = this.instantiate(template, c, unitIds, this.vars(c, playbook));
          // Work before the next arrival is due before the guest comes, not a day later.
          const dueAt = dueBeforeArrival(template, facts.now, facts.nextCheckIn);
          opened.push(await this.tickets.create({ ...ticket, description: `${ticket.description}\n\nWhy:\n- ${reason}` }, actor, uow, { dueAt }));
        }
      }
      return { widened, opened };
    });
  }

  /**
   * The guest answered "is it fixed?", by rule whoever answers the guest: a tapped chip
   * (both modes, `answering`: the guest's message it came with), or a colleague acting on the guest's
   * typed words (`fromWords`). All of it under the case's lock, checked there: the question is open
   * (the job the guest waits for is marked done, the case is not closed) and, for typed words, the
   * guest wrote after it. Null otherwise (a second tap, a stale chip, a click racing the chip): nothing
   * happens to the work (a tap is then answered by `answerNoted`; a click gets a 409). Yes confirms
   * the case as the guest's confirmation; no reopens the job the question was about, by its id (or
   * calls a person when there is none). Fixie says what happened in the chat as an update (in the guest's language), which answers the guest's message.
   */
  async answerConfirm(caseId: string, answer: "yes" | "no", actor: C.Actor = { type: "guest" }, opts: { answering?: string; fromWords?: boolean } = {}): Promise<ConfirmOutcome | null> {
    return this.bus.run(async (uow) => {
      const { em } = uow;
      const c = await em.findOneOrFail(CaseSchema, caseId, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!c.reservation || c.status === "resolved" || c.status === "closed") return null;
      const asked = await this.visitOf(em, c.id);
      if (asked?.status !== "done") return null;
      const said = await em.find(MessageSchema, { conversation: c.conversation.id, audience: "everyone" }, { orderBy: MESSAGE_ORDER });
      let answering = opts.answering;
      let quote: string | undefined;
      if (opts.fromWords) {
        const words = afterQuestionMessages(said, c.guestStatus ?? null);
        if (!words.length) return null; // the guest has not written since the question
        const last = words.at(-1)!;
        answering = last.id;
        quote = (last.textEn ?? last.text).trim();
      }
      const conv = await em.findOneOrFail(ConversationSchema, c.conversation.id);
      // A tap's reply carries the tap's own round (it stands right after the tap in every history).
      const reply = (text: string) => this.conversations.post(c.conversation.id, { role: "agent", text, audience: "everyone", kind: "update", ...(answering ? { answersMessageId: answering } : {}), ...(opts.fromWords ? {} : answering ? { round: answering } : {}) }, FIXIE_UPDATE, uow);
      if (answer === "yes") {
        await this.cases.setStatus(c.id, "resolved", actor, uow);
        await this.cases.setGuestStatus(c.id, genericGuestComms.resolvedConfirmed, actor, uow);
        await reply(genericGuestComms.resolvedConfirmed);
        return "confirmed";
      }
      const out = await this.notFixedIn(c, asked, actor, uow, quote ? { quote } : {});
      // While Fixie answers it says it the way it did before, with the apology; a colleague's chat gets the facts.
      await reply(conv.mode === "agent" ? `${genericGuestComms.notFixedSorry} ${out.line}` : out.line);
      return out.ticket ? "reopened" : "person_called";
    });
  }

  /**
   * The guest tapped "Yes" / "No": the case is the one the chips were offered for (the
   * conversation's latest, as `StreamService.chipsOffered` reads it), judged under its lock.
   */
  async confirmByChip(conversationId: string, answer: "yes" | "no", messageId: string): Promise<ConfirmOutcome | null> {
    const latest = await this.cases.latestCaseOf(conversationId);
    const out = latest ? await this.answerConfirm(latest.id, answer, { type: "guest" }, { answering: messageId }) : null;
    if (!out) await this.answerNoted(conversationId, messageId, answer);
    return out;
  }

  /**
   * A tap on "Yes" / "No" that no longer answers an open question (a double tap, a tap after the
   * case moved on, one the api had stopped offering): nothing happens to the work, but the guest is
   * answered in one short update, in their language, that answers that message
   * (`answersMessageId`) and carries its round, so the board never counts the guest as waiting for it.
   * When the tap says the opposite of what happened (a "No" after the case was closed, a "Yes" while
   * the job is open again), the line says what is true and the team is told in a note; otherwise
   * "We noted your answer already. …".
   */
  async answerNoted(conversationId: string, messageId: string, answer?: "yes" | "no"): Promise<void> {
    const g = genericGuestComms;
    const em = this.em.fork();
    const latest = answer ? await this.cases.latestCaseOf(conversationId) : null;
    const over = !!latest && (latest.status === "resolved" || latest.status === "closed");
    const asked = latest && !over ? await this.visitOf(em, latest.id) : null;
    const opposite = answer === "no" && over ? "closed" : answer === "yes" && !!asked && asked.status !== "done" ? "open" : null;
    const text = opposite === "closed" ? g.answerAfterClosed : opposite === "open" ? g.answerWhileOpen : g.answerNoted;
    await this.bus.run(async (uow) => {
      await this.conversations.post(conversationId, { role: "agent", text, audience: "everyone", kind: "update", answersMessageId: messageId, round: messageId }, FIXIE_UPDATE, uow);
      if (!opposite || !latest) return;
      const tap = await uow.em.findOne(MessageSchema, messageId, { fields: ["text"] });
      const c = await uow.em.findOneOrFail(CaseSchema, latest.id, { populate: ["reservation"] });
      const who = c.reservation ? c.reservation.guest.fullName.split(" ")[0] : "The guest";
      const note =
        opposite === "closed"
          ? `${who} tapped “${tap?.text ?? "No"}” after the case was closed. Fixie asked ${who} to write what is still not right.`
          : `${who} tapped “${tap?.text ?? "Yes"}” while “${asked!.title}” is open again. Check whether the job is still needed.`;
      await this.conversations.post(conversationId, { role: "agent", text: note, audience: "team", author: FIXIE_MEMBER }, FIXIE_UPDATE, uow);
    });
  }

  /**
   * A colleague acts on what the guest wrote after "is it fixed?" (the Fix tab's "It is not
   * fixed" / "It is fixed") on this case: the same rule as the guest's chip, the guest's latest words
   * after the question quoted for the team. Refused unless the question is open and the guest wrote since.
   */
  async answerFromWords(caseId: string, answer: "yes" | "no", actor: C.Actor, conversationId?: string): Promise<ConfirmOutcome | null> {
    if (conversationId && (await this.cases.get(caseId)).conversationId !== conversationId) return null;
    return this.answerConfirm(caseId, answer, actor, { fromWords: true });
  }

  /**
   * A tap on "Yes" / "No" the api did not offer when it arrived is about a question only once there
   * is one to be about: the guest's latest case has a job they wait for, or is over. While
   * they try the steps alone (no job), it is words, read by whoever answers them.
   */
  async staleTapHasQuestion(conversationId: string): Promise<boolean> {
    const latest = await this.cases.latestCaseOf(conversationId);
    if (!latest) return false;
    if (latest.status === "resolved" || latest.status === "closed") return true;
    return !!(await this.visitOf(this.em.fork(), latest.id));
  }

  /**
   * "Close without Mei's answer": the guest was asked "is it fixed?" and did not answer for
   * two hours, or has checked out. Who closed it is the event's actor; the room says the guest did not
   * confirm; the guest reads "We have closed this. Write here if it is not right." Null when not allowed.
   */
  async closeWithoutAnswer(caseId: string, actor: C.Actor, now = new Date(), outer?: Uow): Promise<C.Case | null> {
    return this.bus.within(outer, async (uow) => {
      const { em } = uow;
      const c = await em.findOneOrFail(CaseSchema, caseId, { populate: CASE_POPULATE, lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!c.reservation || c.status === "resolved" || c.status === "closed") return null;
      const asked = await this.visitOf(em, c.id);
      if (asked?.status !== "done") return null;
      const said = await em.find(MessageSchema, { conversation: c.conversation.id, audience: "everyone" }, { orderBy: MESSAGE_ORDER });
      if (!closeWithoutAnswerAllowed(said, c.guestStatus ?? null, c.reservation.checkOutAt, now)) return null;
      const who = actor.type === "staff" ? actor.name.split(" ")[0] : "A colleague";
      const first = c.reservation.guest.fullName.split(" ")[0];
      // After check-out a guest may have written something other than yes or no since the question:
      // that is not "without an answer", it is a close after they left.
      const wrote = afterQuestionMessages(said, c.guestStatus ?? null).length > 0;
      const note = wrote ? `${who} closed it after ${first} checked out. ${first} did not confirm that it is fixed.` : `${who} closed it without ${first}'s answer: ${first} did not confirm that it is fixed.`;
      await this.conversations.post(c.conversation.id, { role: "agent", text: note, audience: "team", author: FIXIE_MEMBER }, actor, uow);
      await this.cases.setStatus(c.id, "resolved", actor, uow, { unconfirmed: true });
      // Said in the chat too: a finished headline ("Closed") shows no line under it.
      await this.conversations.post(c.conversation.id, { role: "system", text: genericGuestComms.closedUnconfirmed, audience: "everyone", kind: "update" }, FIXIE_UPDATE, uow);
      return this.cases.setGuestStatus(c.id, genericGuestComms.closedUnconfirmed, actor, uow);
    });
  }

  /**
   * The guest says the job they were asked about is not fixed: that job is reopened by its id
   * ("the guest says it is not fixed", the board's and the Fix tab's reading), back with the person who
   * had it; the case waits for a team again. When it cannot be reopened, a person is called (guest
   * communication: "says it is not fixed, no job to reopen"). Returns the guest's line as it is now.
   */
  private async notFixedIn(c: LoadedCase, asked: Ticket, actor: C.Actor, uow: Uow, opts: { quote?: string } = {}): Promise<{ ticket: C.Ticket | null; line: string }> {
    const playbook = playbookFor(c.playbookId);
    const first = c.reservation?.guest.fullName.split(" ")[0] ?? "The guest";
    const template = playbook.tickets.find((t) => t.id === asked.playbookStep);
    const now = new Date();
    const facts = template ? await this.facts(uow.em, c, { caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, now) : null;
    const dueAt = template && facts ? dueBeforeArrival(template, now, facts.nextCheckIn) : null;
    const quoted = opts.quote ? ` ${first} wrote: “${opts.quote}”.` : "";
    const reason = `${first} says it is not fixed.${quoted}`;
    let ticket: C.Ticket | null = null;
    if (asked.status === "done") {
      ticket = await this.tickets.reopen(asked.id, { reason, slaMinutes: template?.slaMinutes ?? NOT_FIXED_SLA_MINUTES, dueAt, cause: "guest_not_fixed" }, actor, uow);
      if (ticket.status !== "todo") ticket = null;
    }
    await this.cases.setStatus(c.id, "escalated", actor, uow);
    if (!ticket) {
      await this.ensureHandover(c, { kind: "needs_answer", reason: `${first} says it is not fixed, and there is no job to reopen.${quoted}` }, undefined, actor, uow);
      await this.cases.setGuestStatus(c.id, colleagueAnswersLine(await this.conversations.get(c.conversation.id)), actor, uow);
      return { ticket: null, line: (await this.cases.get(c.id, uow)).guestStatus ?? genericGuestComms.notFixedNoJob };
    }
    await this.conversations.post(c.conversation.id, { role: "agent", text: reason, audience: "team", author: FIXIE_MEMBER }, actor, uow);
    await this.applyGuestLine(c, actor, uow);
    return { ticket, line: (await this.cases.get(c.id, uow)).guestStatus ?? notFixedBackLine(ticket) };
  }

  /** The guest confirms it's fixed, or a person closes it. Open tickets stay with their teams. */
  async resolve(input: C.ResolveCase, actor: C.Actor, outer?: Uow): Promise<C.Case> {
    return this.bus.within(outer, async (uow) => {
      const resolved = await this.cases.setStatus(input.caseId, "resolved", actor, uow);
      if (!resolved.reservationId) return resolved; // a team case: no guest to tell
      const text = input.guestConfirmed ? genericGuestComms.resolvedConfirmed : genericGuestComms.resolvedByStaff;
      return this.cases.setGuestStatus(input.caseId, text, actor, uow);
    });
  }

  /** A playbook ticket for this case. A team case has no stay, so "this stay" means the apartment. */
  private instantiate(template: TicketTemplate, c: LoadedCase, buildingUnitIds: string[], vars: Record<string, unknown>): C.CreateTicket {
    const ctx = { caseId: c.id, reservationId: c.reservation?.id ?? "", unitId: c.unit.id, buildingId: c.unit.building.id, buildingUnitIds, vars };
    return instantiateTicket(c.reservation || template.scope !== "reservation" ? template : { ...template, scope: "unit" }, ctx);
  }

  /**
   * A team case closes by itself once its work is over: every ticket done or cancelled, at least
   * one done (there is no guest to confirm). Re-reads under the case lock, so concurrent triggers
   * converge; a person can still close or reopen it by hand.
   */
  async closeTeamCaseIfDone(caseId: string, actor: C.Actor): Promise<boolean> {
    return this.bus.run(async (uow) => {
      const c = await uow.em.findOneOrFail(CaseSchema, caseId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (c.reservation || c.status === "resolved" || c.status === "closed") return false;
      const own = await uow.em.find(TicketSchema, { case: caseId });
      if (!own.length || !own.every((t) => t.status === "done" || t.status === "cancelled") || !own.some((t) => t.status === "done")) return false;
      await this.cases.setStatus(caseId, "resolved", actor, uow);
      return true;
    });
  }

  /** Values for {placeholders} in playbook texts. */
  vars(c: LoadedCase, playbook: Playbook, extra: Record<string, unknown> = {}, lang: DangerLang = "en"): Record<string, unknown> {
    const kind = playbook.selfServe?.appliance ?? playbook.danger?.appliance;
    const appliance = kind ? appliancesOfUnit(c.unit).find((a) => a.kind === kind) : undefined;
    // A danger's emergency numbers for the building's country (none guessed), and where to act, in the guest's language.
    const numbers = playbook.danger ? emergencyFor(playbook, c.unit.building) : null;
    // A number that cannot be read: the EU's 112 in its place, never a placeholder, and the error logged.
    if (playbook.danger && !numbers) this.log.error(`building ${c.unit.building.id}: no emergency numbers for country ${c.unit.building.country ?? "(none)"} in ${playbook.id}; 112 said instead`);
    const texts = playbook.danger?.texts[lang];
    const where = (lang === "en" ? appliance?.location : appliance?.locations?.[lang]) ?? texts?.whereUnknown ?? "";
    return {
      unit: { code: c.unit.name, name: c.unit.name },
      building: buildingVars(c.unit.building),
      reservation: { code: c.reservation?.externalId ?? "" },
      guest: { name: c.reservation?.guest.fullName ?? "the team", first: c.reservation?.guest.fullName.split(" ")[0] ?? "The guest" },
      case: { summary: c.summary },
      appliance: { model: appliance?.model ?? "unknown model", where },
      ...(playbook.danger ? { emergency: { fire: numbers?.fire ?? EU_EMERGENCY, gas: numbers?.gas ?? "" } } : {}),
      ...extra,
    };
  }

  private async facts(em: EntityManager, c: LoadedCase, input: C.EscalateCase, now: Date): Promise<CaseFacts> {
    // This problem's words only: an F28 in a case closed days ago does not escalate this one.
    const since = await problemSince(em, c.conversation.id, c.id, c.reservation ? (await this.lastMove({ conversationId: c.conversation.id, reservationId: c.reservation.id }, em))?.at : null);
    const guestMessages = await em.find(MessageSchema, { conversation: c.conversation.id, role: "guest", ...(since ? { createdAt: { $gt: new Date(since) } } : {}) }, { orderBy: MESSAGE_ORDER });
    const next = await this.nextArrival(em, c.unit.id, c.reservation?.id ?? "", c.reservation?.checkInAt ?? now);
    const earlier = await em.find(CaseSchema, { unit: c.unit.id, playbookId: c.playbookId, id: { $ne: c.id } }, { fields: ["createdAt"] });
    return {
      now,
      timeZone: timeZoneOf(c.unit.city),
      severity: c.severity,
      selfServeFailed: input.selfServeFailed,
      selfServeRounds: input.selfServeRounds,
      guestRequestedHuman: input.guestRequestedHuman,
      guestText: guestMessages.map((m) => m.text).join("\n"),
      nextCheckIn: next?.checkInAt ?? null,
      previousSameTypeCases: earlier.map((e) => e.createdAt),
      doorKind: doorKindOf(c.unit),
    };
  }

  private nextArrival(em: EntityManager, unitId: string, reservationId: string, after: Date) {
    return em.findOne(
      ReservationSchema,
      { unit: unitId, id: { $ne: reservationId }, checkInAt: { $gte: after }, lifecycleState: { $nin: NO_NIGHTS } },
      { orderBy: { checkInAt: "asc" } },
    );
  }
}

