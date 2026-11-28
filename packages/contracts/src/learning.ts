import { z } from "zod";
import { Severity } from "./case.js";
import { Actor } from "./ticket.js";

/**
 * Playbooks learn from cases. Fixie looks at closed cases, finds
 * what repeats, and proposes a new playbook or a change to one. Nothing changes until a person
 * publishes the proposal; published playbooks live in the database on top of the ones in code.
 */

/** One playbook in the list. */
export const PlaybookSummary = z.object({
  id: z.string(),
  title: z.string(),
  defaultSeverity: Severity,
  /** Who does the work, as a sentence: "Maintenance. Local team checks before the next arrival." */
  line: z.string(),
  /**
   * The same facts as `line`, apart, for a table with a column each. Who takes the work
   * first: "Maintenance", "Cleaning, then Local team", "Maintenance, for the whole building", or
   * "Fixie and the guest" when no team does. Absent from older servers.
   */
  handledBy: z.string().optional(),
  /** Who follows up and when, one per team: "Local team, when next guest arrives within 48h". Empty when nobody does. */
  followUps: z.array(z.string()).optional(),
  /** "code": shipped with the product. "learned": published from a proposal. */
  source: z.enum(["code", "learned"]),
  /** Proposals that wait for a decision on this playbook. */
  pendingProposals: z.number().int(),
  /** Cases handled with it, for "Learned from 14 cases since September". */
  cases: z.number().int(),
  changedAt: z.iso.datetime().nullable(),
});
export type PlaybookSummary = z.infer<typeof PlaybookSummary>;

export const PlaybookProposal = z.object({
  id: z.string(),
  /**
   * "new": a playbook that does not exist yet. "change": Fixie's suggested edit to an existing one.
   * "edit": a person's own draft, one open per playbook, published by a lead.
   */
  kind: z.enum(["new", "change", "edit"]),
  /** The playbook it changes, or the id the new one would get. */
  playbookId: z.string(),
  /** The playbook's title: "Hob will not turn on", "No hot water". */
  playbookTitle: z.string(),
  /** For the list: "9 guests had the same problem this month". */
  headline: z.string(),
  /** What Fixie found, in one or two sentences: "In 7 of 9 cases the child lock was on." */
  finding: z.string(),
  /** For a change, what it does: "Skip the reset when the boiler shows F28". */
  summary: z.string(),
  /** The cases it was written from. */
  caseIds: z.array(z.string()),
  /** The whole playbook as it would be once published (a `Playbook` from @stayfix/playbook, as JSON). */
  draft: z.unknown(),
  /** For a change: the lines that are new or gone, by chapter, so the page can mark them. */
  changes: z.array(z.object({ chapter: z.string(), added: z.array(z.string()), removed: z.array(z.string()) })),
  status: z.enum(["pending", "published", "dismissed"]),
  createdAt: z.iso.datetime(),
  decidedBy: Actor.nullable(),
  decidedAt: z.iso.datetime().nullable(),
  /**
   * Dismissed, and a newer change for the same playbook is pending or was published since:
   * it can no longer be brought back. Absent otherwise.
   */
  replaced: z.boolean().optional(),
  /** A person's draft (`edit`) written with Fixie's help in their private chat; null: by hand. */
  writtenWith: z.enum(["fixie"]).nullable().optional(),
  /** Who opened a person's draft (`edit`): the draft bar says "written by Jonas". */
  author: Actor.optional(),
});
export type PlaybookProposal = z.infer<typeof PlaybookProposal>;

/** POST /playbooks/proposals/:id/decide. `draft` lets the person edit before publishing. */
export const DecideProposal = z.object({ decision: z.enum(["publish", "dismiss"]), draft: z.unknown().optional() });

/** POST /playbooks/proposals/:id/decide: publish it, keep the playbook as it is, or bring a dismissed one back. */
export const DecideSuggestion = z.object({ decision: z.enum(["publish", "dismiss", "bring_back"]), draft: z.unknown().optional() });
export type DecideSuggestion = z.infer<typeof DecideSuggestion>;

/** POST /playbooks/:id/drafts: open the one draft of a playbook, from the version in force or from a suggestion's draft. */
export const OpenDraft = z.object({ fromSuggestion: z.string().optional() });
export type OpenDraft = z.infer<typeof OpenDraft>;

/** PATCH /playbooks/drafts/:id: a JSON merge patch on the draft playbook, and why (one sentence for its history). */
export const PatchDraft = z.object({ patch: z.record(z.string(), z.unknown()), why: z.string().trim().min(1).max(300).optional() });
export type PatchDraft = z.infer<typeof PatchDraft>;

/**
 * What a draft's PATCH answers: the draft as stored, and the problems of the patch. A patch with
 * problems is not stored (422 with the last valid draft and the problems); none: stored.
 */
export const DraftResult = z.object({ draft: z.lazy(() => PlaybookProposal), problems: z.array(z.string()) });
export type DraftResult = z.infer<typeof DraftResult>;

/** A row of the catalogue (`GET /playbooks`), as the Playbooks page lists it. */
export const CatalogueRow = z.object({
  key: z.string(),
  group: z.string(),
  names: z.array(z.object({ title: z.string(), id: z.string() })),
  joiner: z.string(),
  startsWhen: z.string(),
  /** The step kinds in order (the shape strip). */
  shape: z.array(z.string()),
  ends: z.string(),
  /** Shown before the engine runs it (catalogue-only). */
  isNew: z.boolean(),
  /** Guests' cases of its playbooks. */
  cases: z.number().int(),
  /** Its pending suggestions, by id. */
  suggestions: z.array(z.string()),
});
export type CatalogueRow = z.infer<typeof CatalogueRow>;

/** GET /playbooks: the catalogue by group, in the page's order. */
export const PlaybookCatalogue = z.object({ rows: z.array(CatalogueRow) });
export type PlaybookCatalogue = z.infer<typeof PlaybookCatalogue>;
export type DecideProposal = z.infer<typeof DecideProposal>;

/** A playbook read as chapters of plain lines (`playbookChapters` in @stayfix/playbook builds them). */
export const PlaybookChapter = z.object({ chapter: z.string(), lines: z.array(z.string()) });
export type PlaybookChapter = z.infer<typeof PlaybookChapter>;

/** GET /playbooks/:id: the playbook in force, as the console reads it. */
export const PlaybookDetail = z.object({
  summary: PlaybookSummary,
  /** The merged version (a `Playbook` from @stayfix/playbook, as JSON): the published revision if there is one, else the one in code. */
  playbook: z.unknown(),
  /** Fixie asks first, The guest tries, People take over when, Work that opens, Documents Fixie writes, Do not miss. */
  chapters: z.array(PlaybookChapter),
  /** The revision in force; null while the version in code is. */
  revision: z.object({ id: z.string(), publishedAt: z.iso.datetime(), publishedBy: Actor, proposalId: z.string().nullable() }).nullable(),
  /** Proposals that wait for a decision on this playbook, newest first (Fixie's suggestions, never a person's draft). */
  proposals: z.array(PlaybookProposal),
  /** The one open draft: a person's, written by hand or with Fixie; null when none is open. */
  draft: PlaybookProposal.nullable().optional(),
  /** Every published version, newest first, the one in force on top. Absent from older servers. */
  history: z.array(z.lazy(() => PlaybookVersion)).optional(),
  /**
   * Counts for the flow from closed cases' traces (`flowStats` in @stayfix/playbook): how often
   * the steps worked, did not, or the guest asked for a person, and how cases ended ("refund_sent@fix_boiler").
   */
  flowStats: z
    .object({
      total: z.number().int(),
      worked: z.number().int(),
      stillNotWorking: z.number().int(),
      askedForPerson: z.number().int(),
      ends: z.record(z.string(), z.number().int()),
      /** Per step that offers ways out (answers, self_serve), when the traces tell them apart. */
      steps: z.record(z.string(), z.object({ total: z.number().int(), worked: z.number().int(), failed: z.number().int(), person: z.number().int() })).optional(),
    })
    .optional(),
});
export type PlaybookDetail = z.infer<typeof PlaybookDetail>;

/**
 * One version of a playbook in its history: a published change (a revision), or the
 * version in code it started from (`id: "code"`, no time and no person). Nothing is ever deleted:
 * going back publishes that earlier state again as a new version.
 */
export const PlaybookVersion = z.object({
  /** The revision's id, or "code" for the version shipped with the product. */
  id: z.string(),
  publishedAt: z.iso.datetime().nullable(),
  publishedBy: Actor.nullable(),
  /** What changed, in one sentence: the proposal's own summary. Null for the version in code and for going back. */
  summary: z.string().nullable(),
  /** This version went back to an earlier one: which ("code", or a revision) and when that one was published. */
  restoredFrom: z.object({ id: z.string(), publishedAt: z.iso.datetime().nullable() }).nullable(),
  /** The version in force. */
  current: z.boolean(),
  /** Reads word for word like the version in force (going back to it would change nothing). */
  sameAsInUse: z.boolean().optional(),
  /**
   * A published version the rules of today refuse (a guest line with a guest's name, kept from
   * before the check), with the first reason: Fixie uses the version before it, and it cannot be gone back to.
   */
  notUsed: z.string().optional(),
});
export type PlaybookVersion = z.infer<typeof PlaybookVersion>;
