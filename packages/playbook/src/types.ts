import type { ApplianceKind, DoorKind, Priority, Severity, StayTimeChange, TeamKind } from "@stayfix/contracts";

export type { DoorKind } from "@stayfix/contracts";

/**
 * A playbook is what an experienced guest comms person knows about one kind of problem:
 * how to recognise it, what the guest can try alone, when to stop trying, which team gets
 * which ticket, how fast, and what the guest hears at each step.
 *
 * Playbooks are data. The agents read them; the dispatcher evaluates their conditions.
 */
export interface Playbook {
  id: string;
  title: string;
  /**
   * What gets repaired, in words for a sentence ("the hot water", "the heating", "the lift"): the owner
   * portal says "The guests were moved while the hot water is repaired." Optional; without it the
   * sentence is left out.
   */
  repairedThing?: string;
  /**
   * Whose the problem is: "apartment" stays with the place (no hot water, no heating, Wi-Fi,
   * the lift, a broken appliance) and carries over to whoever lives there next; "stay" is this guest's
   * stay (a lost key, locked out, not clean on arrival, noise). Unset: "stay".
   */
  problemOf?: "apartment" | "stay";
  category: "utilities" | "access" | "cleanliness" | "noise" | "amenities" | "safety" | "checkin" | "billing";
  /** Phrases that hint at this case. Used by the agent to classify, not as hard matching. */
  signals: string[];
  defaultSeverity: Severity;
  /** Facts to collect from the guest before acting. */
  intake: IntakeQuestion[];
  /** What the guest can try alone. Unit-specific steps (unit.appliances[].selfHelpSteps) win. */
  selfServe?: {
    appliance?: ApplianceKind;
    fallbackSteps: string[];
    /** Stop after this many failed rounds and escalate. */
    maxRounds: number;
    /** The steps apply only behind these doors (a lost key behind a smart lock is a code to type again). */
    door?: DoorKind[];
    /** The steps in one line, for the Playbooks page's flow ("Find the boiler, check the pressure, reset it, run the tap"). */
    summary?: string;
  };
  /** Severity bumps and escalation triggers. Any match escalates. */
  escalateWhen: Condition[];
  /** Tickets opened on escalation (or when their own condition holds). */
  tickets: TicketTemplate[];
  /**
 * What the guest is told. {placeholders} are filled from the case ({eta} is local time).
 * Name roles ("a technician", "a colleague"), never teams or internal structure.
 */
  guestComms: GuestComms;
  /** Hints for the human copilot. */
  staffTips: string[];
  /** At night this kind of case is urgent: the copilot suggests raising its visit to P1. */
  raiseAtNight?: boolean;
  /** One supply: an open case of these playbooks in the same chat escalates with this one (the heating and the hot water). */
  escalatesWith?: string[];
  /**
   * A danger to people (a smell of gas, water coming through the ceiling). Such a playbook
   * wins the classification over one that only mentions the words, opens beside an open case of
   * another kind, escalates at once and pulls the colleague on duty into the room in the same turn.
   */
  danger?: Danger;

  // --- The workflow: how the Playbooks page shows it. Display and validation only: the
  // engine still runs intake, self-serve, escalateWhen, tickets and guestComms. ---

  /**
   * The flow page's sentence under its title, with {cases} for the cases in the last 30 days ("What Fixie
   * and the teams do when a guest has no hot water. Used in {cases} cases in the last 30 days.").
   */
  about?: string;
  /**
   * The flow's words where the playbook says it better than the template: "start.title",
   * "start.hears", "answers.worked", "answers.failed", "self_serve.worked", "self_serve.failed",
   * "self_serve.person", "end.<kind>", "<node key>.title", "<node key>.lines", "<node key>.label".
   */
  labels?: Record<string, string>;
  /** What a guest says when it starts, in their words ("The water is cold"): the flow's first step. */
  saying?: string;
  /** What kind of request starts it: the catalogue's group. */
  group?: PlaybookGroup;
  /** It starts from an event, not from a guest (Between stays: a check-out). */
  start?: { event: "checked_out" };
  /** What Fixie answers from the stay's own data (the door code and Wi-Fi only on the arrival day). */
  answers?: StayFactKey[];
  /** A person decides (a refund, a move): who, up to what, by when, and what the guest reads meanwhile. */
  decision?: DecisionStep;
  /** What a person sends the guest at its end (a refund, the new apartment and its access, a stay confirmation). */
  papers?: PlaybookPaper[];
  /** It changes the stay itself. */
  stayChange?: "move" | "dates" | "extend";
  /**
   * Fixie settles it alone, with no person and no approval, when the stay's plan allows it: it reads
   * what is possible (stay_times) and makes the change (change_stay_times), which moves the cleaning.
   */
  settle?: StayTimesSettle;
  /**
   * Fixie answers it from the apartment's own data and opens no case: open_case refuses it with `how`.
   * `fault`: when it is a fault after all (the listing has it and it is missing or broken).
   */
  answerOnly?: { how: string; fault: string };
  /** It hands over to another playbook when this holds (Getting in → Locked out). */
  goesTo?: { when: Condition; playbookId: string; why: string; title?: string }[];
  /** How it can end, in the order the page lists them. */
  ends?: EndKind[];
  /** Where each end branches from on the page, when the template's placement is not right. */
  endsAt?: { kind: EndKind; from: string; label?: string }[];
  /** Steps the page shows that the engine has no section for (display only): "The stay had a case". */
  extraSteps?: { after: string; key: string; kind: "rule" | "decision" | "paper"; label: string; title: string; lines: string[] }[];
  /**
   * In the catalogue only: the engine does not run it yet. It is never classified, never a
   * case's playbook and never in `playbooks`; `catalogue()` lists it.
   */
  catalogueOnly?: boolean;
}

/** The catalogue's groups, in the page's order. */
export const PLAYBOOK_GROUPS = ["repair", "access", "money", "stay", "info", "handover", "safety", "between_stays"] as const;
export type PlaybookGroup = (typeof PLAYBOOK_GROUPS)[number];

/** The stay's facts Fixie can answer from. */
export const STAY_FACTS = ["address", "entrance", "keybox", "doorCode", "checkInTime", "wifi", "payLink"] as const;
export type StayFactKey = (typeof STAY_FACTS)[number];

/** How a workflow can end. */
export const END_KINDS = [
  "fixed_confirmed",
  "visit_done",
  "moved",
  "refund_sent",
  "no_refund",
  "answered",
  "goes_to",
  "checked",
  "emergency",
  "handed_to_person",
  "paper_sent",
  "extended",
  "quiet_again",
  "ready_next_guest",
] as const;
export type EndKind = (typeof END_KINDS)[number];

export interface StayTimesSettle {
  /** The changes Fixie makes alone. */
  changes: StayTimeChange[];
  /** What a person still decides: the call_colleague kind and when it applies. */
  toPerson: { kind: "money" | "needs_answer"; when: string }[];
  /**
   * What the guest reads. Roles, never teams. `{time}` and `{date}`: the new local time and date;
   * `{possible}`: the latest check-out or earliest check-in the plan allows. `leaving`: how to leave,
   * by the apartment door's lock, after a check-out change (`{codeUntil}`: when the door code stops working).
   * `confirm`: the question before a change the guest must say yes to first (another day, or within the hour).
   * `offerLuggage`: added to a check-out too late to allow, never another time.
   */
  guestLines: { confirmed: string; notPossible: string; confirm?: string; offerLuggage?: string; leaving?: Record<DoorKind, string>; reasons?: Partial<Record<StayTimeLimit, string>> };
  /** The limits every change is checked against, local times (`HH:MM`). */
  plan?: StayPlan;
}

/**
 * What a check-out later than booked has to fit: the latest the playbook allows, the apartment's own
 * latest (its house rules, the unit's over its property's and city's), the cleaning before the next guest,
 * and a cleaning already under way.
 */
export const STAY_TIME_LIMITS = ["next_guest", "cleaning", "house_rules", "plan", "pests"] as const;
export type StayTimeLimit = (typeof STAY_TIME_LIMITS)[number];

export interface StayPlan {
  latestCheckOut: string;
  earliestCheckIn: string;
  /** How long a departure cleaning takes; it has to end by the next guest's check-in. */
  cleaningMinutes: number;
  /** Less than this later or earlier is not offered on the guest's booking page. */
  minGainMinutes: number;
}

export interface DecisionStep {
  /** Who decides first: the colleague on duty, or a lead. */
  by: "on_duty" | "lead";
  /** Up to this the first decider decides alone (the manager's limit when unset). */
  limitEur?: number;
  /** Above the limit it goes to a lead. */
  aboveTo?: "lead";
  /** How long the guest waits at most before it shows as late. */
  dueMinutes: number;
  /** What the guest reads while a person decides, and after. Roles, never teams. */
  guestLines: { waiting: string; yes: string; no: string };
}

/** The languages a danger's texts are written in by hand; any other language gets English. */
export const DANGER_LANGS = ["en", "de", "fr", "es", "it"] as const;
export type DangerLang = (typeof DANGER_LANGS)[number];

export interface Danger {
  /**
   * The emergency numbers by country (ISO 3166 alpha-2, "DE", "AT"; the country is the building's):
   * the fire brigade's (112 in Germany, 122 in Austria), and a gas emergency line where the country
   * has one (128 in Austria). A building's country must be listed: a missing one is a data error.
   */
  emergency: Record<string, { fire: string; gas?: string }>;
  /**
   * How the danger is recognised in a guest's message (registry `dangerRule`): "gas" is the word gas
   * with a smell, leak or doubt word anywhere in the message, unless the message is a plain denial;
   * "water" is water flowing where it should not. English and German only.
   */
  rule: "gas" | "water";
  /** Why a colleague is pulled in, for the team-only line and the board: "{guest.first} reports a smell of gas". */
  callPerson: string;
  /** The apartment's appliance whose `location` says where to act (the water stop valve): `{appliance.where}`. */
  appliance?: ApplianceKind;
  /**
   * What the guest is told, hand-written per language (the guest's language decides; any other gets
   * English). Never translated by a machine, never paraphrased by a model: posted as written.
   */
  texts: Record<DangerLang, DangerTexts>;
  /** The notice to the other guests in the building (when other apartments in scope are occupied): no arrival promise. */
  buildingNotice?: { title: string; lines: string[] };
}

/**
 * The status lines and chat updates of a danger case in one language: the playbook's
 * `guestComms` keys, and the generic lines a danger case would otherwise say in English.
 */
export type DangerComms = GuestComms & {
  /** Somebody has the work and has not accepted it yet. */
  assigned: string;
  /** The work is on hold. */
  onHold: string;
  /** A time the guest was told no longer holds. */
  timeWithdrawn: string;
};

/**
 * One language's danger texts. `{emergency.fire}`, `{emergency.gas}`, `{appliance.where}`
 * are filled by the api. The safety message is one instruction per line: `first` alone, the `steps`
 * as a list, then `call` and the numbers each on their own line, then `after`.
 */
export interface DangerTexts {
  /** The first line, which stands alone: "Please leave the apartment now with everyone in it, and don't go back in." */
  first: string;
  /** One short instruction per line. */
  steps: string[];
  /** Before the numbers: "Once you are outside, call:". */
  call: string;
  /** The fire brigade's number on its own line: "Fire brigade: {emergency.fire}". */
  fireLine: string;
  /** In place of the fire brigade's line when the country's number could not be read: "Emergency: {number}" (112). */
  emergencyLine: string;
  /** The gas emergency line, when one is known (the country's or the building's): "Gas emergency line: {emergency.gas}". */
  gasLine?: string;
  /** The last line of the safety message: "Write to me here again once you are outside." */
  after: string;
  /** `{appliance.where}` when the apartment's data does not say where. */
  whereUnknown?: string;
  /** The second message: what happens next ("I've asked the team to send someone. …"). */
  next: string;
  /** Who answers, when a colleague was pulled in: "A team member will answer you here." Never a name before they wrote. */
  person: string;
  /** When nobody is on duty. */
  noPerson: string;
  /** After the safety message when the escalation failed: it never says anyone was told. */
  unreachable?: string;
  /** The intake, asked one at a time, the first after the guest's next message. */
  intake: string[];
  /** Before the safety message when it is said again ("No, I still smell it"). */
  repeat: string;
  /** The guest says it was a false alarm: thanks, the team is told, and a question to confirm. */
  falseAlarm: string;
  /** After the last intake answer. */
  thanks: string;
  /** Status lines and chat updates in this language (English: the playbook's `guestComms` and its generic lines). */
  comms: DangerComms;
}

export interface IntakeQuestion {
  key: string;
  question: string;
  required: boolean;
  /** The question in a few words, for the Playbooks page's flow ("Every tap?"). */
  short?: string;
}

export type Condition =
  | { kind: "always" }
  /** The job opens as soon as the guest reports it: nobody decides first. */
  | { kind: "on_report" }
  | { kind: "self_serve_failed" }
  | { kind: "guest_requests_human" }
  | { kind: "night"; fromHour: number; toHour: number }
  | { kind: "next_checkin_within"; hours: number }
  /** `line`: how the reference page says it, when it says more than "guest mentioned: …" (staff-facing). */
  /**
   * `skipsSelfHelp`: when the guest says it, the self-help steps are not offered (a published change
   * "Skip the reset when the boiler shows F28"). Only this mark skips: a rule with a `line`
   * alone (the learner's new playbooks) still offers the steps.
   */
  | { kind: "guest_says"; anyOf: string[]; line?: string; skipsSelfHelp?: boolean }
  // (self_serve_failed and guest_requests_human only exist at escalation time: never use them in a
  // ticket template's `when`, the dispatcher re-checks those later without them. A test enforces it.)
  | { kind: "severity_at_least"; level: Severity }
  /** The apartment door is locked this way (the unit's primary access step). */
  | { kind: "door_lock"; is: DoorKind[] }
  | { kind: "repeat_issue"; withinDays: number };

export interface TicketTemplate {
  /** The job in a few words, for the Playbooks page ("Fix the boiler"). */
  name?: string;
  id: string;
  team: TeamKind;
  title: string;
  description: string;
  priority: Priority;
  /** Minutes until the ticket is overdue. */
  slaMinutes: number;
  /**
   * Work that must be done before the next guest arrives: the ticket is due this many minutes
   * before the next check-in when that comes before the SLA (never sooner than 30 min from now).
   */
  dueBeforeNextArrivalMinutes?: number;
  scope: "reservation" | "unit" | "building";
  /** Open only when this holds. Without it, opened on escalation. */
  when?: Condition;
  /** The guest hears about this ticket: its acknowledgement and ETA update the guest's status line. */
  guestFacing?: boolean;
  /**
   * The ticket is about the apartment itself (a broken boiler, not letting this guest in): the
   * dispatcher widens it from the reservation to the unit when the next guest is close.
   */
  widenBeforeArrival?: boolean;
  /**
   * The insurer must hear about this kind of damage: opening this ticket drafts an insurance
   * notice for a person's OK. `why` finishes "the playbook asks for a notice …".
   */
  insuranceNotice?: { title: string; why: string };
  /**
   * The job books a time with the guest instead of a technician's ETA: Fixie
   * offers times in the chat, the guest picks one. Display and validation only.
   */
  visit?: VisitSettings;
}

/** How Fixie finds a time with the guest for a job. */
export interface VisitSettings {
  /** Who comes: the person who takes the job, else anyone in its team. */
  who: "assignee_else_team";
  /** How long a visit takes, and the window the guest is offered. */
  minutes: number;
  windowMinutes: number;
  /** The earliest time offered, from now. */
  leadMinutes: number;
  /** Visit hours: days of the week (1 = Monday) and the hours. */
  hours: { days: number[]; from: string; to: string };
  /** It must happen while the guest stays, or before the next guest arrives. */
  within: "stay" | "before_next_arrival";
  /** How many times Fixie offers (2–3: the quick replies fit). */
  offer: number;
  /** If the guest is out: never enter, ask the guest first, or enter with the key. */
  entry: "never" | "ask" | "key";
  /** The reminder, minutes before, to the guest and the person coming. */
  remindMinutesBefore: number;
  /** What the guest reads; `{slot}` and `{firstName}` are filled in. */
  guestLines: { offer: string; booked: string; reminder?: string };
}

export const PLAYBOOK_PAPERS = ["compensation", "apartment_change", "stay_confirmation", "landlord_confirmation"] as const;
export type PlaybookPaper = (typeof PLAYBOOK_PAPERS)[number];

export interface GuestComms {
  acknowledge: string;
  selfServeIntro?: string;
  escalated: string;
  ticketAcknowledged: string;
  etaSet: string;
  /**
   * The time given has passed and the work has not started. A role, never a team; no new
   * clock time, nobody blamed, and what happens next. Without it: `genericGuestComms.etaMissed`.
   */
  etaMissed?: string;
  /** The work has started: about the work, no clock time. Without it: `genericGuestComms.inProgress`. */
  inProgress?: string;
  resolvedCheck: string;
  /**
   * The guest's two answers to `resolvedCheck`, when the default ("Yes, it works" / "No, still not
   * working") does not fit the question. Short, the guest's own voice.
   */
  confirmYes?: string;
  confirmNo?: string;
}
