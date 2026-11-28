import type { Actor, DraftResult, PlaybookCatalogue, PlaybookChapter, PlaybookDetail, PlaybookProposal, PlaybookSummary } from "@stayfix/contracts";
import { catalogueOf, codePlaybooks, mergePatch, playbookChapters, validatePlaybook, type Playbook } from "@stayfix/playbook";

import { ApiError, ME } from "@/lib/api";
import type { FixtureRoute } from "@/lib/fixture-api";

import { withScenario } from "./scenario";

import { at } from "./board";
import { LEARNED_CASE_IDS } from "./cases";

/**
 * Playbooks as the api serves them (GET /playbooks, /playbooks/:id, /playbooks/proposals): the
 * playbooks in code, their chapters from the package's `playbookChapters` (the function the api
 * uses), and the two proposals worded as the api words them after a demo reset. Loaded only with
 * VITE_FIXTURES=1, so the pages themselves never import the playbook list.
 */

/** `line` and `cases` as the api answered after a demo reset. */
const LINES: Record<string, [line: string, cases: number]> = {
  no_hot_water: ["Maintenance. Local team follows up when next guest arrives within 48h.", 6],
  no_heating: ["Maintenance. Local team follows up when it's night (20:00–8:00).", 0],
  locked_out: ["Local team, then Maintenance.", 1],
  lost_key: ["Local team. Maintenance follows up when next guest arrives within 72h.", 0],
  unit_not_clean: ["Cleaning, then Local team.", 1],
  wifi_down: ["Guest Communication. Maintenance follows up when same issue in this apartment within 30 days.", 1],
  noise_at_night: ["Local team, for the whole building.", 0],
  lift_out_of_order: ["Maintenance, for the whole building. Local team follows up when guest mentioned: luggage, suitcase, wheelchair, pram, stroller.", 0],
  early_checkin: ["Guest Communication. Cleaning follows up when next guest arrives within 24h.", 0],
  other: ["Guest Communication.", 10],
};

const q = (key: string, question: string) => ({ key, question, required: true });
const hob: Playbook = {
  id: "hob_wont_turn_on",
  title: "Hob will not turn on",
  category: "amenities",
  signals: ["hob", "stove", "cooktop", "induction"],
  defaultSeverity: "medium",
  intake: [q("lock_symbol", "Does the display show a key symbol or the letter L?"), q("kitchen_power", "Do other things in the kitchen have power?")],
  selfServe: { fallbackSteps: ["Hold the key symbol for 4 seconds until it beeps.", "Then turn on a ring."], maxRounds: 1 },
  escalateWhen: [{ kind: "self_serve_failed" }, { kind: "guest_requests_human" }],
  tickets: [{ id: "fix_hob", team: "property_management", title: "Hob will not turn on at {unit.code}", description: "", priority: "p3", slaMinutes: 240, scope: "reservation", guestFacing: true }],
  guestComms: {
    paperStatement: "You reported a problem with the apartment.",
    acknowledge: "Sorry about the hob. Let's get it working.",
    escalated: "I've asked a technician to look at the hob.",
    ticketAcknowledged: "A technician has taken your case.",
    etaSet: "The technician expects to arrive around {eta}.",
    resolvedCheck: "The technician marked the hob as fixed. Does it work now?",
  },
  staffTips: [],
};

/** The F28 change: a published rule that skips the reset, as the learner drafts it. */
const withRule = (p: Playbook): Playbook => ({ ...p, escalateWhen: [...p.escalateWhen, { kind: "guest_says", anyOf: ["F28", "f28", "error 28"], skipsSelfHelp: true, line: "The boiler shows F28: skip the reset" }] });
const tip = (id: string, line: string): Playbook => {
  const p = codePlaybooks.find((x) => x.id === id)!;
  return { ...p, staffTips: [...p.staffTips, line] };
};
const decided = (status: "published" | "dismissed", days: number) => ({ status, createdAt: at("07:00", -days), decidedBy: { type: "staff", staffId: "jonas", name: "Jonas Becker" } as Actor, decidedAt: at("09:00", -days) });

/** The cases a proposal was written from: the closed hob and F28 cases in fixtures/cases.ts. */
const ids = (prefix: string, n: number) => (LEARNED_CASE_IDS[prefix.replace("cas_", "case_")] ?? []).slice(0, n);
const pending = { status: "pending" as const, createdAt: at("07:00", -3), decidedBy: null, decidedAt: null };

export const proposals: PlaybookProposal[] = [
  {
    id: "prop_f28",
    kind: "change",
    playbookId: "no_hot_water",
    playbookTitle: "No hot water",
    headline: "6 guests said the boiler showed F28 and the reset did not help",
    finding: "In all 6 cases where the guest said the boiler shows F28, the reset did nothing, and the guest waited 12 minutes longer for a technician.",
    summary: "Skip the reset when the boiler shows F28",
    caseIds: ids("cas_f28", 6),
    draft: withRule(codePlaybooks.find((p) => p.id === "no_hot_water")!),
    changes: [{ chapter: "People take over when", added: ["The boiler shows F28. Send a technician straight away."], removed: [] }],
    ...pending,
  },
  {
    id: "prop_hob",
    kind: "new",
    playbookId: hob.id,
    playbookTitle: hob.title,
    headline: "9 guests had the same problem this month",
    finding: "In 7 of 9 cases the child lock was on.",
    summary: "The guest fixed it in a minute once someone told them how. The other 2 cases needed an electrician. Publish it and Fixie handles the next one alone.",
    caseIds: ids("cas_hob", 9),
    draft: hob,
    changes: [
      { chapter: "Fixie asks first", added: ["Does the display show a key symbol or the letter L?", "Do other things in the kitchen have power?"], removed: [] },
      { chapter: "The guest tries", added: ["Hold the key symbol for 4 seconds until it beeps.", "Then turn on a ring."], removed: [] },
      { chapter: "People take over when", added: ["Self-serve steps did not help", "Guest asked for a person", "Nothing else in the kitchen has power, or the guest smells burning."], removed: [] },
      { chapter: "Work that opens", added: ["Maintenance: Hob will not turn on at the apartment, within 4 h."], removed: [] },
      { chapter: "Documents Fixie writes", added: ["A repair order for Maintenance when they take the work.", "An incident report for the owner when the case closes."], removed: [] },
      {
        chapter: "Do not miss",
        added: ["In 7 of 9 cases the child lock was on: ask about the key symbol first.", "Smell of burning or sparks: the guest switches the hob off at the fuse box and does not use it."],
        removed: [],
      },
    ],
    ...pending,
  },
  // Written in advance for the Suggestions page (seed/suggestions.ts): staff tips only.
  {
    id: "prop_refund_amount",
    kind: "change",
    playbookId: "other",
    playbookTitle: "Refund request",
    headline: "9 refunds after a repair this month",
    finding: "In 8 of 9 cases people refunded part of one night for the hours the repair took.",
    summary: "Suggest an amount from the repair case's hours",
    caseIds: [],
    draft: tip("other", "When the stay had a repair case, suggest an amount from the hours it lasted: people chose that amount in 8 of 9 cases."),
    changes: [{ chapter: "Do not miss", added: ["When the stay had a repair case, suggest an amount from the hours it lasted: people chose that amount in 8 of 9 cases."], removed: [] }],
    status: "pending",
    createdAt: at("07:00", -1),
    decidedBy: null,
    decidedAt: null,
  },
  {
    id: "prop_router_photo",
    kind: "change",
    playbookId: "wifi_down",
    playbookTitle: "Wi-Fi not working",
    headline: "7 Wi-Fi cases needed a second look this month",
    finding: "In 7 cases a photo of the router lights showed the line was down, not the router.",
    summary: "Ask for a photo of the router lights",
    caseIds: [],
    draft: tip("wifi_down", "Ask the guest for a photo of the router lights before anyone goes: it tells a dead line from a dead router."),
    changes: [{ chapter: "Do not miss", added: ["Ask the guest for a photo of the router lights before anyone goes: it tells a dead line from a dead router."], removed: [] }],
    ...decided("published", 2),
  },
  {
    id: "prop_locksmith",
    kind: "change",
    playbookId: "locked_out",
    playbookTitle: "Locked out",
    headline: "4 lockouts after 23:00 this month",
    finding: "In 4 cases after 23:00 the local team took over an hour to come.",
    summary: "Call a locksmith after 23:00",
    caseIds: [],
    draft: tip("locked_out", "After 23:00 call a locksmith instead of waiting for the local team."),
    changes: [{ chapter: "Do not miss", added: ["After 23:00 call a locksmith instead of waiting for the local team."], removed: [] }],
    ...decided("dismissed", 1),
  },
];

/** What publishing put in force: the revision and its chapters, by playbook id. */
const published = new Map<string, { playbook: Playbook; chapters: PlaybookChapter[]; revision: NonNullable<PlaybookDetail["revision"]> }>();

const inForce = (id: string) => published.get(id)?.playbook ?? codePlaybooks.find((p) => p.id === id);

/** Decisions made with fixtures stay for the session: proposals and what was published, in sessionStorage. */
const KEPT = "stayfix-fixture-playbooks";
function remember() {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify({ proposals, published: [...published] }));
  } catch {
    // Storage blocked: decisions last until the page reloads.
  }
}
try {
  const raw = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(KEPT);
  if (raw) {
    const kept = JSON.parse(raw) as { proposals: PlaybookProposal[]; published: [string, Parameters<typeof published.set>[1]][] };
    proposals.splice(0, proposals.length, ...kept.proposals);
    for (const [id, v] of kept.published) published.set(id, v);
  }
} catch {
  // Unreadable: start from the api's two proposals.
}

export function summaries(): PlaybookSummary[] {
  const all = [...codePlaybooks.map((p) => p.id), ...[...published.keys()].filter((id) => !codePlaybooks.some((p) => p.id === id))];
  return all.map((id) => {
    const p = inForce(id)!;
    const rev = published.get(id)?.revision;
    const [line, cases] = LINES[id] ?? ["Maintenance.", 0];
    return {
      id,
      title: p.title,
      defaultSeverity: p.defaultSeverity,
      line,
      source: rev && !codePlaybooks.some((c) => c.id === id) ? "learned" : "code",
      pendingProposals: proposals.filter((x) => x.status === "pending" && x.playbookId === id).length,
      cases,
      changedAt: rev?.publishedAt ?? null,
    };
  });
}

/** GET /playbooks: the catalogue as the api builds it, from the same package function. */
export function catalogue(): PlaybookCatalogue {
  return { rows: catalogueOf(Object.fromEntries(Object.entries(LINES).map(([id, [, n]]) => [id, n])), proposals) };
}

export function detail(id: string): PlaybookDetail | null {
  const playbook = inForce(id);
  if (!playbook) return null;
  const pub = published.get(id);
  return {
    summary: summaries().find((s) => s.id === id)!,
    playbook,
    chapters: pub?.chapters ?? playbookChapters(playbook),
    revision: pub?.revision ?? null,
    proposals: proposals.filter((x) => x.status === "pending" && x.playbookId === id && x.kind !== "edit"),
    draft: proposals.find((x) => x.status === "pending" && x.playbookId === id && x.kind === "edit") ?? null,
  };
}

/** A person's draft, kept with the proposals as the api keeps it: opened, patched, published, discarded. */
function openDraftFixture(playbookId: string): PlaybookProposal {
  const open = proposals.find((x) => x.status === "pending" && x.playbookId === playbookId && x.kind === "edit");
  if (open) return open;
  const p = inForce(playbookId);
  if (!p) throw new ApiError(404, `No playbook ${playbookId}`);
  const d: PlaybookProposal = {
    id: `draft_${playbookId}_${Date.now().toString(36)}`,
    kind: "edit",
    playbookId,
    playbookTitle: p.title,
    headline: "",
    finding: "",
    summary: "",
    caseIds: [],
    draft: structuredClone(p),
    changes: [],
    status: "pending",
    createdAt: new Date().toISOString(),
    decidedBy: null,
    decidedAt: null,
    writtenWith: null,
    author: { type: "staff", staffId: ME.id, name: ME.name },
  };
  proposals.unshift(d);
  remember();
  return d;
}
function draftOf(id: string): PlaybookProposal {
  const d = proposals.find((x) => x.id === id && x.kind === "edit");
  if (!d) throw new ApiError(404, `No draft ${id}`);
  if (d.status !== "pending") throw new ApiError(409, `This draft is already ${d.status}`);
  return d;
}
function patchDraftFixture(id: string, patch: Record<string, unknown>): DraftResult {
  const d = draftOf(id);
  const next = mergePatch(d.draft, patch) as Playbook;
  const problems = [...(next.id !== d.playbookId ? [`id: the draft is the playbook "${d.playbookId}"`] : []), ...validatePlaybook(next)];
  if (problems.length) throw new ApiError(422, "This draft can't be kept as it is", { issues: problems, draft: d });
  d.draft = next;
  remember();
  return { draft: d, problems: [] };
}

function decideProposalFixture(id: string, decision: "publish" | "dismiss", who: Actor): PlaybookProposal {
  if (typeof sessionStorage !== "undefined" && sessionStorage.getItem("stayfix-fixture-fail") === "1")
    throw new ApiError(422, "This playbook can't be published", { problems: ["Ticket template fix_hob has no team.", "Chapter 3 names a condition that does not exist."] });
  const p = proposals.find((x) => x.id === id);
  if (!p) throw new Error("No such proposal");
  if (p.status !== "pending") throw new ApiError(409, `This proposal is already ${p.status}`);
  const now = new Date().toISOString();
  Object.assign(p, { status: decision === "publish" ? "published" : "dismissed", decidedBy: who, decidedAt: now });
  if (decision === "publish") {
    const before = detail(p.playbookId)?.chapters ?? [];
    const chapters =
      p.kind === "edit"
        ? playbookChapters(p.draft as Playbook)
        : p.kind === "new"
        ? p.changes.map((c) => ({ chapter: c.chapter, lines: c.added }))
        : before.map((c) => {
            const ch = p.changes.find((x) => x.chapter === c.chapter);
            return ch ? { chapter: c.chapter, lines: [...c.lines.filter((l) => !ch.removed.includes(l)), ...ch.added] } : c;
          });
    published.set(p.playbookId, { playbook: p.draft as Playbook, chapters, revision: { id: `rev_${p.id}`, publishedAt: now, publishedBy: who, proposalId: p.id } });
  }
  remember();
  return p;
}

function bringBackFixture(id: string): PlaybookProposal {
  const p = proposals.find((x) => x.id === id);
  if (!p) throw new ApiError(404, `No proposal ${id}`);
  if (p.status !== "dismissed") throw new ApiError(409, `This proposal is ${p.status}`);
  Object.assign(p, { status: "pending", decidedBy: null, decidedAt: null });
  remember();
  return p;
}

export const fixtureRoutes: FixtureRoute[] = withScenario([
  { empty: { rows: [] }, path: /^\/playbooks$/, handle: () => catalogue() },
  { empty: [], path: /^\/playbooks\/proposals$/, handle: () => structuredClone(proposals.filter((x) => x.kind !== "edit")) },
  { method: "POST", path: /^\/playbooks\/([^/]+)\/drafts$/, handle: ([, id]) => structuredClone(openDraftFixture(id!)) },
  { method: "PATCH", path: /^\/playbooks\/drafts\/([^/]+)$/, handle: ([, id], { body }) => structuredClone(patchDraftFixture(id!, body.patch as Record<string, unknown>)) },
  {
    method: "POST",
    path: /^\/playbooks\/drafts\/([^/]+)\/publish$/,
    handle: ([, id]) => {
      const d = draftOf(id!);
      d.status = "pending";
      return structuredClone(decideProposalFixture(id!, "publish", { type: "staff", staffId: ME.id, name: ME.name }));
    },
  },
  {
    method: "DELETE",
    path: /^\/playbooks\/drafts\/([^/]+)$/,
    handle: ([, id]) => {
      const d = draftOf(id!);
      Object.assign(d, { status: "dismissed", decidedBy: { type: "staff", staffId: ME.id, name: ME.name }, decidedAt: new Date().toISOString() });
      remember();
      return structuredClone(d);
    },
  },
  {
    path: /^\/playbooks\/proposals\/([^/]+)$/,
    handle: ([, id]) => {
      const p = proposals.find((x) => x.id === id);
      if (!p) throw new ApiError(404, `No proposal ${id}`);
      return structuredClone(p);
    },
  },
  {
    method: "POST",
    path: /^\/playbooks\/proposals\/([^/]+)\/decide$/,
    handle: ([, id], { body }) =>
      body.decision === "bring_back"
        ? structuredClone(bringBackFixture(id!))
        : structuredClone(decideProposalFixture(id!, body.decision as "publish" | "dismiss", { type: "staff", staffId: ME.id, name: ME.name })),
  },
  // Fixie finds nothing new in the fixtures: the api answers with the new proposals only.
  { method: "POST", path: /^\/playbooks\/learn$/, handle: () => ({ proposals: [] }) },
  {
    path: /^\/playbooks\/([^/]+)$/,
    handle: ([, id]) => {
      const d = detail(id!);
      if (!d) throw new ApiError(404, `No playbook ${id}`);
      return structuredClone(d);
    },
  },
]);
