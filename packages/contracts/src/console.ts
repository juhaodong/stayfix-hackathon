import { z } from "zod";
import { ConversationMode, RoomMember } from "./conversation.js";
import { DocumentSummary } from "./document.js";
import { CaseGroup, GroupActivity } from "./group.js";
import { TicketSuggestion } from "./suggestion.js";
import { TeamKind } from "./team.js";
import { HandoverKind, OwnerApproval } from "./ticket.js";
import { WaitingFor } from "./job-phase.js";

/**
 * Read models for the ops console v2. A case is the only object
 * the console shows: the board lists cases, the case panel shows one. Everything here is built by
 * the api's read side from cases, tickets, conversations and documents; nothing is stored.
 */

/** Where a case stands between "reported" and "confirmed by the guest". Derived from its tickets. */
export const CaseStage = z.enum(["reported", "assigned", "in_progress", "fixed", "confirmed"]);
export type CaseStage = z.infer<typeof CaseStage>;

/** Why a case needs the person who is looking. A case has at most one: the first that applies. */
export const NeedsYouReason = z.enum([
  "guest_waiting", // a guest asked for a person, or wrote and nobody has answered
  "blocked", // work cannot go on (an owner has to approve, a part is missing)
  "late", // past the time the playbook gives
  "decision", // Fixie suggests something and waits for a yes or no
  "document", // a document waits for this person's OK
  "unassigned", // nobody has taken the work (for the person leading that team)
  "not_fixed", // the job was marked done, then the guest said it is not fixed
  "check_before_repair", // the repair is expected after the check before the next guests: the lead's to know
]);
export type NeedsYouReason = z.infer<typeof NeedsYouReason>;

/**
 * How long the owner gets to answer a cost approval before it is somebody's to chase (the
 * board's "Helga has not answered for 20 min."; the Fix tab's "Remind the owner" uses the same number).
 */
export const OWNER_REPLY_MS = 15 * 60_000;

export const CaseCard = z.object({
  caseId: z.string(),
  /**
   * The case's short number: "C-142". A group is named by its place and this number
   * ("Lindenhof Loft 31 · C-142"); the title says what happened. Absent on a chat card (no case).
   */
  caseKey: z.string().optional(),
  /** "guest": a guest reported it. "team": a team found it; there is no guest in the conversation. */
  origin: z.enum(["guest", "team"]),
  /** Short, the problem only: "No hot water". */
  title: z.string(),
  /** An apartment's name or, for a whole building, the building's: "Lindenhof Loft 31", "Lindenhof". */
  place: z.string(),
  guestName: z.string().nullable(),
  managerId: z.string(),
  stage: CaseStage,
  /** One plain sentence on where it stands: "Erik arrives at 23:09. Mei Rossi knows." */
  line: z.string(),
  /**
   * Set when the case needs the viewer, or waits for a named other person (`next`). `headline`
   * and `body` are written for the board's top card.
   */
  needsYou: z
    .object({
      reason: NeedsYouReason,
      since: z.iso.datetime(),
      /** "Anna Nguyen asked for a person" */
      headline: z.string(),
      /** "The Wi-Fi is down at VIE-NEU-101 and she has a work call at 9 tomorrow. Fixie has a reply ready for you." */
      body: z.string(),
      /** guest_waiting because Fixie pulled a person in: why. The headline follows it. */
      handoverKind: HandoverKind.optional(),
      /** The body quotes the guest in English: what they wrote, for a hover. */
      quote: z.object({ original: z.string(), lang: z.string().optional() }).optional(),
    })
    .nullable(),
  /** Who answers the guest right now. "none" for a case without a guest. */
  answering: z.enum(["ai", "person", "none"]),
  /**
   * Who handles it: Fixie (no person needed yet), nobody while someone is needed (the call to act),
   * or the colleague who took it; with the open job's taker and phase when there is one.
   */
  handler: z
    .object({
      state: z.enum(["fixie", "needs_someone", "person"]),
      person: z.object({ id: z.string().nullable(), name: z.string() }).nullable(),
      /** "Haustechnik Kowalczyk · On the way · 11:40". */
      job: z.string().nullable(),
    })
    .optional(),
  closedAt: z.iso.datetime().nullable(),
  /** Closed without a person or a team doing anything: Fixie solved it with the guest. */
  solvedByFixie: z.boolean(),
  updatedAt: z.iso.datetime(),
  /**
   * The one word for where it stands, the same the case panel's header says ("Blocked", "Waiting for
   * you", "In progress", "Work goes on"). Older clients fall back on the stage.
   */
  word: z.string().optional(),
  /**
   * Set on a card for a guest's conversation that has no case: a colleague is in the room, the AI has
   * stepped back and the guest waits for an answer. It opens the chat, not a case; `caseId` is the
   * conversation's id then.
   */
  conversationId: z.string().optional(),
  /**
   * Whose move it is, for the viewer: "you" (in Needs you now), "other" (it waits for a named
   * other person: Waiting for someone else), "none" (not waiting for the viewer). Absent without a need.
   */
  next: z.enum(["you", "other", "none"]).optional(),
  /** With next "other": who it waits for (a colleague's first name, the owner's name) and since when. */
  waitingFor: z
    .object({
      name: z.string(),
      since: z.iso.datetime(),
      /** A team, and nobody there has taken it yet: "Local team Berlin, nobody yet". */
      nobody: z.boolean().optional(),
      /** The row's ending as the api words it: "Lena, since 09:10", "Lena, for 5 h", "Local team Berlin, nobody yet". */
      text: z.string().optional(),
    })
    .optional(),
  /** The row's time word as the api words it: "waiting since 09:10", "waiting 5 h", "late since 09:04". */
  sinceWord: z.string().optional(),
  /** The group's last message and what the viewer has not read (the console's list of groups). */
  activity: GroupActivity.optional(),
});
export type CaseCard = z.infer<typeof CaseCard>;

/** Whose work the board shows. "mine": cases I am in or that wait for me. "team": my team's work. */
export const BoardScope = z.enum(["mine", "team", "all"]);
export type BoardScope = z.infer<typeof BoardScope>;

/** The case list's query (`GET /cases?scope=`). The viewer comes from the x-staff-id header. */
export const BoardQuery = z.object({
  scope: BoardScope.default("all"),
  /** The viewer's team, for scope "team" and for the "unassigned" reason. */
  team: TeamKind.optional(),
  /** Only apartments this manager runs (a partner sees only their own). */
  manager: z.string().optional(),
  /** Only cases with a ticket owned by this team (a row on Teams), whatever the scope. */
  teamId: z.string().optional(),
});
export type BoardQuery = z.infer<typeof BoardQuery>;

export const BoardView = z.object({
  /** The server's clock, so "36 minutes ago" is the same everywhere on the page. */
  now: z.iso.datetime(),
  /** Most urgent first. The console shows the first as the big card and the second below it. */
  needsYou: z.array(CaseCard),
  /** Cases that wait for a named other person, most urgent first; each card's `waitingFor` says who. */
  waitingForOthers: z.array(CaseCard).optional(),
  onTrack: z.array(CaseCard),
  closedToday: z.array(CaseCard),
  /** Guests talking to Fixie about something that is not a problem (late check-out, parking). */
  chatting: z.array(
    z.object({
      conversationId: z.string(),
      guestName: z.string(),
      place: z.string(),
      topic: z.string(),
      line: z.string(),
      /** The guest asked in another language: the topic and line read the English; what they wrote, for a hover. */
      quote: z.object({ original: z.string(), lang: z.string().optional() }).optional(),
      /** The conversation's last message and what the viewer has not read. */
      activity: GroupActivity.optional(),
    }),
  ),
  /** With teamId: the team the board is cut to; null when there is no such team (the board is empty). */
  team: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  /**
   * Jobs nobody has taken yet in the cases listed below the cards that need the viewer (with teamId:
   * that team's jobs only), so "Nothing needs you" never stands above them alone.
   */
  untaken: z.number().int().optional(),
});
export type BoardView = z.infer<typeof BoardView>;

/** What a person can do to the ticket behind a step. Each maps to an existing ticket command. */
export const FixAction = z.enum(["mark_fixed", "set_eta", "assign", "take"]);
export type FixAction = z.infer<typeof FixAction>;

/**
 * One line of the fix checklist, in the order the api gives (usually the five stages). A case
 * closed by moving the guest tells the move where it happened, between Assigned and the repair's
 * own state: that step has `kind: "move"` (its stage is "confirmed", the step it stands for).
 */
export const FixStep = z.object({
  stage: CaseStage,
  /** "move": the guest was moved to another apartment. Absent: a stage of the work. */
  kind: z.enum(["move"]).optional(),
  /** "stuck": this is the current step and it is late or blocked. */
  state: z.enum(["done", "now", "stuck", "todo"]),
  /** Shown as the step's name. Usually the stage; "Blocked" when it is. */
  label: z.string(),
  at: z.iso.datetime().nullable(),
  /** Beside the name of the current step: "arrives 23:09", "6 minutes over", "since 19:40". */
  note: z.string().nullable(),
  /** One sentence: "Maintenance Berlin. Erik accepted it." */
  detail: z.string().nullable(),
  /** The ticket the actions act on. */
  ticketId: z.string().nullable(),
  /** Its key, as the team-only lines name it: "SF-315". */
  ticketKey: z.string().nullable(),
  actions: z.array(FixAction),
});
export type FixStep = z.infer<typeof FixStep>;

/**
 * What the top of the fix may hold, in the order the api gives them: nobody has taken the
 * job the guest waits for; the guest says it is not fixed after it was marked done; a suggestion
 * that touches the guest in house; the owner's answer that needs a move from the team; waiting for
 * the owner; the rest. The console opens the first and lists the others under it, one line each.
 */
export const FixCallout = z.discriminatedUnion("kind", [
  /** The case is on track: "Fixie tells Mei when Erik arrives, and asks her to confirm once it is fixed." */
  z.object({ kind: z.literal("nothing_needed"), body: z.string() }),
  /** The guest's last words say they no longer need anything: Fixie suggests closing the case, quietly. */
  z.object({ kind: z.literal("withdrawn"), title: z.string(), body: z.string(), guestName: z.string() }),
  z.object({
    kind: z.literal("owner_approval"),
    ticketId: z.string(),
    ownerName: z.string(),
    limitEur: z.number().int(),
    approval: OwnerApproval,
    /**
     * Pending: a state, not a task. True for the first minutes after the owner was asked, or
     * while something above it is open: one status line with a quiet "Remind the owner".
     */
    quiet: z.boolean().optional(),
    /** Pending: when it becomes a task if nothing else is open (the console refetches then). */
    remindAt: z.iso.datetime().nullable().optional(),
    /** The viewer may estimate for the job's team (the ops lead, that team's people): "Send a new estimate" may be filled. */
    mayEstimate: z.boolean().optional(),
    /** The owner's note mentions the warranty and an unsent warranty claim for this job is ready: which paper, to whom. */
    claim: z.object({ documentId: z.string(), supplier: z.string() }).nullable().optional(),
    /** Set when the api words this callout itself (the warranty): "Helga mentions the warranty" / "A claim to … is ready to read and send." */
    title: z.string().optional(),
    body: z.string().optional(),
  }),
  /**
   * The guest asks for a refund (Fixie pulled a person in for money): "Sofia asks for a refund".
   * The filled action opens the refund paper (`documentId`; null: Fixie writes the draft first); "No
   * refund" asks the colleague for one sentence they send to the guest themselves.
   */
  z.object({
    kind: z.literal("refund_request"),
    title: z.string(),
    body: z.string(),
    /** The case's refund paper that is not sent yet, if any. */
    documentId: z.string().nullable(),
    guestName: z.string(),
    /** Its line under another callout, until decided: "Priya asked for a refund at 11:43. Not decided." */
    line: z.string().optional(),
  }),
  /** Fixie suggests something (move the guest, open work, widen, close). */
  z.object({
    kind: z.literal("suggestion"),
    title: z.string(),
    body: z.string(),
    suggestion: TicketSuggestion,
    /** It touches the guest in house (a move, work for this stay): open by default when it leads. */
    forGuest: z.boolean().optional(),
  }),
  /** Nobody has taken the work. `candidates` is who could, with one line on when they are free. */
  z.object({
    kind: z.literal("unassigned"),
    ticketId: z.string(),
    body: z.string(),
    candidates: z.array(z.object({ name: z.string(), note: z.string(), /** Their staff id: the console assigns by it. */ id: z.string().optional() })),
    /** "Who takes “Inspect lock at MUC-SCH-102”?" (the callout names its job). */
    title: z.string().optional(),
    ticketKey: z.string().optional(),
  }),
  /**
   * A guest lives with a job on hold until a stated time: guest communication decides what
   * happens with them until then. "Mei has no hot water tonight" / "On hold until tomorrow 10:00, 6 h
   * before the next guests: “…”". Actions: move the case's guest (`canMove`), a refund for them
   * (`canMove`), or leave it as it is until `until` (recorded).
   */
  z.object({
    kind: z.literal("hold_with_guest"),
    ticketId: z.string(),
    title: z.string(),
    body: z.string(),
    guestName: z.string(),
    until: z.iso.datetime(),
    /** The guest who lives with it is the case's own (they can be moved or refunded). */
    canMove: z.boolean(),
    /** "Leave it until tomorrow 10:00" */
    leaveLabel: z.string(),
  }),
  /**
   * The guest says it is not fixed after the job was marked done: "Jonas says it is not
   * fixed" / "Debug Tech marked it done at 08:51. Jonas answered: “No, still not working”." The
   * action asks the worker in a team note (a team-only @mention in the room).
   */
  z.object({
    kind: z.literal("not_fixed"),
    ticketId: z.string(),
    ticketKey: z.string(),
    title: z.string(),
    body: z.string(),
    /** The body quotes the guest's answer in English: what they wrote, for a hover. */
    quote: z.object({ original: z.string(), lang: z.string().optional() }).optional(),
    /** Who is asked, by first name ("Ask Tom"): the job's assignee, else who marked it done. */
    worker: z.string(),
    /** The name the question @mentions, or null when no name means only this ticket's people. */
    mention: z.string().nullable(),
    /** The question the action posts, team only. */
    question: z.string(),
    reopenedAt: z.iso.datetime(),
    /** The question was already asked for this job after this reopening. */
    asked: z.boolean().optional(),
  }),
  /**
   * The guest wrote something else after "is it fixed?": "Mei wrote: “still not working”" /
   * "After Fixie asked at 15:22 whether the water is hot. What it means is your call." The colleague
   * who read it decides: "It is not fixed" (the same reopening as the guest's chip, with the quote) or
   * "It is fixed" (closes the case). Both through `POST /conversations/:id/confirm-answer` with the case's id.
   */
  z.object({
    kind: z.literal("guest_answered"),
    ticketId: z.string(),
    title: z.string(),
    body: z.string(),
    /** What the guest wrote, in their own words when translated (a hover). */
    quote: z.object({ original: z.string(), lang: z.string().optional() }).optional(),
  }),
]);
export type FixCallout = z.infer<typeof FixCallout>;

/**
 * What the top of the Fix tab lists under the open callout, in order, decided by the api:
 * a callout's line (its title, or "Nobody has taken “…” either"), Fixie's suggestions that do not
 * touch the guest as one line, waiting for the owner as a status line, the papers that wait for an OK.
 * `key` is the callout's: its suggestion id, `<kind>:<ticketId>`, or its kind.
 */
export const FixLine = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("callout"), key: z.string(), label: z.string() }),
  z.object({ kind: z.literal("suggestions"), keys: z.array(z.string()) }),
  z.object({ kind: z.literal("owner_status"), key: z.string() }),
  /** One paper (its id) or several (null: the Documents list). */
  z.object({ kind: z.literal("paper"), documentId: z.string().nullable(), label: z.string() }),
]);
export type FixLine = z.infer<typeof FixLine>;

/**
 * The shape the case panel's Work, Documents and chat pieces read: no route answers with it.
 * The api assembles it inside the case views (`case-view/service.ts`, from which `CaseView` and `CaseWork`
 * are built), and the console builds it back from `GET /cases/:id`, `/work` and `/documents`
 * (`components/case-group/panel-case.ts`). Was `CaseDetail`, the deleted `GET /board/cases/:caseId`.
 */
export const PanelCase = z.object({
  card: CaseCard,
  /** Who or what the case waits for, most pressing first (`CaseView.waitingFor`). */
  waitingFor: z.array(WaitingFor).optional(),
  now: z.string().optional(),
  /** The view's `basedOn`: the checked commands send it back. */
  basedOn: z.number().int().optional(),
  conversationId: z.string(),
  mode: ConversationMode,
  /** "Mei Rossi · BER-MIT-101 · checks out tomorrow 11:00" */
  subtitle: z.string(),
  /** Bold start of the status sentence: "In progress", "Waiting for you", "Blocked", "Closed". */
  status: z.string(),
  statusTone: z.enum(["plain", "waiting", "stuck"]),
  /** Closed and no work left open: the same for every viewer, unlike `status`. */
  closed: z.boolean().optional(),
  members: z.array(RoomMember),
  /** The colleague who answers the guest when a person does; null while the AI answers, or for a team case. */
  assignee: RoomMember.nullable(),
  /**
   * The colleague asked to answer a guest who waits, while nobody has written to them yet: the
   * room's banner says "Lena was asked to answer Anna at 08:29. Nobody has answered yet."
   */
  pulledIn: z.object({ id: z.string(), name: z.string(), at: z.iso.datetime() }).nullable().optional(),
  /** Everyone asked to answer the waiting guest who has not written yet, oldest first. */
  askedToAnswer: z.array(z.object({ id: z.string(), name: z.string(), at: z.iso.datetime() })).optional(),
  /** The guest waits for a person (asked for one, or wrote and nobody answered), whatever the case is shown by. */
  guestWaiting: z.boolean().optional(),
  /** The case's own apartment, also for a whole-building case (where a new job is added). */
  unitId: z.string(),
  unitCode: z.string().nullable(),
  /** Where the case's guest is now when they were moved out of the case's apartment: they are not moved again. */
  guestNowIn: z.string().nullable().optional(),
  fix: z.object({
    callouts: z.array(FixCallout),
    /** The callout the tab opens on: the first that is not a status line. */
    lead: z.string().nullable().optional(),
    /** Everything listed under the open callout, in order. */
    lines: z.array(FixLine).optional(),
    steps: z.array(FixStep),
    /** Work that follows the main ticket: "Check hot water before the next arrival". */
    next: z.array(
      z.object({
        ticketId: z.string(),
        ticketKey: z.string(),
        title: z.string(),
        line: z.string(),
        /** What a person can do on this job from its row, like on the main one. */
        actions: z.array(FixAction).optional(),
        /** The guest waits for this job: Fixie tells them what happens to it. */
        guestFacing: z.boolean().optional(),
        /** Work a team does on site (an estimate belongs to it), not guest communication's. */
        onSite: z.boolean().optional(),
        /** Its estimate, when it has one: the row offers "Change the estimate", not a second one. */
        estimateEur: z.number().nullable().optional(),
      }),
    ),
    /**
     * The job the checklist follows and its actions act on: the work, never the hand-over.
     * `guestFacing`: Fixie tells the guest about a time or "done" on it; otherwise nothing reaches them.
     */
    main: z.object({ ticketId: z.string(), ticketKey: z.string(), title: z.string(), guestFacing: z.boolean() }).nullable().optional(),
    /**
     * For "Add a job": the guest is in the apartment now, and the open job they wait for, if any.
     * The dialog's "<Guest> waits for this" is on by default when the guest is in and nothing else is waited for.
     */
    guestInHouse: z.boolean().optional(),
    guestWaitsFor: z.object({ ticketId: z.string(), title: z.string() }).nullable().optional(),
    /**
     * "Close without Mei's answer" may be offered: Fixie asked "is it fixed?" two hours ago or
     * more with no word from the guest since, or the guest has checked out.
     */
    closeWithoutAnswer: z.boolean().optional(),
  }),
  documents: z.array(DocumentSummary),
  /** The case as one group: who is in it and what happened in its work. */
  group: CaseGroup.optional(),
  /** The titles of every job of the case, done and cancelled ones too (the room pairs an old update only under a line that quotes one). */
  jobTitles: z.array(z.string()).optional(),
});
export type PanelCase = z.infer<typeof PanelCase>;

/** POST /cases/team: a team reports a problem that no guest reported (a lift, a leak found at cleaning). */
export const OpenTeamCase = z.object({
  playbookId: z.string(),
  summary: z.string().min(1),
  unitId: z.string(),
  /** The problem concerns the whole building, not one apartment. */
  wholeBuilding: z.boolean().default(false),
});
export type OpenTeamCase = z.infer<typeof OpenTeamCase>;
