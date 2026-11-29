import { z } from "zod";
import { JobPhaseView } from "./job-phase.js";
import { MessagePart, WebSourcePart } from "./floor-plan.js";
import { CaseStatus, Severity } from "./case.js";
import { BoardView, CaseCard, PanelCase, FixCallout, FixLine, FixStep, NeedsYouReason } from "./console.js";
import { ConversationMode, Message, RoomMember } from "./conversation.js";
import { Decision } from "./decision.js";
import { CaseGroup, GroupEvent, GroupMember } from "./group.js";
import { DomainEvent } from "./events.js";
import { BoardJob, MapBuilding, TechnicianOnMap } from "./jobs.js";
import { BookingChannel } from "./property.js";
import { Team, TeamKind } from "./team.js";
import { Ticket, TicketStatus } from "./ticket.js";
import { WaitingFor } from "./job-phase.js";

/**
 * The unified read models: one case read
 * model for every page that shows a case (Cases, the Board's right panel, an apartment), one card per
 * job, one row per apartment. Contracts only: the routes that serve them (`GET /cases/:id` and its
 * sections, `GET /jobs`, `GET /apartments`) are the api's case and job routes. Built by the api's read side from facts (`read/facts.ts`), never stored.
 *
 * Audience: every schema of one case here is the team's and says so in its metadata
 * (`.meta({ audience: "team" })`, read by `audienceOf`); a guest's or an owner's projection never
 * reuses one (`GuestCaseView`, `Owner*` stay separate), and a test checks the marks.
 *
 * Shapes reuse what exists where it already says the thing (`CaseCard`, `FixCallout`, `FixStep`,
 * `GroupMember`, `GroupEvent`, `BoardJob`); what is new here is optional on the
 * existing schemas or lives in new ones.
 */

// ── Shared pieces ──────────────────────────────────────────────────────────────────────────────

/**
 * The one error body every route answers with (`http/error.filter.ts`).
 * `code`: invalid_input (400), unauthorized (401), forbidden (403), not_found (404, also "not yours"),
 * conflict (409: what you read changed), too_large (413), refused (422: not allowed in this state),
 * idempotency_mismatch (422), too_many_requests (429), internal (500), unavailable (502/503); a refusal
 * may name its own. The fronts show `message`. Anything else a refusal carries stays beside it in
 * `error`: `reread` (read it again before deciding: the same request would be refused again), a 409's
 * rewritten `proposal`.
 */
export const ApiErrorCode = z.enum(["invalid_input", "unauthorized", "forbidden", "not_found", "conflict", "too_large", "refused", "idempotency_mismatch", "too_many_requests", "internal", "unavailable"]);
export type ApiErrorCode = z.infer<typeof ApiErrorCode>;
export const ApiErrorBody = z.object({
  error: z.looseObject({
    /** One of `ApiErrorCode`, or a refusal's own. */
    code: z.string(),
    message: z.string(),
    issues: z.array(z.unknown()).optional(),
    reread: z.boolean().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

/** A list route's body: the items, and a cursor while there are more. */
export const listOf = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), next: z.string().nullable().optional() });

/** A person as every read model names them: one place for the name and the photo. */
export const PersonRef = z.object({
  id: z.string(),
  name: z.string(),
  /** A photo when set; the console draws the illustrated face from the first name otherwise. */
  avatarUrl: z.string().optional(),
});
export type PersonRef = z.infer<typeof PersonRef>;

/**
 * The four status marks of DESIGN.md §3.7, as a word and its tone: `attention` (it needs the viewer:
 * the accent), `open`, `hold` (dark), `done` (muted). The word is the api's ("Waiting for you",
 * "On hold", "Closed"); the tone only picks the mark.
 */
export const StatusMark = z.object({ word: z.string(), tone: z.enum(["attention", "open", "hold", "done"]) });
export type StatusMark = z.infer<typeof StatusMark>;

/** Where something is: the apartment code (null for a whole building), the label the pages print, the address. */
export const PlaceRef = z.object({
  unitCode: z.string().nullable(),
  /** The apartment code, or for a whole building its street address: "BER-MIT-101", "Linienstraße 112". */
  label: z.string(),
  address: z.string(),
  city: z.string(),
  buildingId: z.string().nullable(),
  /** The building's coordinates, when known. */
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
});
export type PlaceRef = z.infer<typeof PlaceRef>;

/**
 * The facts a case and its jobs are read by, said the same way on a case's row, a job's card and an
 * apartment's row (`read/facts.ts`): late, the guest waiting, why it is on hold, the owner's OK it
 * waits for. The pages word them; nothing here is a sentence.
 */
export const WorkFacts = z.object({
  late: z.boolean(),
  lateSince: z.iso.datetime().nullable().optional(),
  /** The case's guest wrote and nobody has answered since then. */
  guestWaitingSince: z.iso.datetime().nullable(),
  /** On hold, with the reason given (null when none was given). */
  onHold: z.object({ since: z.iso.datetime(), reason: z.string().nullable() }).nullable(),
  /** The owner was asked to approve a cost and has not answered. */
  waitsForOwner: z.object({ since: z.iso.datetime(), amountEur: z.number() }).nullable(),
  /** Nobody has taken it yet. */
  untaken: z.boolean(),
});
export type WorkFacts = z.infer<typeof WorkFacts>;

// ── Cards and rows ─────────────────────────────────────────────────────────────────────────────

/**
 * A case's row in `GET /cases?scope=` (the console's list of groups). The existing `CaseCard` is the
 * shape (it already carries the need, whose move it is and the group's activity); `CaseListCard` only
 * adds what the case read model names once for every page.
 */
export const CaseListCard = CaseCard.extend({
  /** "VIE-NEU-101 · C-124": the group's name. */
  name: z.string().optional(),
  placeRef: PlaceRef.optional(),
  status: StatusMark.optional(),
  facts: WorkFacts.optional(),
});
export type CaseListCard = z.infer<typeof CaseListCard>;

/** The section a row stands in on the list (the board's groups): what needs you, waiting for others, on track, closed today. */
export const CaseListGroup = z.enum(["needs_you", "waiting", "on_track", "closed"]);
export type CaseListGroup = z.infer<typeof CaseListGroup>;

/**
 * `GET /cases?scope=` (A1): the list's rows in the board's order, each with its section; `chats` the
 * guests who only chat (no case). One list, so a page and its sections never disagree.
 */
export const CaseList = z.object({
  items: z.array(CaseListCard.extend({ group: CaseListGroup })),
  chats: BoardView.shape.chatting,
  now: z.iso.datetime(),
  next: z.string().nullable(),
  /** A team's own view (`?team=`): the team and how much of its work nobody has taken (the list's header). */
  team: BoardView.shape.team,
  untaken: BoardView.shape.untaken,
});
export type CaseList = z.infer<typeof CaseList>;


/**
 * A job's card in `GET /jobs` (the Board's lanes and the map's building list, an apartment's "Open
 * here"). `BoardJob` is the shape; the card adds the shared facts and the person who has it.
 */
export const JobCard = BoardJob.extend({
  /** The person who has it (by staff id), else null. The Board reads this; `assignee` stays the name for older clients. */
  person: PersonRef.nullable(),
  /** What the card says the same way as the case's row (late, the guest waiting, on hold, the owner's OK): the Board reads these, not the flat fields. */
  facts: WorkFacts,
  /** A booked visit: when the technician comes. */
  visit: z.object({ start: z.iso.datetime(), end: z.iso.datetime(), entry: z.enum(["guest_in", "key", "ask"]).nullable() }).nullable().optional(),
});
export type JobCard = z.infer<typeof JobCard>;

/**
 * The Board: `GET /jobs`. Open jobs and those done in the last day as cards, the
 * buildings for the map and the technicians the viewer may see.
 */
export const JobsView = z
  .object({
    now: z.iso.datetime(),
    /** Open jobs (to do, accepted, in progress, on hold). */
    jobs: z.array(JobCard),
    /** Jobs done in the last 24 hours. */
    doneToday: z.array(JobCard),
    /** The buildings the viewer may see, with where they are. */
    buildings: z.array(MapBuilding),
    /** Technicians the viewer may see (their team, or teams they lead), sharing and on duty. */
    technicians: z.array(TechnicianOnMap),
  })
  .meta({ audience: "team" });
export type JobsView = z.infer<typeof JobsView>;

/**
 * One job as everything that is not a card reads it: `GET /cases/:id/jobs`, `GET
 * /jobs/:key` (as `JobDetail`), the jobs' lines in the room, the agents' ticket tools, the
 * copilot, an apartment's open work and room facts. The job's own fields, flat (`team` is the kind,
 * `assignee` the name, as on `Ticket`), with where it is, its guest's case, the team that owns it,
 * the manager, the shared facts (`WorkFacts`, the same as on its card) and the person who has it.
 * No viewer: nothing here depends on who asks. Replaces `TicketView` / `TicketDetail`.
 */
export const JobView = Ticket.extend({
  /** Where the work is: the apartment code, or for building-wide work the building and how many apartments. */
  place: z.object({ label: z.string(), city: z.string(), unitCodes: z.array(z.string()), buildingId: z.string().nullable(), buildingName: z.string().nullable() }),
  /**
   * The guest's case it is part of. Null for a team case's job (no guest: "not from a guest") and for a job without a case; `caseId` is still set for a team case.
   */
  case: z
    .object({
      id: z.string(),
      key: z.string(),
      playbookId: z.string().nullable(),
      summary: z.string(),
      severity: Severity,
      status: CaseStatus,
      conversationId: z.string(),
      /** The line the guest sees right now. */
      guestStatus: z.string().nullable(),
      /** When the next guest checks in at the case's apartment: the real deadline. */
      nextArrivalAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  guest: z.object({ name: z.string(), reservationCode: z.string(), language: z.string() }).nullable(),
  /** The team that owns it in this city. */
  owner: Team.nullable(),
  /** Who manages the apartment (Arbio or a partner Verwalter). */
  manager: z.object({ id: z.string(), name: z.string(), kind: z.enum(["first_party", "third_party"]) }).nullable(),
  /** The person who has it (by staff id), else null. */
  person: PersonRef.nullable(),
  facts: WorkFacts,
}).meta({ audience: "team" });
export type JobView = z.infer<typeof JobView>;

/** `GET /jobs/:key`: the job, its events, the case's conversation (team notes included) and the other open jobs at the same apartment(s). */
export const JobDetail = JobView.extend({
  timeline: z.array(DomainEvent),
  conversation: z.array(Message),
  related: z.array(JobView),
  /** The owner's note on their answer to the repair's cost, for whoever does the work; never the guest's. */
  ownerNote: z.object({ approved: z.boolean(), note: z.string(), at: z.iso.datetime() }).nullable().default(null),
}).meta({ audience: "team" });
export type JobDetail = z.infer<typeof JobDetail>;

/** A case's jobs, every state (`GET /cases/:id/jobs`): what the console reads back after a command. */
export const CaseJobs = listOf(JobView).meta({ audience: "team" });
export type CaseJobs = z.infer<typeof CaseJobs>;

/** One night of an apartment as the list's bars draw it: booked, free, or out of use (`unit_block`). */
export const NightState = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  state: z.enum(["booked", "free", "out"]),
  /** Booked: who sleeps there (first name and last initial). */
  guest: z.string().optional(),
  /** Out of use: why. */
  reason: z.string().optional(),
});
export type NightState = z.infer<typeof NightState>;

/**
 * An apartment's row in `GET /apartments?city=` (the Apartments list: flat, sorted
 * by address) and in the map's building list (the same bars).
 */
export const ApartmentRow = z.object({
  id: z.string(),
  code: z.string(),
  /** "2 bedrooms · sleeps 4" is the page's; these are the numbers. */
  bedrooms: z.number().int(),
  sleeps: z.number().int(),
  address: z.object({ street: z.string(), postcode: z.string(), district: z.string().nullable(), floor: z.number().int() }),
  city: z.string(),
  building: z.object({ id: z.string(), name: z.string(), lat: z.number().nullable(), lng: z.number().nullable() }),
  owner: z.object({ id: z.string(), name: z.string(), approvalLimitEur: z.number().int() }),
  managedBy: z.object({ id: z.string(), name: z.string(), kind: z.enum(["first_party", "third_party"]), onDuty: z.array(PersonRef) }),
  /** The next 7 nights from tonight, in the apartment's time. */
  nights: z.array(NightState).length(7),
  /** Planned maintenance in the next 7 days: how many, and which (for the hover). */
  maintenance: z.object({ count: z.number().int(), titles: z.array(z.string()) }),
  /** The open case of this apartment, or of its whole building (shown on each of its rows). */
  openCase: z
    .object({
      caseId: z.string(),
      key: z.string(),
      title: z.string(),
      wholeBuilding: z.boolean(),
      /** Who it waits for, as the case's row says it: "Lena", "Helga Weber", "Local team Berlin, nobody yet". */
      waitingFor: z.string().nullable(),
      status: StatusMark,
    })
    .nullable(),
  /** Every open case of this apartment and of its whole building, newest first. */
  openCases: z.array(z.object({ key: z.string(), title: z.string() })).optional(),
  /** Someone is staying tonight (first name and last initial only on this list). */
  staying: z.object({ guest: z.string(), until: z.iso.datetime() }).nullable(),
});
export type ApartmentRow = z.infer<typeof ApartmentRow>;

/** The city picker (`GET /apartments/cities`): the viewer's own first, then all, each with its count. */
export const CityOption = z.object({
  city: z.string(),
  apartments: z.number().int(),
  /** A partner's city names its manager ("Munich · Isar Homes"). */
  managers: z.array(z.object({ id: z.string(), name: z.string() })),
  mine: z.boolean(),
});
export type CityOption = z.infer<typeof CityOption>;

// ── One case ───────────────────────────────────────────────────────────────────────────────────

/**
 * What needs the viewer, as the slim bar under the group's top row says it (one sentence and at most
 * one action). The action is the panel's one filled button only for a paper or a decision.
 */
export const NeedsYouBar = z.object({
  reason: NeedsYouReason,
  since: z.iso.datetime(),
  headline: z.string(),
  body: z.string(),
  quote: z.object({ original: z.string(), lang: z.string().optional() }).optional(),
  action: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("open_work"), label: z.string() }),
      z.object({ kind: z.literal("decide"), label: z.string(), calloutKey: z.string() }),
    ])
    .nullable(),
});
export type NeedsYouBar = z.infer<typeof NeedsYouBar>;

/**
 * One message of the group's chat (`GET /cases/:id/messages`, its timeline). The chat has two
 * audiences only, so a team note can't be one of these by type: `everyone` (the group, the guest
 * too) or `private` (a question to Fixie and its answer, only the asker reads it). Team notes are
 * `CaseWork.teamNotes`, in the Work drawer.
 */
export const CaseMessage = z
  .object({
    id: z.string(),
    at: z.iso.datetime(),
    audience: z.enum(["everyone", "private"]),
    /** Who wrote it: a person, the guest, or Fixie. */
    author: z.object({ side: z.enum(["guest", "fixie", "team"]), id: z.string(), name: z.string(), avatarUrl: z.string().optional() }),
    text: z.string(),
    /** Fixie's update about the work (a status line said in the chat), not an answer. */
    update: z.boolean(),
    /** The text in English for colleagues, when the guest wrote another language. */
    textEn: z.string().nullable(),
    attachments: z.array(z.object({ id: z.string(), mediaType: z.string() })),
    /** Where Fixie's answer came from (a file and its page). Team only, never on the guest's stream. */
    sources: z.array(z.object({ fileId: z.string(), title: z.string(), page: z.number().int().nullable() })),
    /** A plan card Fixie sent with it: drawn from the marker as it is now. */
    parts: z.array(MessagePart).optional(),
  })
  .meta({ audience: "team" });
export type CaseMessage = z.infer<typeof CaseMessage>;

/** A team note in the Work drawer: a colleague's note, a line about a job, Fixie's internal line. Team only. */
export const TeamNote = z
  .object({
    id: z.string(),
    at: z.iso.datetime(),
    author: PersonRef.extend({ side: z.enum(["fixie", "team"]) }),
    text: z.string(),
    /** The web pages a search of Fixie's read, for a note that records one. */
    sources: z.array(WebSourcePart).optional(),
  })
  .meta({ audience: "team" });
export type TeamNote = z.infer<typeof TeamNote>;

/**
 * What a command on a case rests on: the `CaseView.basedOn` the person read. The
 * commands that act on what was read check it, with the case row locked, and answer 409 `conflict`
 * "This case changed since you read it. Read it again." when the case moved: `POST /cases/:id/close`,
 * `/close-without-answer`, `/move-guest`, `/set-severity`, `/set-guest-status` (a paper's send checks its
 * own record already). Every other command (`/messages`, `/notes`, `/members`, `/reopen`, a job's) takes
 * it as a hint only. Without it nothing is checked.
 */
export const BasedOn = z.object({ basedOn: z.number().int().nonnegative().optional() });
export type BasedOn = z.infer<typeof BasedOn>;

/**
 * `GET /cases/:id`: one case as the group panel shows it, the same for Cases, the Board's right
 * panel and an apartment's page. Viewer-relative (the need, whose move, the composer's default) from
 * x-staff-id. The team panel's tabs load on demand: `CaseWork`, `documents`, `CaseStay`, `CaseApartment`.
 */
export const CaseView = z.object({
  caseId: z.string(),
  /** "C-124" */
  key: z.string(),
  /** "VIE-NEU-101 · C-124" */
  name: z.string(),
  /** What happened, said under the name: "Wi-Fi not working". */
  title: z.string(),
  origin: z.enum(["guest", "team"]),
  place: PlaceRef,
  managerId: z.string(),
  conversationId: z.string(),
  mode: ConversationMode,
  /** The case's own status (open … closed): what a command confirms against (A1). The page shows `status`. */
  caseStatus: CaseStatus,
  /** The guest and their stay (staff see the full name). Null for a team case. */
  guest: z
    .object({
      name: z.string(),
      firstName: z.string(),
      reservationCode: z.string(),
      checkIn: z.iso.datetime(),
      checkOut: z.iso.datetime(),
      /** Moved out of the case's apartment: where they are now. */
      nowIn: z.string().nullable(),
    })
    .nullable(),
  status: StatusMark,
  /** Who or what the case waits for, most pressing first: the top bar names the first. */
  waitingFor: z.array(WaitingFor).optional(),
  /** One sentence on where the work stands now (the Work brief). */
  now: z.string().optional(),
  closed: z.boolean(),
  /** The same row the list shows, so a page that opens a case and the list never disagree. */
  card: CaseCard,
  /** The avatar stack: the guest, Fixie, the room's colleagues, each job's person. Never the owner. */
  members: z.array(GroupMember),
  /** The room's own members (the conversation's): who joined, for the people menu and "in the room". */
  room: z.array(RoomMember),
  /** One line under the name: what happened and the guest's stay (the list's and the rail's words). */
  subtitle: z.string(),
  /** The apartment the case is filed under, also for a whole building's case (commands, the job and estimate forms address it). */
  unitId: z.string(),
  unitCode: z.string(),
  /** Who was pulled in to answer the guest and when, and who was asked to (the panel's bar reads them). */
  pulledIn: z.object({ id: z.string(), name: z.string(), at: z.iso.datetime() }).nullable().optional(),
  askedToAnswer: z.array(z.object({ id: z.string(), name: z.string(), at: z.iso.datetime() })).optional(),
  /** The guest wrote and nobody has answered. */
  guestWaiting: z.boolean().optional(),
  /** The case's jobs as the group shows them (a technician's job is a member's), and every job title (the docs' "Ask Fixie"). */
  jobs: CaseGroup.shape.jobs,
  jobTitles: z.array(z.string()),
  /** Who answers the guest now (a ring in the stack), else null while Fixie answers or for a team case. */
  answering: RoomMember.nullable(),
  needsYou: NeedsYouBar.nullable(),
  /**
   * The work's events as compact lines in the timeline, the open decisions among them where they arose
   * (`kind: "decision"`, `calloutKey` names the Work's callout); messages come from `/cases/:id/messages`.
   */
  events: z.array(GroupEvent),
  /**
   * The composer (two audiences): "everyone" (the guest too) or "private" (only the viewer and
   * Fixie). `sendLabel` names who gets it ("Send to Anna"; "Send" for a team case).
   */
  composer: z.object({
    defaultAudience: z.enum(["everyone", "private"]),
    sendLabel: z.string(),
    /** Who a message or a team note can @mention besides Fixie: the people with a job of the case ("@Tom"). */
    mentions: z.array(PersonRef).optional(),
  }),
  /**
   * The people menu's "Add someone": colleagues who may join this group, with their role in it
   * ("Ops lead, Arbio"), from the apartment's manager's teams (today's `candidates`, widened to people
   * not on a job). Never a guest or an owner.
   */
  addable: z.array(z.object({ person: PersonRef, role: z.string() })),
  /** How far the case has moved: the number of its own and its conversation's events when read. Commands send it back (`BasedOn`). */
  basedOn: z.number().int(),
}).meta({ audience: "team" });
export type CaseView = z.infer<typeof CaseView>;

/**
 * The step kinds of a workflow: one vocabulary, the same on the Playbooks page
 * and in a case's Work tab.
 */
export const PlaybookStepKind = z.enum(["intake", "self_serve", "rule", "handover", "ticket", "follow_up", "confirm", "answer", "decision", "visit", "paper", "stay_change"]);
export type PlaybookStepKind = z.infer<typeof PlaybookStepKind>;

/**
 * One step of the workflow the case follows, in the playbook's order. `detail` is the api's one line
 * from the trace (a template, never a model) and must say what the step's outcome was:
 * - intake: the answers given;
 * - self_serve: the result (worked, still not working, asked for a person) and the playbook's rounds
 *   next to the guest's tries ("1 round in the playbook; Anna tried twice · did not help");
 * - handover: every rule that fired ("Self-help failed · Anna asked for a person · she said “call”");
 * - a skipped step: why ("skipped: the boiler shows F28").
 */
export const PlaybookStage = z.object({
  kind: PlaybookStepKind,
  /** The node's stable id on the Playbooks page ("devices", "check_internet"): the step links there. */
  key: z.string(),
  state: z.enum(["done", "now", "todo", "skipped"]),
  /** When it was reached or done; null for a step still to come. */
  at: z.iso.datetime().nullable(),
  title: z.string(),
  detail: z.string(),
});
export type PlaybookStage = z.infer<typeof PlaybookStage>;

/**
 * Where the case is in its playbook (the Work tab's "Playbook" section), from the case's
 * `playbook_trace` and the jobs. Titles and tips come from the revision the case used. `recorded`
 * false: a case from before the trace was written; the tab says so. Team only.
 */
export const PlaybookProgress = z
  .object({
    playbookId: z.string(),
    /** The revision the case followed (null: the playbook in code, no published change): the link opens it. */
    revision: z.number().int().nullable(),
    title: z.string(),
    group: z.string().nullable(),
    /** The guest's own words that matched ("Wi-Fi", "router"). Team only: never shown to an owner. */
    matchedOn: z.array(z.string()),
    /** "Normal, raised to Urgent (late)": the playbook's default, what it is now, and what raised it. */
    severity: z.object({ default: Severity, current: Severity, raisedBy: z.string().nullable() }),
    recorded: z.boolean(),
    startedAt: z.iso.datetime().nullable(),
    stages: z.array(PlaybookStage),
    /**
     * The playbook's jobs: opened (with its key) or not, and why not ("only when it happens again within
     * 30 days"). `suggested`: not opened, and Fixie suggests it anyway ("Fixie suggests it in Next jobs").
     */
    jobs: z.array(
      z.object({
        templateId: z.string(),
        title: z.string(),
        team: TeamKind,
        opened: z.boolean(),
        ticketKey: z.string().nullable(),
        whyNot: z.string().nullable(),
        suggested: z.boolean(),
        /** Its line under the title, from a template: "Guest communication · within 30 min · SF-813, late". Absent: the team and the key, or why not. */
        line: z.string().optional(),
      }),
    ),
    tips: z.array(z.string()),
  })
  .meta({ audience: "team" });
export type PlaybookProgress = z.infer<typeof PlaybookProgress>;

/** `GET /cases/:id/work`: the Work tab (team only). The decision first, the steps, the playbook, the next jobs, the history. */
export const CaseWork = z.object({
  callouts: z.array(FixCallout),
  /** The case's refunds, open and decided, newest first. */
  refunds: z.array(Decision),
  lead: z.string().nullable(),
  lines: z.array(FixLine),
  steps: z.array(FixStep),
  playbook: PlaybookProgress.nullable(),
  /** Work that follows, each with its status mark ("To do"); Fixie's suggested jobs are `callouts` of kind `suggestion`. */
  next: z.array(PanelCase.shape.fix.shape.next.element.extend({ status: StatusMark.optional() })),
  main: PanelCase.shape.fix.shape.main,
  guestInHouse: z.boolean().optional(),
  guestWaitsFor: z.object({ ticketId: z.string(), title: z.string() }).nullable().optional(),
  closeWithoutAnswer: z.boolean().optional(),
  /** Team notes, oldest first (only here, never in the chat), with the box to add one. */
  teamNotes: z.array(TeamNote),
  /** What happened, oldest first: "18:31 Anna reported it in the chat". */
  history: z.array(z.object({ at: z.iso.datetime(), text: z.string() })),
}).meta({ audience: "team" });
export type CaseWork = z.infer<typeof CaseWork>;


/**
 * `GET /cases/:id/stay`: the Stay tab (team only; never in the owner portal). Null for a team case.
 * Payment, extras and refunds come from `reservation_charge`.
 */
export const CaseStay = z.object({
  booking: z.object({ code: z.string(), channel: BookingChannel }),
  checkIn: z.iso.datetime(),
  checkOut: z.iso.datetime(),
  arrivedAt: z.iso.datetime().nullable(),
  nights: z.number().int(),
  /** "night 1 of 4": which night it is now, null before arrival or after departure. */
  nightNow: z.number().int().nullable(),
  guests: z.number().int(),
  language: z.string().nullable(),
  /** Team only (DESIGN.md: owners never see guests' contacts). */
  contact: z.object({ email: z.string().nullable(), phone: z.string().nullable() }),
  /** From the stay's own charges (`reservation_charge` of kind `stay`); null when the booking brought none. */
  payment: z.object({ totalEur: z.number(), paidEur: z.number(), openEur: z.number(), paidAt: z.iso.datetime().nullable(), paidBy: z.string().nullable(), /** What the total covers: "4 nights, cleaning included". */ includes: z.string().nullable() }).nullable(),
  /** Extras; `charge` says when it is paid ("on check-out"), `chargedAt` once it was (`reservation_charge`). */
  extras: z.array(z.object({ title: z.string(), amountEur: z.number(), status: z.string(), askedAt: z.iso.datetime().nullable(), charge: z.enum(["now", "on_check_out", "with_booking"]), chargedAt: z.iso.datetime().nullable() })),
  refunds: z.array(z.object({ decisionId: z.string(), title: z.string(), amountEur: z.number(), status: StatusMark, line: z.string() })),
  otherCases: z.array(z.object({ caseId: z.string(), key: z.string(), title: z.string(), status: StatusMark, /** Who closed it and when: "Fixed by Fixie · Thursday 17:02". */ line: z.string() })),
}).meta({ audience: "team" });
export type CaseStay = z.infer<typeof CaseStay>;


/** One line of an apartment's schedule: a stay's arrival or departure, a job, a hold, an owner's decision. */
export const ScheduleItem = z.object({
  kind: z.enum(["arrival", "departure", "cleaning", "repair", "visit", "hold", "decision"]),
  /** HH:MM local to the apartment; null when the day is known but not the time. */
  time: z.string().nullable(),
  title: z.string(),
  /** "Haustechnik Kowalczyk · Accepted · 11:30", "2 guests", "Part arrives Mon". */
  line: z.string().nullable(),
  phase: JobPhaseView.nullable(),
  ticketKey: z.string().nullable(),
  caseId: z.string().nullable(),
  /** The same line more than once that day (identical jobs). */
  count: z.number().int().positive(),
});
export type ScheduleItem = z.infer<typeof ScheduleItem>;

export const ScheduleDay = z.object({
  /** YYYY-MM-DD, or "overdue" / "undated". */
  date: z.string(),
  /** "Overdue", "Today", "Tomorrow", "Mon 30 Nov", "No date yet". */
  label: z.string(),
  items: z.array(ScheduleItem),
});
export type ScheduleDay = z.infer<typeof ScheduleDay>;

/** `GET /cases/:id/apartment`: the Apartment tab (team only). No door code: Access lives on the apartment's page. */
export const CaseApartment = z.object({
  code: z.string(),
  name: z.string(),
  address: z.string(),
  /** How to get in, in words; never a code. */
  access: z.string(),
  internet: z.object({ provider: z.string().nullable(), router: z.string().nullable() }),
  sleeps: z.number().int(),
  tonight: z.object({ guest: z.string(), until: z.iso.datetime(), isThisCase: z.boolean() }).nullable(),
  nextGuest: z.object({ checkIn: z.iso.datetime() }).nullable(),
  owner: z.object({ name: z.string(), approvalLimitEur: z.number().int(), asksWaiting: z.number().int() }),
  otherWork: z.array(z.object({ ticketKey: z.string(), title: z.string(), team: z.string(), person: z.string().nullable(), status: TicketStatus, when: z.string().nullable() })),
  /** The apartment's next days (and what is overdue), day by day. Absent from older servers. */
  schedule: z.array(ScheduleDay).optional(),
  managedBy: z.object({ id: z.string(), name: z.string(), kind: z.enum(["first_party", "third_party"]), city: z.string(), escalation: PersonRef.extend({ /** Their role, named by their team: "Guest communication lead". */ role: z.string() }).nullable() }),
  teams: z.array(
    z.object({
      teamId: z.string(),
      name: z.string(),
      kind: TeamKind,
      lead: PersonRef.nullable(),
      onDuty: PersonRef.nullable(),
      open: z.number().int(),
      /** Of `open`, how many are late ("3 open, 1 late"). */
      late: z.number().int(),
      /** Its person on duty is in the group already ("Add to group" otherwise). */
      inGroup: z.boolean(),
    }),
  ),
}).meta({ audience: "team" });
export type CaseApartment = z.infer<typeof CaseApartment>;

/** Whose view a schema is ("team"), from its metadata; undefined for a shared piece. */
export const audienceOf = (schema: z.ZodType): string | undefined => (schema.meta() as { audience?: string } | undefined)?.audience;
