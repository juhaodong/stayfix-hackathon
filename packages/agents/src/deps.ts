import type { FlowStats } from "@stayfix/playbook";
import type { OpsViewer } from "./tools/scope.js";
import type { OutsideWorldPlace, OutsideWorldSearchLog } from "./tools/outside-world/look-up.js";
import type { TavilyClient } from "./tools/outside-world/tavily.js";
import type {
  DeviceKind,
  ApartmentDetail,
  ApartmentSummary,
  FileHit,
  GuestCaseView,
  GuestSafeContext,
  GuestSafeProgress,
  HandoverKind,
  ReservationContext,
  Ticket,
  TeamKind,
  JobDetail,
  JobView,
  MarkerKind,
  WhereIsResult,
  QuickReply,
  StayTimeChange,
  StayTimesNow,
  StayTimesResult,
} from "@stayfix/contracts";

/** Which conversation an agent run belongs to. Set by the api per run, never by the model. */
export interface ConversationScope {
  conversationId: string;
  reservationId: string;
  /** What the guest wrote in this case so far, for the rules a published change adds. */
  guestSaid?: string;
}

/** open_case said no: nothing was opened, and why. */
export interface CaseNotOpened {
  opened: false;
  reason: string;
}

/**
 * What the guest-facing concierge may do. Everything is bound to the run's conversation, and
 * every answer is guest-safe: no other guests' data, no ticket internals, no staff tips.
 */
export type VisitTalk = { offered: string[]; booked: string | null; entryAsked: boolean };
export type VisitAction = { kind: "pick"; choice: number } | { kind: "entry"; answer: "in" | "key" | "no" } | { kind: "none" };

export interface ConciergeDeps {
  stayContext(scope: ConversationScope): Promise<GuestSafeContext>;
  /**
   * Opens the case (or returns the one open). After a move that ended the latest case, that case's
   * own type is refused (a result the model can act on) unless `confirmedInNewApartment`: the guest
   * said it is wrong in the apartment they are in now.
   */
  openCase(scope: ConversationScope, input: { playbookId: string; summary: string; confirmedInNewApartment?: boolean }): Promise<GuestCaseView | CaseNotOpened>;
  reportProgress(
    scope: ConversationScope,
    input: { selfServeFailed: boolean; selfServeRounds: number; guestRequestedHuman: boolean; note?: string },
  ): Promise<GuestSafeProgress>;
  /**
   * Pull a colleague into the chat now, the same path as "I want a person", with the real
   * reason: its kind and one short English sentence for the team. Uses the open case, else the case
   * of this stay that was closed (a follow-up after a move), else opens one. `guestMessage` is true.
   */
  callPerson(scope: ConversationScope, input: { kind: HandoverKind; reason: string; topic?: string }): Promise<GuestSafeProgress>;
  /**
   * The guest says it is fixed. `refused`: nothing was closed and why, for the reply (a danger
   * closes on the guest's word only once a colleague marked it done and asked). `done`: what was
   * closed or cancelled, and how to tell the guest.
   */
  confirmFixed(scope: ConversationScope): Promise<GuestCaseView & { refused?: string; done?: string }>;
  /**
   * The guest was given the apartment's steps to try in this turn: recorded when it happens
   * (the chat calls it, never a tool the model sees), so the guest's "That worked / Still not
   * working" follow the fact, not the words.
   */
  markStepsHanded?(scope: ConversationScope): Promise<void>;
  /**
   * Where something is in the guest's apartment, from its floor plan: a marker the team placed.
   * Only markers everyone may see, only while the door code is given (check-in day to check-out); a
   * team-only one says only that it exists. `found` carries the plan card the chat attaches to the reply.
   */
  /** The guest's visit: the times offered (as buttons in the chat), the time booked, whether Fixie waits for the answer about the key. Null: none. */
  visit?(scope: ConversationScope): Promise<VisitTalk | null>;
  /** The guest's answer about their visit; `guestMessage` is what Fixie says, `replies` the buttons under it. Null: nothing of the kind is open. */
  visitAction?(scope: ConversationScope, action: VisitAction): Promise<{ guestMessage: string; replies?: QuickReply[] } | null>;
  whereIs(scope: ConversationScope, input: { kind?: MarkerKind; words: string }): Promise<WhereIsResult>;
  /** The stay's check-in and check-out and what the plan allows around them. Absent: Fixie changes no times. */
  /** Sets one of the apartment's devices for the guest; done: the chat already shows it. Not done: `guestMessage` when a colleague was asked. */
  setDevice?(scope: ConversationScope, input: { kind: DeviceKind; state: string }): Promise<{ done: boolean; guestMessage: string | null; reason?: string }>;
  /** Opens the stay's own door remotely; not opened: `guestMessage` when a colleague was asked. */
  openDoor?(scope: ConversationScope): Promise<{ opened: boolean; guestMessage: string | null; reason?: string }>;
  stayTimes?(scope: ConversationScope): Promise<StayTimesNow>;
  /** Move the check-in or check-out within what the plan allows; the cleaning and the door code follow. */
  changeStayTimes?(scope: ConversationScope, input: { change: StayTimeChange; date?: string; time: string; confirmed?: boolean }): Promise<StayTimesResult>;
  /**
   * Search the apartment's own files: manuals, house rules, check-in instructions, only those a
   * person switched on for Fixie, never a contract. The best pages for the question, door codes taken
   * out. Whatever is quoted is stored as the reply's sources (team only). Absent: the apartment has none.
   */
  lookUpApartmentFile?(scope: ConversationScope, input: { question: string }): Promise<FileHit[]>;
  /**
   * The team's knowledge entries for this stay's apartment, its property and its city: only those
   * published and marked for the automatic replies (`aiEligible`), none about owners or past guests.
   * Written by people over time: some are out of date. Absent: there is no knowledge to read.
   */
  lookUpKnowledge?(scope: ConversationScope, input: { question: string }): Promise<KnowledgeHit[]>;
}

/** One knowledge entry that matched: its title, its text and when it was last written. */
export interface KnowledgeHit {
  id: string;
  title: string;
  text: string;
  /** "unit", "property" or "city": what it is about. */
  about: string;
  writtenAt: string;
}

/** One mail of the shared ops mailbox that matched. */
export interface MailHit {
  id: string;
  receivedAt: string;
  from: string;
  subject: string;
  body: string;
}

/** Read access for staff-side agents (copilot, dispatcher). */
export interface StaffDeps {
  /** `bound`: the run's conversation; what belongs to another manager than its apartment's is not found. */
  reservationContext(reservationId: string, bound?: ConversationScope): Promise<ReservationContext>;
  listTickets(filter: { caseId?: string; unitId?: string }, bound?: ConversationScope): Promise<Ticket[]>;
}

/**
 * Who asks the ops assistant and where, bound by the api per run, never by the model:
 * `console` (the side panel) or `room` (a team-only @Fixie in a case's room in the console).
 * `manager` and `team` are the caller's board query: what the assistant reads about cases comes from
 * the same lists the caller's board shows.
 */
export interface AssistantAsker {
  channel: "console" | "room";
  staffId?: string;
  name?: string;
  team?: TeamKind;
  /**
   * The managers this asker may hear about, derived on the server: a partner's person (one or
   * several managers) or a partner's room. Unset: every manager.
   */
  managers?: readonly string[];
  /** The board the console shows them (its manager): only narrows `managers`, never widens it. */
  manager?: string;
  /** The playbook page they ask from: Fixie's playbook tools are bound to it, and the step chosen on it. */
  playbook?: { id: string; step?: string };
  /** The case's room they ask in, or the one open in the console: Fixie's refund proposal is bound to it. */
  conversationId?: string;
}

/** What `propose_refund` answers: the refund Fixie proposed, waiting on the case's card for a person's OK. */
export interface ProposedRefund {
  ok: true;
  title: string;
  amountEur: number;
  /** Who may approve it: the team within the manager's limit for the stay, else a lead (named). */
  waitsFor: string;
  /** The asker may approve it themselves. */
  yours: boolean;
}

/** How a playbook's cases went (`playbook_stats`): counts from closed cases' traces, never a model's. */
export interface PlaybookStats {
  playbook: string;
  title: string;
  casesLast30Days: number;
  /** The flow's counts (`flowStats` in @stayfix/playbook): per step and per end, as the Playbooks page draws them. */
  flow: FlowStats;
  /** The cases the numbers come from, by key ("C-142"), newest first. */
  sources: { key: string; title: string; status: string; at: string }[];
}

/** Fixie's playbook tools when the api has none to give (the learning module is not loaded). */
export type NotAvailable = { ok: false; reason: string };

/** What `draft_playbook_change` did: the draft as it stands, or why the change was refused. */
export type DraftChangeResult =
  | { ok: true; draftId: string; summary: string; changes: { chapter: string; added: string[]; removed: string[] }[] }
  | { ok: false; problems: string[] };

/** A time the answer can say: ISO for code, the local text beside it is added by `present`. */
type When = string;

/**
 * One case as a colleague needs it before suggesting anything: what was last said in it and by
 * whom, who answers, what was offered, each job's real state, and whose move it is. Access details (door
 * codes, Wi-Fi passwords) never appear: the api strips them where these facts are built.
 */
export interface AssistantCase {
  caseId: string;
  /** "guest": a guest's case; "team": a team found it, there is no guest. */
  origin: "guest" | "team";
  title: string;
  status: string;
  apartment: string;
  city: string;
  guest: string | null;
  /** The guest was moved for this case: where they are now. */
  guestNowIn: string | null;
  /** The colleague answering the guest now, and colleagues someone asked to answer. */
  answering: string | null;
  askedToAnswer: { name: string; at: When }[];
  /** The guest wrote and nobody has answered since. */
  guestWaitingSince: When | null;
  /**
   * The last messages in the case's room that are not team-only, oldest first: who (a colleague by
   * name, "Fixie" for the AI, "guest"), when, what. For a guest's case, what the guest saw or wrote.
   */
  lastMessages: { by: string; role: "guest" | "colleague" | "fixie"; at: When; text: string }[];
  /** What the record shows was offered or done for the guest (a refund and its state, a move). */
  offered: string[];
  jobs: { key: string; title: string; status: string; team: string; assignee: string | null; eta: When | null; dueAt: When | null; late: boolean; onHoldBecause: string | null }[];
  /** Fixie's suggestions waiting for a person's yes or no ("a new job: Check router on site"): not done yet. */
  suggested: string[];
  /** What the case waits for now and whose move it is (the board's own derivation, for the asker). */
  waitingFor: { what: string; since: When; whoseMove: string } | null;
}

/** find_case's answer: the best matches, and how many more matched than are shown. */
export interface AssistantCases {
  cases: AssistantCase[];
  moreNotShown: number;
}

/**
 * Something we told a guest we would do that is still open, from the record, not from text: a
 * time told for a job (or one that no longer holds), a colleague Fixie said will answer, a money question
 * passed on, a refund waiting to be decided, a job on hold the guest was told we will write about, a check before
 * the next arrival that is due.
 */
export interface OpenPromise {
  kind: "time_told" | "time_withdrawn" | "asked_to_answer" | "money_question" | "refund_waiting" | "on_hold_will_write" | "check_due";
  /** One plain sentence about it, written by the api from the facts. */
  what: string;
  caseId: string;
  caseTitle: string;
  /** The guest it was promised to; null for a check before the next arrival (it is for the next guests). */
  guest: string | null;
  apartment: string;
  city: string;
  ticketKey: string | null;
  since: When;
  whoseMove: string;
}

/** open_promises' answer: what the record shows, and what it cannot. */
export interface OpenPromises {
  promises: OpenPromise[];
  note: string;
}

/**
 * One row of the asker's board, as the board lists it and in its order: what needs the asker,
 * then what waits for a named other person, then the rest; each with the board's own words.
 */
export interface WaitingCase {
  caseId: string;
  title: string;
  guest: string | null;
  apartment: string;
  /** "you": the asker's move (Needs you now); "other": a named other person's; "none": not waiting for the asker. */
  forYou: "you" | "other" | "none";
  /** The board's headline when it waits ("Anna Nguyen asked for a person"), else its word ("In progress"). */
  headline: string;
  /** The board's sentence on where it stands. */
  line: string;
  since: When;
  /** Who it waits for, as the board says it ("you", "Lena, for 12 min", "Local team Berlin, nobody yet"). */
  whoseMove: string;
  /** Its open jobs. */
  jobs: { key: string; title: string; status: string }[];
  nextArrival: When | null;
}

/** What the ops assistant can look up. Read-only: changes go through the buttons and the console. */
export interface OpsDeps {
  /** `viewer.managers`: only those managers' apartments, for a partner's person; another's ticket or apartment is not found. */
  findTickets(filter: { unitCode?: string; city?: string; team?: string; assignee?: string; includeClosed?: boolean }, viewer?: OpsViewer): Promise<JobView[]>;
  ticket(key: string, viewer?: OpsViewer): Promise<JobDetail>;
  apartment(code: string, viewer?: OpsViewer): Promise<ApartmentDetail>;
  apartments(filter: { city?: string; freeTonight?: boolean }, viewer?: OpsViewer): Promise<ApartmentSummary[]>;
  /** Guests' cases matching a guest's name, an apartment code, a ticket key or a problem, from the caller's board. */
  cases?(search: string, asker: AssistantAsker): Promise<AssistantCases>;
  /** The caller's board as it lists it, in its order. */
  waiting?(asker: AssistantAsker): Promise<WaitingCase[]>;
  /** What we told guests we would do that is still open, from the caller's board. */
  openPromises?(asker: AssistantAsker): Promise<OpenPromises>;
  /** The page's playbook: how its cases went. */
  playbookStats?(playbookId: string, asker: AssistantAsker): Promise<PlaybookStats | NotAvailable>;
  /** A change to the page's playbook, written into the asker's open draft through the drafts' checks; never published. */
  draftPlaybookChange?(playbookId: string, change: { patch: Record<string, unknown>; why: string }, asker: AssistantAsker): Promise<DraftChangeResult | NotAvailable>;
  /** Knowledge entries the team wrote, by words, for an apartment (by its reference or name) or everywhere. Team only. */
  knowledge?(search: { question: string; apartment?: string }, asker: AssistantAsker): Promise<KnowledgeHit[]>;
  /** The shared ops mailbox, by words: offers, building management notices, new door codes. */
  mail?(search: { question: string }, asker: AssistantAsker): Promise<MailHit[]>;
  /** A refund for the case of the asker's room, proposed by Fixie for a person to approve; never approved here. */
  proposeRefund?(input: { amountEur?: number; reason: string }, asker: AssistantAsker): Promise<ProposedRefund | NotAvailable>;
  /**
   * What a tool result looks like to the model: the api adds each time's local text beside its
   * ISO field (`etaLocal: "19:08 today"`, in the apartment's zone) and drops what the model must not
   * repeat (reservation codes). `city` is the zone for parts without their own city.
   */
  present?<T>(value: T, city?: string): T;
}

/**
 * The api implements these with its services, so agents never touch the database and every
 * change goes through the event bus with the right actor.
 */
export interface AgentDeps {
  concierge: ConciergeDeps;
  staff: StaffDeps;
  ops: OpsDeps;
  /** Web search about the area of the run's apartment, for the concierge and the copilot. Absent: no search tool. */
  outsideWorld?: OutsideWorldDeps;
}

export interface OutsideWorldDeps {
  client: TavilyClient;
  /** The apartment of the run's stay, from our data, with the words that never leave in a query. */
  place(scope: ConversationScope): Promise<OutsideWorldPlace | null>;
  /** Each search, as a team-only note in the conversation. */
  record(scope: ConversationScope, entry: OutsideWorldSearchLog, agent: "concierge" | "copilot"): Promise<void>;
}
