/**
 * One case as the group panel shows it (`CaseView`, `CaseWork`, `CaseMessage`): pure functions
 * from today's detail (`CaseViewService.detail`), the facts and a few rows the service loads. No
 * sentence is written here that is not a template; no model writes any of it.
 */
import type * as C from "@stayfix/contracts";
import { HANDOVER_STEP } from "../../domain/case-workflow.service.js";

import type { CaseFacts, Viewer } from "../facts/types.js";
import { nowLineOf, waitingForOf } from "./group.js";

/** The status word as a mark (DESIGN.md §3.7): the viewer's move is the accent, stuck is dark, over is done. */
export function statusMarkOf(d: Pick<C.PanelCase, "status" | "statusTone" | "closed" | "card">): C.StatusMark {
  if (d.closed) return { word: d.status, tone: "done" };
  if (d.statusTone === "stuck") return { word: d.status, tone: "hold" };
  if (d.card.needsYou) return { word: d.status, tone: "attention" };
  return { word: d.status, tone: "open" };
}

/** What needs the viewer, as the slim bar says it: the card's need and "Open Work". */
export function needsYouBarOf(d: Pick<C.PanelCase, "card">): C.NeedsYouBar | null {
  const n = d.card.needsYou;
  if (!n) return null;
  return { reason: n.reason, since: n.since, headline: n.headline, body: n.body, ...(n.quote ? { quote: n.quote } : {}), action: { kind: "open_work", label: "Open Work" } };
}

const firstOf = (name: string) => name.split(" ")[0] ?? name;

/**
 * The box (two audiences): Everyone for whoever answers the guest and for someone with a job of
 * the case, Only you for anyone else; the button names who gets it. Who was asked to answer is
 * `askedToAnswer` (the room says it above the box).
 */
export function composerOf(d: C.PanelCase, f: CaseFacts, v: Viewer): C.CaseView["composer"] {
  const guest = f.origin === "guest" && f.guest ? firstOf(f.guest.name) : null;
  const answers = !!v.staffId && d.assignee?.id === v.staffId;
  const worksOn = !!v.staffId && f.tickets.some((t) => t.assigneeId === v.staffId && t.status !== "done" && t.status !== "cancelled");
  const mentions = [...new Map(f.tickets.filter((t) => t.assigneeId && t.assignee && t.status !== "done" && t.status !== "cancelled").map((t) => [t.assigneeId!, { id: t.assigneeId!, name: t.assignee! }])).values()];
  return {
    defaultAudience: !guest || answers || worksOn ? "everyone" : "private",
    sendLabel: guest ? `Send to ${guest}` : "Send",
    mentions,
  };
}

/** The papers waiting for this viewer: an OK, or a refund that waits for them as a lead. */
export const papersForYou = (docs: C.DocumentSummary[], v: Viewer) => docs.filter((x) => x.status === "needs_ok" || (x.status === "waiting_lead" && !!v.staffId && !!x.waitingFor?.some((l) => l.id === v.staffId))).length;

export type ViewRows = {
  reservationCode: string | null;
  checkIn: Date | null;
  address: string;
  buildingId: string | null;
  lat: number | null;
  lng: number | null;
  addable: C.CaseView["addable"];
  basedOn: number;
};

/** `GET /cases/:id`. */
export function caseViewOf(d: C.PanelCase, f: CaseFacts, v: Viewer, rows: ViewRows, now: Date): C.CaseView {
  const key = d.card.caseKey ?? f.key;
  return {
    caseId: f.id,
    key,
    name: `${d.card.place} · ${key}`,
    title: d.card.title,
    origin: f.origin,
    place: { unitCode: f.wholeBuilding ? null : f.unitCode, label: d.card.place, address: rows.address, city: f.city, buildingId: rows.buildingId, lat: rows.lat, lng: rows.lng },
    managerId: f.managerId,
    conversationId: d.conversationId,
    mode: d.mode,
    caseStatus: f.status,
    guest:
      f.origin === "guest" && f.guest
        ? { name: f.guest.name, firstName: firstOf(f.guest.name), reservationCode: rows.reservationCode ?? "", checkIn: (rows.checkIn ?? f.guest.checkIn ?? f.createdAt).toISOString(), checkOut: f.guest.checkOut.toISOString(), nowIn: d.guestNowIn ?? null }
        : null,
    status: statusMarkOf(d),
    // A closed case waits for nobody, unless a hand-over on it is still open (a moved guest's follow-up).
    waitingFor: d.closed && !openHandover(f) ? [] : waitingForOf(f, d, v.staffId ?? null, now),
    now: nowLineOf(f, now),
    closed: !!d.closed,
    card: d.card,
    members: d.group?.members ?? [],
    room: d.members,
    subtitle: d.subtitle,
    unitId: d.unitId,
    unitCode: f.unitCode,
    ...(d.pulledIn !== undefined ? { pulledIn: d.pulledIn } : {}),
    ...(d.askedToAnswer ? { askedToAnswer: d.askedToAnswer } : {}),
    ...(d.guestWaiting !== undefined ? { guestWaiting: d.guestWaiting } : {}),
    jobs: d.group?.jobs,
    jobTitles: d.jobTitles ?? [],
    answering: d.assignee,
    needsYou: needsYouBarOf(d),
    events: d.group?.events ?? [],
    composer: composerOf(d, f, v),
    teamPanel: { papersForYou: papersForYou(d.documents, v) },
    addable: rows.addable,
    basedOn: rows.basedOn,
  };
}

/** `GET /cases/:id/work`: today's Work (the decision, steps, next jobs) with the playbook, team notes and history. */
export function caseWorkOf(d: C.PanelCase, playbook: C.PlaybookProgress | null, teamNotes: C.TeamNote[], history: C.CaseWork["history"]): C.CaseWork {
  const { callouts, lead, lines, steps, next, main, guestInHouse, guestWaitsFor, closeWithoutAnswer } = d.fix;
  return {
    callouts,
    lead: lead ?? null,
    lines: lines ?? [],
    steps,
    playbook,
    next: next.map((n) => ({ ...n, status: { word: "To do", tone: "open" } })),
    main: main ?? null,
    ...(guestInHouse !== undefined ? { guestInHouse } : {}),
    ...(guestWaitsFor !== undefined ? { guestWaitsFor } : {}),
    ...(closeWithoutAnswer !== undefined ? { closeWithoutAnswer } : {}),
    teamNotes,
    history,
  };
}

type Row = Pick<C.Message, "id" | "createdAt" | "audience" | "author" | "text" | "role" | "kind" | "textEn" | "attachments" | "privateTo"> & { sources?: C.MessageSource[]; parts?: C.MessagePart[] };

/**
 * Who wrote a message, for the timeline: the guest, Fixie (the concierge, the system's lines), an automation
 * of the history (the automatic replies, by the name it carries) or a colleague.
 */
function authorOf(m: Row, guestName: string | null): C.CaseMessage["author"] {
  if (m.role === "guest") return { side: "guest", id: "guest", name: guestName ?? "Guest" };
  if (m.role === "agent" && m.author && m.author.id !== "fixie") return { side: "fixie", id: m.author.id, name: m.author.name };
  if (m.role === "agent" || m.role === "system" || m.author?.id === "fixie") return { side: "fixie", id: "fixie", name: "Fixie" };
  return { side: "team", id: m.author?.id ?? "staff", name: m.author?.name ?? "A colleague" };
}

/**
 * `GET /cases/:id/messages`: the chat's two audiences only. A message to everyone, and the
 * viewer's own private exchange with Fixie; a team note never passes here (it is `teamNotesOf`'s).
 * The system's own lines (a notice) are not the chat's: the work's events say them.
 */
/** `fileTitles`: the cited files' titles, for "From the … manual, p. 12" (team only: never on the guest's side). */
export function caseMessagesOf(rows: Row[], viewerId: string | null, guestName: string | null, fileTitles: ReadonlyMap<string, string> = new Map()): C.CaseMessage[] {
  return rows
    .filter((m) => m.role !== "system" && (m.audience === "everyone" || (m.audience === "private" && !!viewerId && m.privateTo === viewerId)))
    .map((m) => ({
      id: m.id,
      at: m.createdAt,
      audience: m.audience === "private" ? ("private" as const) : ("everyone" as const),
      author: authorOf(m, guestName),
      text: m.text,
      update: m.kind === "update",
      textEn: m.textEn ?? null,
      attachments: m.attachments,
      sources: (m.sources ?? []).map((s) => ({ fileId: s.fileId, title: fileTitles.get(s.fileId) ?? "a file", page: s.page ?? null })),
      ...(m.parts?.some((p) => p.type === "plan") ? { parts: m.parts.filter((p) => p.type === "plan") } : {}),
    }));
}

/** The Work tab's team notes (only here): colleagues' notes, the jobs' lines, Fixie's internal lines. */
export function teamNotesOf(rows: (Row & { author: C.RoomMember | null })[]): C.TeamNote[] {
  return rows
    .filter((m) => m.audience === "team" && m.role !== "guest")
    .map((m) => {
      const fixie = m.role === "agent" || m.role === "system" || m.author?.id === "fixie";
      return {
        id: m.id,
        at: m.createdAt,
        author: fixie ? { id: "fixie", name: "Fixie", side: "fixie" as const } : { id: m.author?.id ?? "staff", name: m.author?.name ?? "A colleague", side: "team" as const, ...(m.author?.avatarUrl ? { avatarUrl: m.author.avatarUrl } : {}) },
        text: m.text,
        ...(webSourcesOf(m.parts).length ? { sources: webSourcesOf(m.parts) } : {}),
      };
    });
}

const webSourcesOf = (parts: C.MessagePart[] | undefined): C.WebSourcePart[] => (parts ?? []).filter((p): p is C.WebSourcePart => p.type === "web");

const openHandover = (f: CaseFacts) => f.tickets.some((t) => t.playbookStep === HANDOVER_STEP && t.status !== "done" && t.status !== "cancelled");
