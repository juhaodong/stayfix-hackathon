import type { PanelCase, FixAction, FixCallout, Message } from "@stayfix/contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@stayfix/ui/core/components/ui/alert-dialog";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { PrimaryButton, QuietButton, TextButton } from "@/components/shell/buttons";
import { markFixed, useCaseCommand } from "@/components/ticket/commands";
import { api, endAct, keyOfAct, ME, onServerClock, refused, send, settledLine } from "@/lib/api";
import { confirmMessage, isConfirmed, updateCompose } from "@/lib/compose";
import { moveQuestionFor, rememberMoveQuestion, wasAskedAboutMove } from "@/lib/move-question";
import { clock, firstName, formatEuros } from "@/lib/format";
import { useHeldAction } from "@/lib/held";
import { holdMoney, useMoneyHeld } from "@/lib/money-hold";
import { usePanel } from "@/lib/panel";
import { messagesQuery, relocationQuery } from "@/lib/queries";

import { CHOICE_BUTTON, ChoiceRow, GROUP_TITLE, QuietTextButton, UnfoldRow } from "@/components/docs/ui";

import { calloutKey, fixTop, moreSuggestions, openCalloutOf, rememberOpenCallout } from "./lead-callout";
import { JobRow, STEP_ACTIONS, stepBody, stepLabel, StepMark, stepRow, stepTime, TAB_ACTIONS } from "./steps";
import { isClosed } from "./closed";
import { FixDialogs, notToldLine, waitsLine, type FixDialog } from "./fix-dialogs";
import { RefundCallout } from "./refund-callout";

type Step = PanelCase["fix"]["steps"][number];

/**
 * The fix: at most one thing that needs a decision on top, then the steps as a checklist (in the
 * order the api gives), then the work that follows. No progress line: the checklist is where the
 * case stands. No boxes (DESIGN.md): the decision is the panel's focal 18px line with its one
 * filled button. The main job's ticket key (the number people say on the phone and search for)
 * stands in grey after the Assigned step's time. Under the checklist, quietly, the tab's own
 * actions ("Add a job", "Move the guest", "Estimate a cost"), always visible: no other way in.
 */
export function FixTab({ d, withTop = true, inset = false, topPrimary = true }: { d: PanelCase; /** The decision on top and the lines under it (the group pins it instead). */ withTop?: boolean; /** In the group's drawer: its narrower padding. */ inset?: boolean; /** The decision on top has the filled button; false in the drawer, where the chat keeps the panel's one. */ topPrimary?: boolean }) {
  const [dialog, setDialog] = useState<FixDialog | null>(null);
  const panel = usePanel();
  const qc = useQueryClient();
  const closed = isClosed(d);
  // One decision open at a time; the api says which one it opens on and what is listed under it
  //. The callout a person opened stays open per case when they switch tabs or cases.
  const [, rerender] = useState(0);
  const chosen = openCalloutOf(d.card.caseId);
  const open = (key: string) => {
    rememberOpenCallout(d.card.caseId, key);
    rerender((n) => n + 1);
  };
  const { lead: first, lines } = fixTop(d, chosen);
  // Waiting for the owner turns from a state into a task at `remindAt`: read the case again then.
  const remindAt = d.fix.callouts.flatMap((c) => (c.kind === "owner_approval" && c.quiet && c.remindAt ? [Date.parse(c.remindAt)] : [])).sort()[0];
  useEffect(() => {
    if (!remindAt) return;
    const ms = remindAt - Date.now();
    if (ms <= 0) return;
    const t = setTimeout(() => void qc.invalidateQueries({ queryKey: ["case"] }), Math.min(ms + 1_000, 2_147_000_000));
    return () => clearTimeout(t);
  }, [remindAt, qc]);
  const onTop = withTop && !!first;

  return (
    <div className={cn("mx-auto flex w-full max-w-[800px] flex-col gap-10", inset ? "px-6 pt-4 pb-10" : withTop ? "px-10 pt-8 pb-12" : "px-6 pt-2 pb-8")}>
      {onTop && <Callout key={calloutKey(first!)} c={first!} d={d} primary={topPrimary} />}
      {withTop && lines.length > 0 && (
        // What is not open, one line each: a person opens it here (only the open one has buttons).
        <ul className={cn("m-0 flex list-none flex-col p-0", onTop && "-mt-4")}>
          {lines.map((l) => {
            if (l.kind === "owner_status") {
              const c = d.fix.callouts.find((x) => calloutKey(x) === l.key);
              return c?.kind === "owner_approval" ? (
                <li key={l.key}>
                  <OwnerStatus c={c} d={d} />
                </li>
              ) : null;
            }
            const target = l.kind === "paper" ? null : l.kind === "callout" ? l.key : l.keys[0]!;
            const label = l.kind === "suggestions" ? moreSuggestions(l.keys.length) : l.label;
            return (
              <li key={l.kind === "suggestions" ? "suggestions" : l.kind === "paper" ? "paper" : l.key}>
                <UnfoldRow there onClick={() => (l.kind === "paper" ? panel.openDoc(l.documentId ?? undefined) : open(target!))}>{label}</UnfoldRow>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-col gap-6">
        <ol className="flex flex-col">
          {/* In the api's order: a moved guest's step stands between Assigned and the repair. */}
          {d.fix.steps.map((s, i) => (
            <StepRow key={`${s.kind ?? "stage"}:${s.stage}`} s={s} d={d} last={i === d.fix.steps.length - 1} onDialog={setDialog} />
          ))}
        </ol>
        <CaseActions d={d} onDialog={setDialog} />
      </div>

      {d.fix.next.length > 0 && (
        <section className="flex flex-col gap-4">
          <h3 className={GROUP_TITLE}>{d.fix.next.length === 1 ? "Next job" : "Next jobs"}</h3>
          {d.fix.next.map((n) => (
            <NextJob key={n.ticketId} n={n} d={d} closed={closed} onDialog={setDialog} />
          ))}
        </section>
      )}

      <FixDialogs open={dialog} d={d} onClose={() => setDialog(null)} />
    </div>
  );
}

/**
 * The case's own actions under its work, always visible: close it, close it without an answer,
 * add a job, move the guest, estimate a cost, and whether the guest waits for the main job.
 */
export function CaseActions({ d, onDialog, withoutClose = false }: { d: PanelCase; onDialog: (x: FixDialog) => void; /** The guest's answer waits for a decision: closing goes through it. */ withoutClose?: boolean }) {
  const cmd = useCaseCommand();
  const closed = isClosed(d);
  const current = d.fix.steps.find((s) => s.state === "now" || s.state === "stuck") ?? d.fix.steps.find((s) => s.ticketId);
  // One entry for the estimate (PM section 3): a callout that offers a new or changed estimate for this job is it.
  const estimateInCallout = d.fix.callouts.some((c) => c.kind === "owner_approval" && c.ticketId === current?.ticketId && (c.approval.status !== "approved" || !!c.claim));
  // The guest was moved out of the case's apartment: moving them is not offered again.
  const moved = !!d.guestNowIn || d.fix.steps.some((s) => s.kind === "move");
  const more: { label: string; open: FixDialog }[] = closed
    ? []
    : [
        { label: "Add a job", open: { kind: "job" as const, caseId: d.card.caseId, unitId: d.unitId, unitCode: d.unitCode } },
        ...(d.card.origin === "guest" && d.card.guestName && !moved ? [{ label: "Move the guest", open: { kind: "move" as const, caseId: d.card.caseId, guestName: d.card.guestName, conversationId: d.conversationId } }] : []),
        ...(current?.ticketId && !estimateInCallout ? [{ label: "Estimate a cost", open: { kind: "estimate" as const, action: "first" as const, ticketId: current.ticketId, unitCode: d.unitCode } }] : []),
      ];
  // The choice "<Guest> waits for this" on the main job, changed after it was added.
  const guestFirst = d.card.origin === "guest" && d.card.guestName ? firstName(d.card.guestName) : null;
  const mainJob = d.fix.main;
  const mainOpen = !!mainJob && d.fix.steps.some((x) => x.ticketId === mainJob.ticketId && (x.state === "now" || x.state === "stuck"));
  const waitToggle =
    closed || !guestFirst || !mainJob || !mainOpen ? null : mainJob.guestFacing ? false : d.fix.guestInHouse && !d.fix.guestWaitsFor ? true : null;
  // Fixed, and the guest never confirmed: a person can close it, except a guest case, where Fixie asked
  // "is it fixed?": only the guest's yes (or "It is fixed" on what they wrote) closes it.
  // Not while the guest's refund is undecided or waits for a lead (the api refuses it too).
  const refundOpen = d.fix.callouts.some((c) => c.kind === "refund_request") || d.documents.some((x) => x.status === "waiting_lead");
  const canClose = !closed && d.card.origin !== "guest" && d.card.stage === "fixed" && !refundOpen;
  // The guest did not answer for two hours, or has checked out: a quiet way out, recorded as such.
  const closeUnanswered = !closed && !!d.fix.closeWithoutAnswer && !!guestFirstName(d) && !refundOpen;
  if (!(more.length > 0 || canClose || closeUnanswered || waitToggle !== null)) return null;
  return (
    <div className={TAB_ACTIONS}>
      {canClose && !withoutClose && (
        <TextButton
          disabled={cmd.isPending}
          onClick={() => cmd.mutate({ kind: "case_status", caseId: d.card.caseId, body: { to: "resolved" } }, { onSuccess: () => toast.success("The case is closed") })}
        >
          Close the case
        </TextButton>
      )}
      {closeUnanswered && !withoutClose && <CloseWithoutAnswer d={d} />}
      {more.map((m) => (
        <QuietTextButton key={m.label} onClick={() => onDialog(m.open)}>
          {m.label}
        </QuietTextButton>
      ))}
      {waitToggle !== null && <GuestWaitsButton ticketId={mainJob!.ticketId} guest={guestFirst!} on={waitToggle} />}
    </div>
  );
}

/**
 * Waiting for the owner while it is a state: one line, asked when and for how much, with
 * "Remind the owner" and "Change the estimate" quiet beside it.
 */
function OwnerStatus({ c, d }: { c: Extract<FixCallout, { kind: "owner_approval" }>; d: PanelCase }) {
  const cmd = useCaseCommand();
  const [dialog, setDialog] = useState<FixDialog | null>(null);
  const a = c.approval;
  const approval = d.documents.find((x) => x.kind === "cost_approval" && x.status === "waiting_signature");
  return (
    <div className="flex flex-col">
      <span className="text-base">
        <span className="font-medium">Waiting for the owner.</span>{" "}
        <span className="text-muted-foreground">
          {c.ownerName} was asked at {clock(a.requestedAt)} to approve {formatEuros(a.amountEur)}.
        </span>
      </span>
      <span className="flex flex-wrap gap-2 pt-2">
        {approval && (
          <QuietTextButton disabled={cmd.isPending} onClick={() => cmd.mutate({ kind: "remind", documentId: approval.id, remindedAt: approval.remindedAt }, { onSuccess: () => toast.success(`${c.ownerName} was reminded`) })}>
            Remind the owner
          </QuietTextButton>
        )}
        <QuietTextButton
          onClick={() =>
            setDialog({ kind: "estimate", action: "change", ticketId: c.ticketId, unitCode: d.unitCode, current: { amountEur: a.amountEur, note: a.reason || null }, owner: { name: c.ownerName, limitEur: c.limitEur } })
          }
        >
          Change the estimate
        </QuietTextButton>
      </span>
      <FixDialogs open={dialog} d={d} onClose={() => setDialog(null)} />
    </div>
  );
}

/**
 * The guest says it is not fixed after the job was marked done. "Ask <worker>" posts
 * the api's question as a team note in the room, where the worker reads it. Once asked (a team-only
 * line with that mention after the reopening), nothing is filled.
 */
function NotFixed({ c, d, primary }: { c: Extract<FixCallout, { kind: "not_fixed" }>; d: PanelCase; primary: boolean }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  // A second click before the case is read again must not post the question twice.
  const sending = useRef(false);
  const B = primary && !c.asked ? PrimaryButton : QuietButton;
  const ask = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    // Read back only after a failure, against the click: a question of this person made at or
    // after it by the server's clock, not one the room showed then, not one this page knows as another.
    const at = Date.now();
    const shown = qc.getQueryData<Message[]>(messagesQuery(d.conversationId).queryKey);
    const before = shown ? new Set(shown.map((m) => m.id)) : null;
    // The same question asked again after "We could not confirm…" is the same act: one key until a definite answer.
    const act = `ask:${d.conversationId}:${c.question}`;
    try {
      const sent = await send<Message>("POST", `/conversations/${d.conversationId}/messages`, { text: c.question, audience: "team" }, keyOfAct(act));
      endAct(act);
      confirmMessage(d.conversationId, sent.id);
      toast.success("Your question is in the team notes.");
      await Promise.all([qc.invalidateQueries({ queryKey: ["case"] }), qc.invalidateQueries({ queryKey: ["messages"] })]);
    } catch (e) {
      if (refused(e)) endAct(act);
      const line = await settledLine(e, { not: "Your question was not sent.", unsure: "We could not confirm that your question was sent." }, async () => {
        const stored = await api<Message[]>(`/conversations/${d.conversationId}/messages?internal=1`);
        const since = onServerClock(at);
        if (since === null && !before) return false;
        const mine = stored.find(
          (m) =>
            !before?.has(m.id) &&
            (since === null || Date.parse(m.createdAt) >= since) &&
            !isConfirmed(d.conversationId, m.id) &&
            m.internal &&
            m.text === c.question &&
            m.author?.id === ME.id,
        );
        if (mine) (confirmMessage(d.conversationId, mine.id), endAct(act));
        return !!mine;
      });
      await Promise.all([qc.invalidateQueries({ queryKey: ["case"] }), qc.invalidateQueries({ queryKey: ["messages"] })]);
      if (line) toast.error(line);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return (
    <Box title={c.title} body={c.body} meta={c.ticketKey} hover={c.quote ? `What the guest wrote: ${c.quote.original}` : undefined}>
      <Buttons>
        <B disabled={busy} onClick={() => void ask()}>
          {c.asked ? `Ask ${c.worker} again` : `Ask ${c.worker}`}
        </B>
      </Buttons>
    </Box>
  );
}

const guestFirstName = (d: PanelCase) => (d.card.guestName ? firstName(d.card.guestName) : null);

/** "Close without Mei's answer": records who closed it and that the guest did not confirm. */
function CloseWithoutAnswer({ d }: { d: PanelCase }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const close = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await send("POST", `/cases/${d.card.caseId}/close-without-answer`, d.basedOn !== undefined ? { basedOn: d.basedOn } : {});
      toast.success("The case is closed");
      await Promise.all([qc.invalidateQueries({ queryKey: ["case"] }), qc.invalidateQueries({ queryKey: ["board-cases"] })]);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <QuietTextButton disabled={busy} onClick={() => void close()}>
      {/* After check-out, a guest who wrote since the question did answer, just not yes or no. */}
      {d.fix.callouts.some((c) => c.kind === "guest_answered") ? "Close the case" : `Close without ${guestFirstName(d)}'s answer`}
    </QuietTextButton>
  );
}

/**
 * The guest wrote something else after "is it fixed?". The colleague who read it decides:
 * "It is not fixed" reopens the job the question was about (the same as the guest's chip, with the
 * quote), "It is fixed" closes the case.
 */
function GuestAnswered({ c, d, primary }: { c: Extract<FixCallout, { kind: "guest_answered" }>; d: PanelCase; primary: boolean }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const B = primary ? PrimaryButton : QuietButton;
  const decide = async (answer: "yes" | "no") => {
    if (busy) return;
    setBusy(true);
    try {
      await send("POST", `/conversations/${d.conversationId}/confirm-answer`, { answer, caseId: d.card.caseId });
      toast.success(answer === "no" ? "The job is reopened" : "The case is closed");
      await Promise.all([qc.invalidateQueries({ queryKey: ["case"] }), qc.invalidateQueries({ queryKey: ["messages"] }), qc.invalidateQueries({ queryKey: ["board-cases"] })]);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box title={c.title} body={c.body} hover={c.quote ? `What the guest wrote: ${c.quote.original}` : undefined}>
      <Buttons>
        <B disabled={busy} onClick={() => void decide("no")}>
          It is not fixed
        </B>
        <QuietButton disabled={busy} onClick={() => void decide("yes")}>
          It is fixed
        </QuietButton>
      </Buttons>
    </Box>
  );
}

/**
 * A guest lives with a job on hold until a stated time: guest communication decides what
 * happens with them until then. Moving or a refund only for the case's own guest; leaving it as it
 * is is recorded for that time (a new time asks again). Three quiet choices: none is the default.
 */
function HoldWithGuest({ c, d }: { c: Extract<FixCallout, { kind: "hold_with_guest" }>; d: PanelCase }) {
  const qc = useQueryClient();
  const panel = usePanel();
  const [dialog, setDialog] = useState<FixDialog | null>(null);
  const [busy, setBusy] = useState(false);
  const guest = firstName(c.guestName);
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      await Promise.all([qc.invalidateQueries({ queryKey: ["case"] }), qc.invalidateQueries({ queryKey: ["board-cases"] }), qc.invalidateQueries({ queryKey: ["documents"] })]);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box title={c.title} body={c.body}>
      <Buttons>
        {c.canMove && (
          <QuietButton disabled={busy} onClick={() => setDialog({ kind: "move", caseId: d.card.caseId, guestName: c.guestName })}>
            Move {guest}
          </QuietButton>
        )}
        {/* One entrance to the case's refund: a paper already written (a draft, or one that waits
            for a lead) opens; otherwise Fixie writes one. */}
        {c.canMove && (
          <QuietButton
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const open = d.documents.find((x) => x.kind === "compensation" && (x.status === "draft" || x.status === "needs_ok" || x.status === "waiting_lead"));
                const doc = open ?? (await send<{ id: string }>("POST", `/cases/${d.card.caseId}/documents`, { kind: "compensation" }));
                panel.openDoc(doc.id);
              })
            }
          >
            Offer a refund
          </QuietButton>
        )}
        <QuietButton
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await send("POST", `/cases/${d.card.caseId}/hold-accepted`, { ticketId: c.ticketId });
              toast.success(`Left as it is until ${clock(c.until)}`);
            })
          }
        >
          {c.leaveLabel}
        </QuietButton>
      </Buttons>
      <FixDialogs open={dialog} onClose={() => setDialog(null)} />
    </Box>
  );
}

/**
 * The decision on top: its title the panel's focal 18px line, one sentence, the buttons. No box, no
 * tint (DESIGN.md). Every button in it is always visible ("Change the estimate" is the only way
 * to change an estimate while the owner is asked).
 */
function Box({ title, body, meta, hover, children }: { title: string; body: string; meta?: string | null; hover?: string; children?: ReactNode }) {
  return (
    <div className="intent-region flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <span className="text-lg leading-snug font-bold tracking-[-0.01em]">{title}</span>
        <span title={hover}>
          {body}
          {/* The ticket's key, as people say it on the phone: secondary. */}
          {meta && <span className="text-muted-foreground"> Ticket {meta}.</span>}
        </span>
      </div>
      {children}
    </div>
  );
}

function Buttons({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-3">{children}</div>;
}

export function Callout({ c, d, primary }: { c: FixCallout; d: PanelCase; primary: boolean }) {
  const cmd = useCaseCommand();
  const [dialog, setDialog] = useState<FixDialog | null>(null);
  const [confirmMove, setConfirmMove] = useState(false);
  const panel = usePanel();
  const Main = primary ? PrimaryButton : QuietButton;
  switch (c.kind) {
    case "nothing_needed":
      return <Box title="Nothing needed from you" body={c.body} />;
    case "withdrawn": {
      const Main = primary ? PrimaryButton : QuietButton;
      return (
        <Box title={c.title} body={c.body}>
          <Buttons>
            <Main disabled={cmd.isPending} onClick={() => cmd.mutate({ kind: "case_status", caseId: d.card.caseId, body: { to: "closed" } }, { onSuccess: () => toast.success("The case is closed") })}>
              Close the case
            </Main>
          </Buttons>
        </Box>
      );
    }
    case "refund_request":
      return <RefundCallout c={c} d={d} primary={primary} box={(children) => <Box title={c.title} body={c.body}>{children}</Box>} />;
    case "owner_approval": {
      const a = c.approval;
      const amount = formatEuros(a.amountEur);
      const openEstimate = (action: "change" | "resend") => () =>
        setDialog({ kind: "estimate", action, ticketId: c.ticketId, unitCode: d.unitCode, current: { amountEur: a.amountEur, note: a.reason || null }, owner: { name: c.ownerName, limitEur: c.limitEur } });
      // The owner asks about the warranty and a claim is ready: reading it is the move; a
      // person sends it from Documents. A new estimate stays possible, quietly.
      const claim = c.claim;
      const claimButtons = claim && (
        <Buttons>
          <Main onClick={() => panel.openDoc(claim.documentId)}>Read the claim</Main>
          <QuietButton onClick={openEstimate("resend")}>Send a new estimate</QuietButton>
        </Buttons>
      );
      if (a.status === "approved")
        return (
          <Box title={c.title ?? `The owner approved ${amount}`} body={c.body ?? `${c.ownerName} approved it in the owner portal at ${clock(a.decidedAt ?? a.requestedAt)}.${a.note ? ` “${a.note}”` : ""}`}>
            {claimButtons}
            <FixDialogs open={dialog} d={d} onClose={() => setDialog(null)} />
          </Box>
        );
      if (a.status === "declined") {
        // A new estimate is filled only for someone who may estimate for that team.
        const Estimate = c.mayEstimate === false ? QuietButton : Main;
        return (
          <Box title={c.title ?? "The owner declined"} body={c.body ?? `${c.ownerName} declined ${amount} at ${clock(a.decidedAt ?? a.requestedAt)}${a.note ? ` and wrote: “${a.note}”` : "."}`}>
            {claimButtons ?? (
              <Buttons>
                <Estimate onClick={openEstimate("resend")}>Send a new estimate</Estimate>
              </Buttons>
            )}
            <FixDialogs open={dialog} d={d} onClose={() => setDialog(null)} />
          </Box>
        );
      }
      // Reminding is a decision on the cost approval the owner has not signed; without one, no reminder.
      const approval = d.documents.find((x) => x.kind === "cost_approval" && x.status === "waiting_signature");
      return (
        <Box
          title="Waiting for the owner"
          body={`The repair costs ${amount}. That is above ${c.ownerName}’s ${formatEuros(c.limitEur)} limit. They were asked at ${clock(a.requestedAt)} and have not answered.`}
        >
          <Buttons>
            {approval && (
              <Main
                disabled={cmd.isPending}
                onClick={() => cmd.mutate({ kind: "remind", documentId: approval.id, remindedAt: approval.remindedAt }, { onSuccess: () => toast.success(`${c.ownerName} was reminded`) })}
              >
                Remind the owner
              </Main>
            )}
            <QuietButton onClick={openEstimate("change")}>
              Change the estimate
            </QuietButton>
          </Buttons>
          <FixDialogs open={dialog} d={d} onClose={() => setDialog(null)} />
        </Box>
      );
    }
    case "not_fixed":
      return <NotFixed c={c} d={d} primary={primary} />;
    case "hold_with_guest":
      return <HoldWithGuest c={c} d={d} />;
    case "guest_answered":
      return <GuestAnswered c={c} d={d} primary={primary} />;
    case "suggestion": {
      const s = c.suggestion;
      const guest = d.card.guestName ? firstName(d.card.guestName) : null;
      const dismiss = (
        <QuietButton disabled={cmd.isPending} onClick={() => cmd.mutate({ kind: "suggestion", suggestionId: s.id, body: { decision: "dismiss" } })}>
          Not now
        </QuietButton>
      );
      const accept = (done: string) => cmd.mutate({ kind: "suggestion", suggestionId: s.id, body: { decision: "accept" } }, { onSuccess: () => toast.success(done) });
      if (s.change.kind === "relocate" && guest) {
        const unit = s.change.unitCode;
        // Seen first, then held for 10 seconds with an Undo before the guest is moved.
        return (
          <MoveSuggestion
            c={c}
            d={d}
            unit={unit}
            guest={guest}
            primary={primary}
            busy={cmd.isPending}
            confirmOpen={confirmMove}
            setConfirmOpen={setConfirmMove}
            onConfirm={() =>
              cmd.mutateAsync({ kind: "suggestion", suggestionId: s.id, body: { decision: "accept" } }).then(() => toast.success(`${guest} moves to ${unit}. The new address is in the chat.`))
            }
            dismiss={dismiss}
          />
        );
      }
      return (
        <Box title={c.title} body={c.body}>
          <Buttons>
            <Main onClick={() => accept("Done")} disabled={cmd.isPending}>
              Do it
            </Main>
            {dismiss}
          </Buttons>
        </Box>
      );
    }
    case "unassigned": {
      // Who can take it: the api's candidates, and the viewer (their own row among the candidates when
      // the api names them, else a last row of their own: the only way to take a job they were not suggested for).
      const choices = [
        ...c.candidates.map((p) => ({ id: p.id, name: p.name, note: p.note as string | null, me: p.id ? p.id === ME.id : p.name === ME.name })),
        ...(c.candidates.some((p) => (p.id ? p.id === ME.id : p.name === ME.name)) ? [] : [{ id: ME.id as string | undefined, name: ME.name, note: null, me: true }]),
      ];
      return (
        <Box title={c.title ?? "Who takes this?"} body={c.body} meta={c.ticketKey}>
          {/* One place to decide who takes it: every choice a row with its own button, the viewer a row
              like the others ("You", "Take it"). The buttons stand on one vertical line; the first is
              the filled one when this is the panel's decision. */}
          <div className="-my-1 flex flex-col">
            {choices.map((p, i) => {
              const B = primary && i === 0 ? PrimaryButton : QuietButton;
              return (
                <ChoiceRow key={p.name} title={p.me ? "You" : p.name} line={p.note}>
                  <B
                    size="sm"
                    className={CHOICE_BUTTON}
                    disabled={cmd.isPending}
                    onClick={() => cmd.mutate({ kind: "assignee", ticketId: c.ticketId, body: p.id ? { assigneeId: p.id } : { assignee: p.name }, name: p.name }, { onSuccess: () => toast.success(p.me ? "It is yours" : `${firstName(p.name)} has it`) })}
                  >
                    {p.me ? "Take it" : "Assign"}
                  </B>
                </ChoiceRow>
              );
            })}
          </div>
        </Box>
      );
    }
  }
}

/**
 * A move of the guest suggested by Fixie. Moving starts with asking them: "Ask <guest> first" opens
 * the chat with the question ready to edit and send, written from facts by the api (why, where, how
 * big; never the unit code). Once that question was sent in this room (`wasAskedAboutMove`,
 * read from the thread, so a reload keeps it), both buttons are quiet, "Move <guest> now" first and
 * "Ask <guest> again" second, whatever the guest answers.
 */
function MoveSuggestion({
  c,
  d,
  unit,
  guest,
  primary,
  busy,
  confirmOpen,
  setConfirmOpen,
  onConfirm,
  dismiss,
}: {
  c: Extract<FixCallout, { kind: "suggestion" }>;
  d: PanelCase;
  unit: string;
  guest: string;
  primary: boolean;
  busy: boolean;
  confirmOpen: boolean;
  setConfirmOpen: (open: boolean) => void;
  onConfirm: () => Promise<unknown>;
  dismiss: ReactNode;
}) {
  const panel = usePanel();
  const { data: messages } = useQuery(messagesQuery(d.conversationId));
  const { data: options } = useQuery(relocationQuery(d.card.caseId));
  const option = options?.find((o) => o.code === unit);
  const asked = wasAskedAboutMove(messages, d.conversationId, unit, option, c.suggestion.createdAt);
  const ask = async () => {
    setConfirmOpen(false);
    const text = await moveQuestionFor(d.conversationId, unit, guest);
    rememberMoveQuestion(d.conversationId, unit, text);
    updateCompose(d.conversationId, { text, editing: true, toTeam: false, draft: undefined });
    panel.setTab("chat");
  };
  // Before asking, asking is the page's filled button. Once asked, nothing is filled, whatever the
  // guest answered: the person reads the answer and decides. Moving comes first then.
  const Ask = primary && !asked ? PrimaryButton : QuietButton;
  const askButton = <Ask onClick={() => void ask()}>{asked ? `Ask ${guest} again` : `Ask ${guest} first`}</Ask>;
  const moveButton = (
    <QuietButton onClick={() => setConfirmOpen(true)} disabled={busy}>
      Move {guest} now
    </QuietButton>
  );
  // One key per guest's move: the "Move the guest" dialog uses the same, so one move is held once.
  const key = `move:${d.card.caseId}`;
  // Held by the console (the line above the panels): the buttons wait meanwhile.
  if (useMoneyHeld(key)) return <Box title={c.title} body={c.body} />;
  return (
    <Box title={c.title} body={c.body}>
      <Buttons>
        {asked ? moveButton : askButton}
        {asked ? askButton : moveButton}
        {dismiss}
      </Buttons>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="text-base">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-bold">
              Move {guest} to {unit}?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-base">
              {option ? `${option.address}. ` : ""}
              {guest}’s booking keeps its dates and price. {guest} gets the address and door code in the chat, and the case closes for them. The repair stays with the old apartment.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {!asked && (
              <QuietButton className="text-base" onClick={() => void ask()}>
                Ask {guest} first
              </QuietButton>
            )}
            <AlertDialogCancel className="h-11 rounded-xl px-5 text-base">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="h-11 rounded-xl px-5 text-base"
              disabled={busy}
              onClick={() => {
                setConfirmOpen(false);
                holdMoney({ key, label: `${guest} moves to ${unit}`, sendingLabel: `Moving ${guest} to ${unit}…`, failedLabel: `${guest} was not moved to ${unit}`, run: onConfirm });
              }}
            >
              Move {guest} now
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Box>
  );
}

/**
 * A job after the main one: its row opens to the same actions as the main job's (take it, a
 * time, an estimate, done), named in each dialog's title. Closed by default: a row is a title, one
 * sentence and one word until someone acts on it.
 */
function NextJob({ n, d, closed, onDialog }: { n: PanelCase["fix"]["next"][number]; d: PanelCase; closed: boolean; onDialog: (x: FixDialog) => void }) {
  const [open, setOpen] = useState(false);
  const cmd = useCaseCommand();
  const qc = useQueryClient();
  // "Mark as done" is held with an Undo, as on the main job: for the guest's job it asks the guest.
  const done = useHeldAction<string>();
  const offered = useRef(false);
  offered.current = (n.actions ?? []).includes("mark_fixed");
  const actions = (n.actions ?? []).filter((a) => a !== "assign");
  const guest = d.card.guestName ? firstName(d.card.guestName) : null;
  const canWait = !!guest && !n.guestFacing && !!d.fix.guestInHouse && !d.fix.guestWaitsFor;
  const canAct = !closed && (actions.length > 0 || canWait || !!n.onSite);
  const run = (a: FixAction) => {
    if (a === "set_eta") return onDialog({ kind: "eta", ticketId: n.ticketId });
    if (a === "take") return cmd.mutate({ kind: "assignee", ticketId: n.ticketId, body: { assigneeId: ME.id }, name: ME.name }, { onSuccess: () => toast.success("It is yours") });
    if (a === "mark_fixed")
      return done.hold(n.ticketId, ({ keepalive }) => markFixed(qc, n.ticketId, { keepalive }), {
        stillOffered: () => offered.current,
        dropped: "Not marked as done: the work changed meanwhile.",
        failed: { not: "The job was not marked as done.", unsure: "We could not confirm that the job was marked as done." },
        onDone: () => toast.success(n.guestFacing && guest ? `Marked as done. Fixie asks ${guest} to confirm.` : "Marked as done."),
      });
  };
  const title = (
    <>
      {n.title}
      {n.ticketKey && <span className="text-base text-muted-foreground"> · {n.ticketKey}</span>}
    </>
  );
  return (
    <div className="flex flex-col gap-1">
      <JobRow title={title} line={n.line} open={canAct ? open : undefined} onToggle={() => setOpen((o) => !o)} />
      {done.error(n.ticketId) && (
        <p role="alert" className="m-0 pt-2 text-base text-destructive">
          {done.error(n.ticketId)}
        </p>
      )}
      {done.isHeld(n.ticketId) ? (
        <p role="status" className="m-0 flex min-h-11 items-center gap-3 pt-3 text-base text-muted-foreground">
          Marked as done.
          <TextButton autoFocus onClick={done.undo}>
            Undo
          </TextButton>
        </p>
      ) : done.isSending(n.ticketId) ? (
        <p role="status" className="m-0 flex min-h-11 items-center pt-3 text-base text-muted-foreground">
          Marking as done…
        </p>
      ) : (
        open &&
        canAct && (
          <div className={STEP_ACTIONS}>
            {actions.map((a) => (
              <QuietButton key={a} size="sm" disabled={cmd.isPending} onClick={() => run(a)}>
                {a === "mark_fixed" ? "Mark as done" : ACTION_LABEL[a]}
              </QuietButton>
            ))}
            {/* An estimate belongs to work on site; one that exists is changed, never a second one asked. */}
            {n.onSite && (
              <QuietButton
                size="sm"
                onClick={() =>
                  onDialog(
                    n.estimateEur != null
                      ? { kind: "estimate", action: "change", ticketId: n.ticketId, unitCode: d.unitCode, current: { amountEur: n.estimateEur, note: null } }
                      : { kind: "estimate", action: "first", ticketId: n.ticketId, unitCode: d.unitCode },
                  )
                }
              >
                {n.estimateEur != null ? "Change the estimate" : "Estimate a cost"}
              </QuietButton>
            )}
            {visitableJob(d, n.ticketId) && <VisitButton job={visitableJob(d, n.ticketId)!} onDialog={onDialog} />}
            {canWait && <GuestWaitsButton ticketId={n.ticketId} guest={guest!} on />}
          </div>
        )
      )}
    </div>
  );
}

/**
 * Turns "<Guest> waits for this" on or off for a job after it was added, under the api's rule
 * (one job the guest waits for per case, while the guest is here); the toast says what it means.
 */
function GuestWaitsButton({ ticketId, guest, on }: { ticketId: string; guest: string; on: boolean }) {
  const cmd = useCaseCommand();
  return (
    <QuietTextButton
      disabled={cmd.isPending}
      onClick={() => cmd.mutate({ kind: "guest_facing", ticketId, body: { guestFacing: on } }, { onSuccess: () => toast.success(on ? waitsLine(guest) : notToldLine(guest)) })}
    >
      {on ? `${guest} waits for this` : `${guest} does not wait for this`}
    </QuietTextButton>
  );
}

/** `assign` is the "Who takes this?" card's job; on a step only "Take it" (me) remains. */
/** A job a technician comes for: open, of Property Management. */
function visitableJob(d: PanelCase, ticketId: string | null | undefined) {
  const j = ticketId ? d.group?.jobs?.find((x) => x.ticketId === ticketId) : undefined;
  return j && j.team === "property_management" && j.status !== "done" && j.status !== "cancelled" && j.status !== "in_progress" ? j : undefined;
}

function VisitButton({ job, onDialog }: { job: NonNullable<ReturnType<typeof visitableJob>>; onDialog: (x: FixDialog) => void }) {
  return (
    <QuietButton size="sm" onClick={() => onDialog({ kind: "visit", ticketId: job.ticketId })}>
      {job.visit ? "Change the visit" : "Book a visit"}
    </QuietButton>
  );
}

const ACTION_LABEL: Partial<Record<FixAction, string>> = { mark_fixed: "Mark as fixed", set_eta: "Change the time", take: "Take it" };
const DOT_TEXT: Record<Step["state"], string> = { done: "Done", now: "Now", stuck: "Stuck", todo: "To do" };

function StepRow({ s, d, last, onDialog }: { s: Step; d: PanelCase; last: boolean; onDialog: (x: FixDialog) => void }) {
  const cmd = useCaseCommand();
  const qc = useQueryClient();
  // "Mark as fixed" can close the case at once (a case without a guest): held with an Undo (lib/held.ts).
  const fix = useHeldAction<string>();
  const offered = useRef(false);
  offered.current = s.actions.includes("mark_fixed");
  const key = s.ticketId ?? "";
  const time = s.state === "done" ? (s.at ? clock(s.at) : "") : s.state === "todo" ? "" : (s.note ?? (s.at ? clock(s.at) : ""));
  // While "Who takes this?" is shown, taking the work is decided there, not on the step.
  const takenByCallout = d.fix.callouts.some((c) => c.kind === "unassigned" && c.ticketId === s.ticketId);
  const actions = s.actions.filter((a) => ACTION_LABEL[a] && !(a === "take" && takenByCallout));
  const visitJob = visitableJob(d, s.ticketId);
  const run = (a: FixAction) => {
    const ticketId = s.ticketId!;
    if (a === "set_eta") return onDialog({ kind: "eta", ticketId });
    if (a === "mark_fixed")
      return fix.hold(key, ({ keepalive }) => markFixed(qc, ticketId, { keepalive }), {
        stillOffered: () => offered.current,
        dropped: "Not marked as fixed: the work changed meanwhile.",
        failed: { not: "The job was not marked as fixed.", unsure: "We could not confirm that the job was marked as fixed." },
        onDone: () =>
          toast.success(
            d.card.origin === "team"
              ? "Marked as fixed. The case is closed."
              : // Fixie asks only about the job the guest waits for.
                d.fix.main?.ticketId === ticketId && !d.fix.main.guestFacing
                ? "Marked as done."
                : `Marked as fixed. Fixie asks ${d.card.guestName ? firstName(d.card.guestName) : "the guest"} to confirm.`,
          ),
      });
    cmd.mutate({ kind: "assignee", ticketId, body: { assigneeId: ME.id }, name: ME.name }, { onSuccess: () => toast.success("It is yours") });
  };
  return (
    <li className={stepRow(last)}>
      <StepMark state={s.state}>
        <span className="sr-only">{DOT_TEXT[s.state]}:</span>
      </StepMark>
      <div className={stepBody(last)}>
        <span className="flex flex-wrap items-baseline gap-x-3">
          <span className={stepLabel(s.state)}>{s.label}</span>
          {time && <span className={stepTime(s.state)}>{time}</span>}
          {s.stage === "assigned" && s.ticketKey && <span className="text-base text-muted-foreground">{s.ticketKey}</span>}
        </span>
        {s.detail && <span className="text-sm text-muted-foreground">{s.detail}</span>}
        {fix.error(key) && (
          <p role="alert" className="m-0 pt-2 text-base text-destructive">
            {fix.error(key)}
          </p>
        )}
        {fix.isHeld(key) ? (
          <p role="status" className="m-0 flex min-h-11 items-center gap-3 pt-3 text-base text-muted-foreground">
            Marked as fixed.
            {/* The clicked button is gone: focus goes to Undo, not to the page. */}
            <TextButton autoFocus onClick={fix.undo}>
              Undo
            </TextButton>
          </p>
        ) : fix.isSending(key) ? (
          <p role="status" className="m-0 flex min-h-11 items-center pt-3 text-base text-muted-foreground">
            Marking as fixed…
          </p>
        ) : s.ticketId && (actions.length > 0 || visitJob) && (
          <div className={STEP_ACTIONS}>
            {/* Every action of the step stays visible: the api's order puts the main one anywhere. */}
            {actions.map((a) => (
              <QuietButton key={a} size="sm" disabled={cmd.isPending} onClick={() => run(a)}>
                {ACTION_LABEL[a]}
              </QuietButton>
            ))}
            {visitJob && <VisitButton job={visitJob} onDialog={onDialog} />}
          </div>
        )}
      </div>
    </li>
  );
}
