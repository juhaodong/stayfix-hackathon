import type { BoardView, PanelCase, CaseList, CaseView, CaseWork } from "@stayfix/contracts";

/**
 * The fixtures' cases in the case read model's shapes: the board and the details the
 * fixtures already hold, as `GET /cases?scope=`, `/cases/:id` and `/work` answer them. The console's
 * adapter (`toPanelCase`) builds the same detail back from these.
 */
export function listOfBoard(b: BoardView): CaseList {
  const tag = (group: CaseList["items"][number]["group"]) => (c: BoardView["needsYou"][number]) => ({ ...c, group });
  return {
    items: [...b.needsYou.map(tag("needs_you")), ...(b.waitingForOthers ?? []).map(tag("waiting")), ...b.onTrack.map(tag("on_track")), ...b.closedToday.map(tag("closed"))],
    chats: b.chatting,
    now: b.now,
    next: null,
    ...(b.team !== undefined ? { team: b.team } : {}),
    ...(b.untaken !== undefined ? { untaken: b.untaken } : {}),
  };
}

const TONE: Record<PanelCase["statusTone"], CaseView["status"]["tone"]> = { waiting: "attention", stuck: "hold", plain: "open" };

export function viewOfDetail(d: PanelCase, now: string): CaseView {
  const c = d.card;
  const key = c.caseKey ?? c.caseId;
  return {
    caseId: c.caseId,
    key,
    name: `${c.place} · ${key}`,
    title: c.title,
    origin: c.origin,
    place: { unitCode: d.unitCode, label: c.place, address: "", city: "", buildingId: null },
    managerId: c.managerId,
    conversationId: d.conversationId,
    mode: d.mode,
    caseStatus: d.closed ? "resolved" : "in_progress",
    guest: c.guestName ? { name: c.guestName, firstName: c.guestName.split(" ")[0]!, reservationCode: "", checkIn: now, checkOut: now, nowIn: d.guestNowIn ?? null } : null,
    status: { word: d.status, tone: d.closed ? "done" : TONE[d.statusTone] },
    closed: !!d.closed,
    card: c,
    members: d.group?.members ?? [],
    room: d.members,
    subtitle: d.subtitle,
    unitId: d.unitId,
    unitCode: d.unitCode ?? "",
    ...(d.pulledIn !== undefined ? { pulledIn: d.pulledIn } : {}),
    ...(d.askedToAnswer ? { askedToAnswer: d.askedToAnswer } : {}),
    ...(d.guestWaiting !== undefined ? { guestWaiting: d.guestWaiting } : {}),
    ...(d.group?.jobs ? { jobs: d.group.jobs } : {}),
    jobTitles: d.jobTitles ?? [],
    answering: d.assignee,
    needsYou: null,
    events: d.group?.events ?? [],
    composer: { defaultAudience: "everyone", sendLabel: c.guestName ? `Send to ${c.guestName.split(" ")[0]}` : "Send" },
    teamPanel: { papersForYou: 0 },
    addable: [],
    basedOn: 0,
  };
}

export const workOfDetail = (d: PanelCase): CaseWork => ({
  ...d.fix,
  lead: d.fix.lead ?? null,
  lines: d.fix.lines ?? [],
  main: d.fix.main ?? null,
  playbook: null,
  teamNotes: [],
  history: [],
});
