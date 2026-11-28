import { placeOf, placeSentence, type FloorPlanView } from "@stayfix/contracts";
import { CHANNEL_LABEL } from "@stayfix/contracts";
import type { CaseApartment, ScheduleDay, ScheduleItem, CaseDocuments, CaseStay, CaseView, CaseWork, Document, DocumentSummary, FixCallout, PlaybookProgress, Severity, StatusMark, TeamNote, TicketStatus } from "@stayfix/contracts";
import { BroomIcon, ChevronRightIcon, CloseIcon, DoorIcon, EuroIcon, PauseIcon, RepairIcon } from "@stayfix/ui/compound/icon";
import { markerIcon, PlanDrawing } from "@stayfix/ui/compound/floor-plan";
import { cn } from "@stayfix/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Fragment, useState, type ReactNode } from "react";

import { LINK } from "@/components/shell/buttons";
import { WebSources } from "@/components/messages/web-sources";

import { ME } from "@/lib/api";
import { clock, firstName, languageName, TEAM_LABEL } from "@/lib/format";

import { AutoText } from "./chat";
import { Face } from "./people";
import { IB, ICON_16, Kv, LINKED, Mark, OnlyYourTeam, PRow, QB, ROW_BUTTON, RowText, Sect, TEAM_SURFACE, TEXT_BASE } from "./ui";
import { dateWord, dayWord, euros, eurosShort, fullDay } from "./words";

// ── The panel and its tabs ────────────────────────────────────────────────────────────────────

export type TeamTab = "work" | "docs" | "stay" | "apartment";
const TABS: { id: TeamTab; label: string }[] = [
  { id: "work", label: "Work" },
  { id: "docs", label: "Documents" },
  { id: "stay", label: "Stay" },
  { id: "apartment", label: "Apartment" },
];

/**
 * The team panel's tabs: Work, Documents (with the count of papers waiting for the viewer),
 * Stay (not for a team case) and Apartment, and ×. Only the team reads anything under them.
 */
export function TeamTabs({ tab, onTab, onClose, papersForYou, withStay, inset = "drawer" }: { tab: TeamTab; onTab: (t: TeamTab) => void; onClose: () => void; papersForYou: number; withStay: boolean; inset?: "drawer" | "card" }) {
  return (
    <div role="tablist" aria-label="Team panel" className={cn("flex h-14 shrink-0 items-center gap-6 border-b border-border", inset === "drawer" ? "px-6" : "px-5")}>
      {TABS.filter((t) => withStay || t.id !== "stay").map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => onTab(t.id)}
          className={cn("-mb-px inline-flex h-14 cursor-pointer items-center gap-[6px] border-b-2 border-transparent outline-none focus-visible:ring-3 focus-visible:ring-ring/50", TEXT_BASE, tab === t.id ? "border-foreground font-semibold text-foreground" : "text-muted-foreground hover:text-foreground")}
        >
          {t.label}
          {t.id === "docs" && papersForYou > 0 && (
            <Mark tone="attention" className={"ml-1"}>
              {papersForYou}
            </Mark>
          )}
        </button>
      ))}
      <button type="button" className={cn(IB, "ml-auto")} aria-label="Close the team panel" onClick={onClose}>
        <CloseIcon style={ICON_16} />
      </button>
    </div>
  );
}

/** A tab's body: 16px above, the sides and 20px between its sections. */
export const TAB_BODY = { drawer: "flex flex-col gap-6 px-6 py-4", card: "flex flex-col gap-5 px-5 pt-4 pb-5" } as const;

// ── Work ─────────────────────────────────────────────────────────────────────────────────────

/** A ticket key in a sentence ("Ticket SF-813.") opens the job: it is underlined. */
function withKeys(text: string): ReactNode {
  const parts = text.split(/(\bSF-\d+\b)/);
  return parts.map((p, i) => <Fragment key={i}>{p}</Fragment>);
}

/**
 * The decision that matters first: what it is, why, and who could take it, the viewer first
 * ("You") with "Take it", a colleague with "Ask Jonas". All outlined: the panel's one filled button
 * stays in the chat's box.
 */
export function WorkDecision({ callout, onTake, onAsk }: { callout: FixCallout; onTake?: () => void; onAsk?: (name: string) => void }) {
  const title = "title" in callout && callout.title ? callout.title : null;
  const body = "body" in callout ? callout.body : null;
  return (
    <Sect title={title}>
      {body && <p>{withKeys(body)}</p>}
      {callout.kind === "unassigned" &&
          callout.candidates.map((c) => {
            const me = c.name === ME.name;
            return (
              <PRow key={c.name}>
                <Face who={{ name: c.name, id: me ? ME.id : c.name }} />
                <RowText line={c.note}>{me ? "You" : c.name}</RowText>
                <button type="button" className={QB} onClick={() => (me ? onTake?.() : onAsk?.(c.name))}>
                  {me ? "Take it" : `Ask ${firstName(c.name)}`}
                </button>
              </PRow>
            );
          })}
    </Sect>
  );
}

/** The five steps, the current one marked with the accent (its lateness as a mark), and what can be done now. */
export function WorkSteps({ work, guestFirst, onAction }: { work: Pick<CaseWork, "steps" | "main" | "guestWaitsFor">; guestFirst: string | null; onAction?: (a: string) => void }) {
  const actions = ["Add a job", ...(guestFirst ? ["Move the guest"] : []), ...(work.main ? ["Estimate a cost"] : []), ...(work.guestWaitsFor && guestFirst ? [`${guestFirst} does not wait for this`] : [])];
  return (
    <Sect title="Steps">
      <ol className="flex flex-col">
        {work.steps.map((s) => {
          const cur = s.state === "now" || s.state === "stuck";
          return (
            <li
              key={`${s.stage}${s.kind ?? ""}`}
              className={cn(
                "relative pb-4 pl-6 text-muted-foreground last:after:hidden",
                "before:absolute before:top-2 before:left-1 before:box-border before:size-2 before:rounded-full before:border-[1.5px] before:border-muted-foreground before:content-['']",
                "after:absolute after:top-5 after:bottom-0 after:left-[7.5px] after:w-px after:bg-border after:content-['']",
                cur && "font-semibold text-foreground before:top-[7px] before:left-[3px] before:size-[10px] before:border-primary before:bg-primary",
              )}
            >
              {s.label}
              {s.ticketKey ? <> {s.ticketKey}</> : null}
              {s.note && (
                <>
                  {" "}
                  <Mark tone="hold">
                    {s.note}
                  </Mark>
                </>
              )}
              {s.detail && <div className="font-normal text-muted-foreground">{s.detail}</div>}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <button key={a} type="button" className={QB} onClick={() => onAction?.(a)}>
            {a}
          </button>
        ))}
      </div>
    </Sect>
  );
}

/** A playbook job's line: the api's, else its team and key, or why it was not opened. */
const jobLine = (j: PlaybookProgress["jobs"][number]) =>
  j.line ?? `${TEAM_LABEL[j.team]} · ${j.opened ? (j.ticketKey ?? "opened") : `not opened: ${j.whyNot ?? "its rule did not apply"}.${j.suggested ? " Fixie suggests it in Next jobs." : ""}`}`;

const SEVERITY: Record<Severity, string> = { low: "Low", medium: "Normal", high: "High", critical: "Urgent" };
const severityLine = (s: PlaybookProgress["severity"]) => `${SEVERITY[s.default]}${s.current !== s.default ? `, raised to ${SEVERITY[s.current]}${s.raisedBy ? ` (${s.raisedBy})` : ""}` : ""}`;

/**
 * The playbook in use and where the case is in it: which playbook and why, the steps in its
 * order (done ✓, now the accent's dot, still to come a ring), the jobs it opened or did not and why,
 * and its tips for the team. The name opens the Playbooks page at the revision the case used.
 */
export function PlaybookSection({ progress, guestFirst }: { progress: PlaybookProgress | null; guestFirst: string | null }) {
  if (!progress) return <Sect title="Playbook">{<p>No playbook: a colleague handles it by hand.</p>}</Sect>;
  const words = progress.matchedOn.map((w) => `“${w}”`).join(", ");
  return (
    <>
      <Sect title="Playbook">
        <Kv
          rows={[
            [
              "Playbook",
              <>
                <Link to="/playbooks/$id" params={{ id: progress.playbookId }} className={LINK}>
                  {progress.title}
                </Link>
                {progress.group ? ` · ${progress.group}` : ""}
              </>,
            ],
            ...(words ? [["Matched on", guestFirst ? `${guestFirst}’s words ${words}` : words] as [ReactNode, ReactNode]] : []),
            ["Severity", severityLine(progress.severity)],
          ]}
        />
      </Sect>
      <Sect title="Where the case is in it">
        {!progress.recorded && <p className="text-muted-foreground">This case is older than the playbook's record: its steps were not kept.</p>}
        {progress.stages.map((s) => (
          <div key={s.key} className="flex gap-3">
            <span className="flex w-4 justify-center pt-[3px]" aria-label={s.state}>
              {s.state === "done" ? (
                <span className="text-muted-foreground">✓</span>
              ) : s.state === "now" ? (
                <span className="inline-block size-[10px] rounded-full bg-primary" />
              ) : (
                <span className="inline-block size-2 rounded-full border-[1.5px] border-muted-foreground" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className={cn(s.state === "now" && "font-semibold", (s.state === "todo" || s.state === "skipped") && "text-muted-foreground")}>{s.title}</div>
              <div className="text-muted-foreground">
                {s.kind === "ticket" && progress.jobs.length
                  ? progress.jobs.map((j, i) => (
                      <Fragment key={j.templateId}>
                        {i > 0 && <br />}
                        <b className="font-semibold">{j.title}</b> · {jobLine(j)}
                      </Fragment>
                    ))
                  : s.detail}
              </div>
            </div>
          </div>
        ))}
      </Sect>
      {progress.tips.length > 0 && (
        <Sect title="Tips for the team">
          {progress.tips.map((t) => (
            <PRow key={t}>
              <span className="min-w-0 flex-1">{t}</span>
            </PRow>
          ))}        </Sect>
      )}
    </>
  );
}

/** Next jobs: Fixie's suggested ones with "Do it" / "Not now", then the jobs that follow with their status. */
export function NextJobs({ work, onDo, onNotNow }: { work: Pick<CaseWork, "callouts" | "next">; onDo?: (id: string) => void; onNotNow?: (id: string) => void }) {
  const suggested = work.callouts.flatMap((c) => (c.kind === "suggestion" && c.suggestion.change.kind === "create" ? [{ id: c.suggestion.id, title: c.suggestion.change.title, line: c.suggestion.reason }] : []));
  if (!suggested.length && !work.next.length) return null;
  return (
    <Sect title="Next jobs">
      {suggested.map((s) => (
        <PRow key={s.id}>
          <RowText title={s.title} line={s.line} />
          <button type="button" className={QB} onClick={() => onDo?.(s.id)}>
            Do it
          </button>
          <button type="button" className={QB} onClick={() => onNotNow?.(s.id)}>
            Not now
          </button>
        </PRow>
      ))}
      {work.next.map((n) => (
        <PRow key={n.ticketId}>
          <RowText title={n.title} line={n.line} />
          {n.status && <StatusOf mark={n.status} />}
        </PRow>
      ))}    </Sect>
  );
}

const StatusOf = ({ mark }: { mark: StatusMark }) => (
  <Mark tone={mark.tone}>
    {mark.word}
  </Mark>
);

/**
 * Team notes (only here, never in the chat): colleagues' notes, the jobs' lines and Fixie's internal
 * lines, oldest first, then the box to add one. @Fixie in a note is answered here, for the team only;
 * @Tom asks a colleague in the room, who reads it here.
 */
export function TeamNotes({ notes, mentions = [], onAdd, boxSurface = "card" }: { notes: TeamNote[]; mentions?: { id: string; name: string }[]; onAdd?: (text: string) => void; boxSurface?: "card" | "background" }) {
  const [text, setText] = useState("");
  return (
    <Sect title="Team notes">
        {notes.map((n) => (
          <div key={n.id} className="flex gap-3">
            <Face who={n.author} className="mt-[2px]" />
            <div className="flex min-w-0 flex-col gap-[2px]">
              <span className="text-muted-foreground">
                <b className="font-semibold text-foreground">{n.author.id === ME.id ? "You" : firstName(n.author.name)}</b> · {clock(n.at)}
              </span>
              <span>{n.text}</span>
              {n.sources?.length ? <WebSources sources={n.sources} /> : null}
            </div>
          </div>
        ))}
        <div className={cn("flex flex-col gap-2 rounded-2xl border border-input p-3", boxSurface === "card" ? "bg-card" : "bg-background")}>
          <AutoText value={text} onChange={setText} label="Note for the team" placeholder="Note for the team" />
          <div className="flex items-center gap-2">
            {["Fixie", ...mentions.map((m) => firstName(m.name))].map((who) => (
              <button key={who} type="button" className={QB} onClick={() => setText((t) => `${t}${t && !t.endsWith(" ") ? " " : ""}@${who} `)}>
                @{who}
              </button>
            ))}
            <button
              type="button"
              className={cn(QB, "ml-auto")}
              onClick={() => {
                if (!text.trim()) return;
                onAdd?.(text.trim());
                setText("");
              }}
            >
              Add team note
            </button>
          </div>
        </div>
    </Sect>
  );
}

/** What happened, oldest first: the time and one line. */
export function History({ items }: { items: CaseWork["history"] }) {
  if (!items.length) return null;
  return (
    <Sect title="History">
      {items.map((h, i) => (
        <PRow key={i}>
          <span className="w-[44px] text-muted-foreground">{clock(h.at)}</span>
          <span className="min-w-0 flex-1">{h.text}</span>
        </PRow>
      ))}    </Sect>
  );
}

/** The Work tab in full, in the design's order: the decision, the steps, the playbook, next jobs, team notes, history. */
export function WorkTab({ work, view, inset = "drawer", on = {} }: { work: CaseWork; view: Pick<CaseView, "guest" | "composer">; inset?: "drawer" | "card"; on?: WorkHandlers }) {
  const guestFirst = view.guest?.firstName ?? null;
  const lead = work.callouts.find((c) => c.kind !== "suggestion" && c.kind !== "nothing_needed");
  return (
    <div className={TAB_BODY[inset]}>
      <OnlyYourTeam />
      {lead && <WorkDecision callout={lead} onTake={on.take} onAsk={on.ask} />}
      <WorkSteps work={work} guestFirst={guestFirst} onAction={on.action} />
      <PlaybookSection progress={work.playbook} guestFirst={guestFirst} />
      <NextJobs work={work} onDo={on.accept} onNotNow={on.dismiss} />
      <TeamNotes notes={work.teamNotes} mentions={view.composer.mentions} onAdd={on.note} boxSurface="background" />
      <History items={work.history} />
    </div>
  );
}
export type WorkHandlers = { take?: () => void; ask?: (name: string) => void; action?: (a: string) => void; accept?: (id: string) => void; dismiss?: (id: string) => void; note?: (text: string) => void };

// ── Documents ────────────────────────────────────────────────────────────────────────────────

/** A paper waits for this viewer: an OK, or a refund that waits for them as a lead. */
const waitsForMe = (d: DocumentSummary) => d.status === "needs_ok" || (d.status === "waiting_lead" && !!d.waitingFor?.some((l) => l.id === ME.id));
const DOC_MARK: Partial<Record<DocumentSummary["status"], StatusMark>> = {
  draft: { word: "Draft", tone: "open" },
  sent: { word: "Done", tone: "done" },
  signed: { word: "Done", tone: "done" },
  waiting_signature: { word: "Waiting for signature", tone: "open" },
  waiting_lead: { word: "Waits for a lead", tone: "open" },
  declined: { word: "Declined", tone: "hold" },
};

/**
 * The Documents tab: the paper that needs the viewer on top (a line, not a card), then every
 * paper as a row that opens it. Nothing Fixie writes leaves the team without a person.
 */
export function DocsTab({ docs, inset = "drawer", onOpen, onDismiss, onAsk }: { docs: CaseDocuments; inset?: "drawer" | "card"; onOpen?: (id: string) => void; onDismiss?: (id: string) => void; onAsk?: () => void }) {
  const mine = docs.documents.find(waitsForMe);
  const rest = docs.documents.filter((d) => d !== mine);
  return (
    <div className={TAB_BODY[inset]}>
      <OnlyYourTeam />
      {mine && (
        <Sect
          title={
            <>
              {mine.title}
              <Mark tone="attention" className={"ml-[6px]"}>
                {mine.status === "needs_ok" ? "Needs your OK" : "Needs you"}
              </Mark>
            </>
          }
        >
          <p>{mine.line}</p>
          <div className="flex gap-2">
            <button type="button" className={QB} onClick={() => onOpen?.(mine.id)}>
              Read it
            </button>
            <button type="button" className={QB} onClick={() => onDismiss?.(mine.id)}>
              Not needed
            </button>
          </div>
        </Sect>
      )}
      <Sect title="All documents">
        {rest.map((d) => {
          const mark = DOC_MARK[d.status];
          return (
            <PRow key={d.id} className="cursor-pointer hover:bg-muted/50">
              <button type="button" className={ROW_BUTTON} onClick={() => onOpen?.(d.id)}>
                <RowText title={d.title} line={d.line} />
              </button>
              {mark && <StatusOf mark={mark} />}
              <ChevronRightIcon aria-hidden="true" style={ICON_16} />
            </PRow>
          );
        })}      </Sect>
      <button type="button" className={cn(QB, "self-start")} onClick={onAsk}>
        Ask Fixie to write a document
      </button>
    </div>
  );
}

/**
 * One paper open in the panel: back and what this paper allows on one row ("Send to Anna" only
 * on a paper for the guest that waits for an OK), and the sheet: what goes out is what is read.
 */
export function PaperSheet({ doc, guestFirst, inset = "drawer", onBack, onSend, onDownload }: { doc: Document; guestFirst: string | null; inset?: "drawer" | "card"; onBack?: () => void; onSend?: () => void; onDownload?: () => void }) {
  const sendable = doc.audience === "guest" && doc.status === "needs_ok" && !!guestFirst;
  const b = doc.body;
  return (
    <div className={TAB_BODY[inset]}>
      <div className="flex items-center gap-2">
        <button type="button" className={QB} onClick={onBack}>
          Back
        </button>
        <span className="flex-1" />
        <button type="button" className={QB} onClick={onDownload}>
          Download
        </button>
        {sendable && (
          <button type="button" className={QB} onClick={onSend}>
            Send to {guestFirst}
          </button>
        )}
      </div>
      <article className="flex flex-col gap-[10px] rounded-md bg-white p-6 text-[13px]/[1.5] text-[#181818] shadow-[0_1px_0_rgb(0_0_0/6%)]">
        <h4 className="m-0 text-base font-bold">{b.title}</h4>
        <span className="text-[#6a6a6a]">
          {b.issuer} · {b.dateLine}
        </span>
        {b.sections.map((s, i) =>
          s.kind === "facts" ? (
            <dl key={i} className="m-0 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1">
              {s.rows.map((r) => (
                <Fragment key={r.label}>
                  <dt className="text-[#6a6a6a]">{r.label}</dt>
                  <dd className="m-0">{r.value}</dd>
                </Fragment>
              ))}
            </dl>
          ) : s.kind === "text" ? (
            s.paragraphs.map((p) => (
              <p key={p} className="m-0">
                {p}
              </p>
            ))
          ) : null,
        )}
      </article>
    </div>
  );
}

// ── Stay ─────────────────────────────────────────────────────────────────────────────────────

const CHANNEL: Record<CaseStay["booking"]["channel"], string> = CHANNEL_LABEL;
const CHARGE: Record<CaseStay["extras"][number]["charge"], string> = { now: "charged now", on_check_out: "charged on check-out", with_booking: "with the booking" };
const at = (iso: string) => `${fullDay(iso)}, ${clock(iso)}`;

/**
 * The Stay tab (not for a team case): this guest's booking only. The contact is the team's
 * (an owner never sees a guest's name or contact); payment, extras, refunds (a refund opens its
 * paper) and the other cases of this stay.
 */
export function StayTab({ stay, guest, inset = "drawer", onPaper, onCase, bare = false }: { stay: CaseStay; guest: NonNullable<CaseView["guest"]>; inset?: "drawer" | "card"; onPaper?: (id: string) => void; onCase?: (id: string) => void; /** The host already says "Only your team sees this." */ bare?: boolean }) {
  return (
    <div className={TAB_BODY[inset]}>
      {!bare && <OnlyYourTeam />}
      <Sect title={`${guest.name} · ${stay.guests} ${stay.guests === 1 ? "guest" : "guests"}`}>
        <Kv
          rows={[
            ["Booking", `${stay.booking.code} · ${CHANNEL[stay.booking.channel]}`],
            ["Check-in", `${at(stay.checkIn)}${stay.arrivedAt ? ` (came ${clock(stay.arrivedAt)})` : ""}`],
            ["Check-out", at(stay.checkOut)],
            ["Nights", `${stay.nights}${stay.nightNow ? ` · night ${stay.nightNow} of ${stay.nights}` : ""}`],
            ...(stay.language ? [["Language", languageName(stay.language)] as [ReactNode, ReactNode]] : []),
            ["Contact", [stay.contact.email, stay.contact.phone].filter(Boolean).join(" · ") || "None given"],
          ]}
        />
      </Sect>
      {stay.payment && (
        <PaymentSect pay={stay.payment} />
      )}
      {stay.extras.length > 0 && (
        <Sect title="Extras">
          {stay.extras.map((x) => (
            <PRow key={x.title}>
              <RowText title={x.title} line={[x.askedAt ? `Asked by ${guest.firstName} on ${dateWord(x.askedAt)}` : null, eurosShort(x.amountEur), x.chargedAt ? `charged on ${dateWord(x.chargedAt)}` : CHARGE[x.charge]].filter(Boolean).join(" · ")} />
              <Mark tone="open">
                {x.status}
              </Mark>
            </PRow>
          ))}        </Sect>
      )}
      {stay.refunds.length > 0 && (
        <Sect title="Refunds">
          {stay.refunds.map((r) => (
            <PRow key={r.documentId}>
              <button type="button" className={ROW_BUTTON} onClick={() => onPaper?.(r.documentId)}>
                <RowText title={r.title} line={r.line} />
              </button>
              <StatusOf mark={r.status} />
              <ChevronRightIcon aria-hidden="true" style={ICON_16} />
            </PRow>
          ))}        </Sect>
      )}
      {stay.otherCases.length > 0 && (
        <Sect title="Other cases this stay">
          {stay.otherCases.map((c) => (
            <PRow key={c.caseId}>
              <button type="button" className={ROW_BUTTON} onClick={() => onCase?.(c.caseId)}>
                <RowText title={c.key} line={c.line}>
                  {` · ${c.title}`}
                </RowText>
              </button>
              <StatusOf mark={c.status} />
              <ChevronRightIcon aria-hidden="true" style={ICON_16} />
            </PRow>
          ))}        </Sect>
      )}
    </div>
  );
}

/** The stay's payment, from its own charges (absent when the booking brought none). */
function PaymentSect({ pay }: { pay: NonNullable<CaseStay["payment"]> }) {
  return (
        <Sect title="Payment">
          <Kv
            rows={[
              ["Total", `${euros(pay.totalEur)}${pay.includes ? ` (${pay.includes})` : ""}`],
              ["Paid", `${euros(pay.paidEur)}${pay.paidBy ? ` · by ${pay.paidBy}` : ""}${pay.paidAt ? ` on ${dateWord(pay.paidAt)}` : ""}`],
              ["Open", euros(pay.openEur)],
            ]}
          />
        </Sect>
  );
}

// ── Apartment ────────────────────────────────────────────────────────────────────────────────

const JOB_WORD: Record<TicketStatus, string> = { todo: "To do", acknowledged: "Accepted", in_progress: "In progress", blocked: "On hold", done: "Done", cancelled: "Cancelled" };

/**
 * The Apartment tab: the place itself (how to get in, in words: never a code), who is there
 * tonight and who comes next, the owner and their limit (the owner is never a member), other work here.
 */
export function ApartmentPlace({ apt, now, onJob }: { apt: CaseApartment; now: Date; onJob?: (item: ScheduleItem) => void }) {
  return (
    <>
      <Sect
        title={
          <>
            <Link to="/apartments/$code" params={{ code: apt.code }} search={(s) => ({ ...s, view: undefined })} className={LINK}>
              {apt.code}
            </Link>{" "}
            · {apt.name}
          </>
        }
      >
        <Kv
          rows={[
            ["Address", apt.address],
            ["Access", apt.access],
            ...(apt.internet.provider || apt.internet.router ? [["Internet", [apt.internet.provider, apt.internet.router].filter(Boolean).join(" · ")] as [ReactNode, ReactNode]] : []),
            ["Sleeps", String(apt.sleeps)],
          ]}
        />
      </Sect>
      <Sect title="Who is here">
        <Kv
          rows={[
            ["Tonight", apt.tonight ? `${apt.tonight.guest}, until ${dayWord(apt.tonight.until, now)}${apt.tonight.isThisCase ? " (see Stay)" : ""}` : "Nobody"],
            ["Next guest", apt.nextGuest ? `${capital(dayWord(apt.nextGuest.checkIn, now))} ${clock(apt.nextGuest.checkIn)}` : "None booked"],
          ]}
        />
      </Sect>
      <Sect title="Owner">
        <Kv
          rows={[
            ["Owner", apt.owner.name],
            ["Approves", `Repairs above €${apt.owner.approvalLimitEur}`],
            ["Asks waiting", apt.owner.asksWaiting ? String(apt.owner.asksWaiting) : "None"],
          ]}
        />
      </Sect>
      {apt.schedule ? (
        <ApartmentSchedule days={apt.schedule} onJob={onJob} />
      ) : (
        apt.otherWork.length > 0 && (
          <Sect title="Other work here">
            {apt.otherWork.map((w) => (
              <PRow key={w.ticketKey}>
                <RowText title={w.title} line={[w.team, w.person, w.when].filter(Boolean).join(" · ")} />
                <Mark tone="open">{JOB_WORD[w.status]}</Mark>
              </PRow>
            ))}
          </Sect>
        )
      )}
    </>
  );
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const SCHEDULE_ICON: Record<ScheduleItem["kind"], typeof RepairIcon> = { arrival: DoorIcon, departure: DoorIcon, cleaning: BroomIcon, repair: RepairIcon, visit: RepairIcon, hold: PauseIcon, decision: EuroIcon };
const toneOf = (p: ScheduleItem["phase"]) => (p?.tone === "attention" ? "attention" : p?.tone === "hold" ? "hold" : p?.tone === "done" ? "done" : "open");

/** The apartment's next days, day by day: stays, cleanings, repairs, visits, holds, owner OKs. A job's line opens it. */
function ApartmentSchedule({ days, onJob }: { days: ScheduleDay[]; onJob?: (item: ScheduleItem) => void }) {
  return (
    <Sect title="Schedule">
      {days.length === 0 && <p className="text-muted-foreground">Nothing in the next seven days.</p>}
      {days.map((d) => (
        <div key={d.date} className="flex flex-col">
          <h4 className={cn("pt-2 text-sm font-medium", d.date === "overdue" ? "text-foreground" : "text-muted-foreground")}>{d.label}</h4>
          {d.items.map((i, n) => {
            const Icon = SCHEDULE_ICON[i.kind];
            const body = (
              <>
                <span className="w-11 shrink-0 text-muted-foreground tabular-nums">{i.time ?? ""}</span>
                <Icon aria-hidden="true" className="shrink-0 text-muted-foreground" />
                <RowText title={i.count > 1 ? `${i.title} ×${i.count}` : i.title} line={i.line} />
                {i.phase && (i.kind === "hold" || i.kind === "visit" || i.phase.tone !== "open") && <Mark tone={toneOf(i.phase)}>{i.phase.tone === "done" ? i.phase.label.replace(/^✓\s*/, "") : i.phase.label}</Mark>}
              </>
            );
            return i.ticketKey && i.caseId && onJob ? (
              <PRow key={`${d.date}:${n}`} className="p-0">
                <button type="button" onClick={() => onJob(i)} className={cn(ROW_BUTTON, "flex items-center gap-3 py-[10px] hover:bg-muted/60")}>
                  {body}
                </button>
              </PRow>
            ) : (
              <PRow key={`${d.date}:${n}`}>{body}</PRow>
            );
          })}
        </div>
      ))}
    </Sect>
  );
}

/** Who runs the apartment and the teams on this case: who is on duty, the lead, the channel, the work open. */
export function ApartmentTeams({ apt, onAdd }: { apt: CaseApartment; onAdd?: (staffId: string) => void }) {
  const m = apt.managedBy;
  return (
    <>
      <Sect title="Managed by">
        <Kv
          rows={[
            ["Manager", `${m.name} (${m.kind === "first_party" ? "first party" : "partner"})`],
            ["City", m.city],
            ...(m.escalation ? [["Escalation", `${m.escalation.name}, ${m.escalation.role}`] as [ReactNode, ReactNode]] : []),
          ]}
        />
      </Sect>
      <Sect title="Teams on this case">
        {apt.teams.map((t) => {
          const line = [t.onDuty ? `On duty: ${t.onDuty.name}${t.onDuty.id === ME.id ? " (you)" : ""}` : "Nobody on duty", t.lead ? `lead ${t.lead.name}` : null, `${t.open} open${t.late ? `, ${t.late} late` : ""}`].filter(Boolean).join(" · ");
          return (
            <PRow key={t.teamId}>
              {t.onDuty ? <Face who={t.onDuty} /> : <span aria-hidden="true" className="size-8 shrink-0" />}
              <span className="min-w-0 flex-1">
                <Link to="/teams" className={cn("font-semibold", LINK)}>
                  {t.name}
                </Link>
                <br />
                <span className="text-muted-foreground">{line}</span>
              </span>
              {t.inGroup ? (
                <Mark tone="open">
                  In the group
                </Mark>
              ) : (
                t.onDuty && (
                  <button type="button" className={QB} onClick={() => onAdd?.(t.onDuty!.id)}>
                    Add to group
                  </button>
                )
              )}
            </PRow>
          );
        })}      </Sect>
    </>
  );
}

/**
 * The apartment's plan in the team panel: the floor with every marker (team-only ones dashed), a
 * marker chosen from the plan or the list says where Fixie says it is and its note; the apartment page
 * edits it (`?section=plan&marker=`).
 */
export function ApartmentPlan({ plan, onOpen }: { plan: FloorPlanView; onOpen?: (markerId: string | null) => void }) {
  const [floorId, setFloorId] = useState(plan.floors[0]?.id ?? "");
  const [sel, setSel] = useState<string | null>(null);
  const floor = plan.floors.find((f) => f.id === floorId) ?? plan.floors[0];
  if (!floor) return null;
  const m = floor.markers.find((x) => x.id === sel) ?? null;
  const said = m ? (m.visibility === "team" ? "Fixie never tells guests where this is." : placeSentence(placeOf(m, floor.shapes, floor.name))) : "";
  return (
    <Sect
      title={
        <span className="flex items-center gap-3">
          <span className="flex-1">Plan</span>
          <button type="button" className={cn(LINKED, "text-sm font-normal hover:decoration-foreground/40")} onClick={() => onOpen?.(sel)}>
            Open on the apartment page
          </button>
        </span>
      }
    >
      {plan.floors.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Floor">
          {plan.floors.map((f) => (
            <button key={f.id} type="button" aria-pressed={f.id === floor.id} className={cn(QB, "aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background")} onClick={() => (setFloorId(f.id), setSel(null))}>
              {f.name}
            </button>
          ))}
        </div>
      )}
      <div className="overflow-hidden rounded-2xl border border-border p-1">
        <PlanDrawing
          shapes={floor.shapes}
          label={`Floor plan, ${floor.name}`}
          pins={floor.markers.map((x) => ({ id: x.id, kind: x.kind, name: x.name, x: x.x, y: x.y, team: x.visibility === "team" }))}
          selected={sel}
          dimOthers
          room={m ? (placeOf(m, floor.shapes, floor.name).room ?? null) : null}
          furnitureLabels={m?.anchor ? { [m.anchor.furnitureId]: "below" } : undefined}
          entranceLabel={false}
          roomNames="room"
          onPin={(id) => setSel(id === sel ? null : id)}
        />
      </div>
      {m && (
        <div className="grid gap-1 rounded-2xl border border-border bg-card p-3">
          <span className="flex items-center gap-2">
            <b className="flex-1 font-semibold">{m.name}</b>
            <span className="text-muted-foreground">{m.visibility === "team" ? "Team only" : "Everyone"}</span>
          </span>
          {said && <span className="text-muted-foreground">{said}</span>}
          {m.note && <span>{m.note}</span>}
        </div>
      )}
      <div>
        {floor.markers.map((x) => {
          const Glyph = markerIcon(x.kind);
          return (
            <button key={x.id} type="button" aria-pressed={x.id === sel} onClick={() => setSel(x.id === sel ? null : x.id)} className={cn(ROW_BUTTON, "flex w-full items-center gap-3 rounded-lg border-b border-border px-2 py-2 text-left last:border-b-0 hover:bg-muted aria-pressed:font-semibold")}>
              <span className={cn("grid size-6 place-items-center rounded-full border", x.visibility === "team" ? "border-dashed border-muted-foreground text-muted-foreground" : "border-foreground")}>
                <Glyph />
              </span>
              <span className="flex-1">{x.name}</span>
              {x.visibility === "team" && <span className="text-muted-foreground">Team only</span>}
              <ChevronRightIcon aria-hidden="true" data-row-chevron="" className="shrink-0 text-muted-foreground" />
            </button>
          );
        })}
      </div>
    </Sect>
  );
}

export function ApartmentTab({ apt, now, inset = "drawer", onAdd, plan, onOpenPlan, onJob, bare = false }: { apt: CaseApartment; now: Date; inset?: "drawer" | "card"; onAdd?: (staffId: string) => void; plan?: FloorPlanView; onOpenPlan?: (markerId: string | null) => void; /** Opens a schedule line's job. */ onJob?: (item: ScheduleItem) => void; bare?: boolean }) {
  return (
    <div className={TAB_BODY[inset]}>
      {!bare && <OnlyYourTeam />}
      <ApartmentPlace apt={apt} now={now} onJob={onJob} />
      {plan && plan.floors.length > 0 && <ApartmentPlan plan={plan} onOpen={onOpenPlan} />}
      <ApartmentTeams apt={apt} onAdd={onAdd} />
    </div>
  );
}

/** The team panel's surface: the very light grey of what only the team reads. */
export const TEAM_PANEL_SURFACE = TEAM_SURFACE;
