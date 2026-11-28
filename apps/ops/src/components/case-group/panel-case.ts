import type { CaseView, CaseWork, DocumentSummary, PanelCase } from "@stayfix/contracts";

/**
 * The panel's case in the shape its Work, Documents and chat pieces read: built from the
 * case read model (`GET /cases/:id`, `/work`, `/documents`).
 */
export type { PanelCase };

const TONE: Record<CaseView["status"]["tone"], PanelCase["statusTone"]> = { attention: "waiting", hold: "stuck", open: "plain", done: "plain" };

export function toPanelCase(v: CaseView, w: CaseWork, documents: DocumentSummary[]): PanelCase {
  return {
    card: v.card,
    basedOn: v.basedOn,
    conversationId: v.conversationId,
    mode: v.mode,
    subtitle: v.subtitle,
    status: v.status.word,
    statusTone: TONE[v.status.tone],
    ...(v.waitingFor ? { waitingFor: v.waitingFor } : {}),
    ...(v.now ? { now: v.now } : {}),
    closed: v.closed,
    members: v.room,
    assignee: v.answering,
    ...(v.pulledIn !== undefined ? { pulledIn: v.pulledIn } : {}),
    ...(v.askedToAnswer ? { askedToAnswer: v.askedToAnswer } : {}),
    ...(v.guestWaiting !== undefined ? { guestWaiting: v.guestWaiting } : {}),
    unitId: v.unitId,
    unitCode: v.unitCode,
    guestNowIn: v.guest?.nowIn ?? null,
    fix: {
      callouts: w.callouts,
      lead: w.lead,
      lines: w.lines,
      steps: w.steps,
      next: w.next.map(({ status: _status, ...n }) => n),
      main: w.main,
      ...(w.guestInHouse !== undefined ? { guestInHouse: w.guestInHouse } : {}),
      ...(w.guestWaitsFor !== undefined ? { guestWaitsFor: w.guestWaitsFor } : {}),
      ...(w.closeWithoutAnswer !== undefined ? { closeWithoutAnswer: w.closeWithoutAnswer } : {}),
    },
    documents,
    group: { members: v.members, events: v.events, ...(v.jobs ? { jobs: v.jobs } : {}) },
    jobTitles: v.jobTitles,
  };
}
