import type { ConversationDetail, CopilotAction, CopilotSuggestion, GuestStage, RelocationOption, ReservationContext, JobView } from "@stayfix/contracts";
import { guestWordsForCase, languageNameOf } from "@stayfix/agents";
import { fill, genericGuestComms, playbookFor, selfHelpSkipped } from "@stayfix/playbook";
import { doneInChat } from "../domain/routing.js";
import { etaMissed, waitedForOf } from "../domain/tickets.service.js";
import { clockTime, timeZoneOf } from "../domain/time.js";
import * as S from "../read/case-view/sentences.js";

const HOUR = 3_600_000;

/**
 * The copilot without a model: every line comes from the playbook and the facts, so it works
 * with no API key and is easy to trust. The model (when there is one) only refines the reply.
 */
export function rulesSuggestion(
  d: ConversationDetail,
  ctx: ReservationContext,
  stage: GuestStage | null,
  now = new Date(),
  relocation: RelocationOption[] = [],
  /** The colleague the draft is for (the console's viewer), else whoever answers the guest. */
  reader: { name: string } | null = null,
): Omit<CopilotSuggestion, "source"> {
  const { view } = d;
  const first = view.guest.name.split(" ")[0]!;
  const tz = timeZoneOf(ctx.unit.city);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: tz }).format(now));
  const night = hour >= 22 || hour < 7;
  const localTime = (iso: string) => clockTime(new Date(iso), tz);
  const lastVisible = [...d.messages].reverse().find((m) => m.audience === "everyone" && m.role !== "system") ?? null;

  const watchOuts: string[] = [];
  const actions: CopilotAction[] = [];
  let suggestedReply: string;
  let nextStep: CopilotSuggestion["nextStep"];

  const c = view.case;
  const playbook = c ? playbookFor(c.playbookId) : null;
  const vars = { unit: { code: ctx.unit.idReference, name: ctx.unit.name }, guest: { name: first }, case: { summary: c?.summary ?? "" } };
  // The job the guest waits for (one definition, `waitedForOf`), while it is open.
  const waited = waitedForOf(d.tickets);
  const visit: JobView | undefined = waited && !["done", "cancelled"].includes(waited.status) ? waited : undefined;

  if (!c) {
    suggestedReply = `Hi ${first}, sorry to hear something's not right. Could you tell me what's happening?`;
    nextStep = { label: "Find out what's wrong", why: "There's no case yet in this conversation." };
  } else if ((c.status === "resolved" || c.status === "closed") && stage === "moved") {
    // Over by a move, not by a fix: the repair goes on in the old apartment without the guest.
    suggestedReply = `Hi ${first}, I hope you're settling in well in the new apartment. If anything there isn't right, just write here.`;
    nextStep = { label: "Nothing open", why: "The guest was moved to another apartment; the repair of the old one goes on without them." };
    if (view.mode !== "agent") actions.push({ kind: "hand_back", label: "Hand back to the AI" });
  } else if (c.status === "resolved" || c.status === "closed") {
    suggestedReply = `Glad it's sorted, ${first}. Anything else we can do for you?`;
    nextStep = { label: "Nothing open", why: "The case is resolved." };
    if (view.mode !== "agent") actions.push({ kind: "hand_back", label: "Hand back to the AI" });
  } else if (stage === "confirm") {
    suggestedReply = c.guestStatus ?? `Is everything working again, ${first}?`;
    nextStep = { label: `Confirm with ${first} that it's fixed`, why: "The team marked the work done and we asked the guest." };
    actions.push({ kind: "resolve", label: "Mark as fixed" });
  } else if (c.status === "escalated" || c.status === "in_progress") {
    // The colleague's own words, from the facts as they are now; never Fixie's last message again.
    suggestedReply = colleagueReply(
      d,
      first,
      reader ?? (view.assigneeName ? { name: view.assigneeName } : null),
      visit,
      playbook?.selfServe?.appliance ?? null,
      localTime,
      playbook?.guestComms.etaSet ?? null,
      now,
    );
    if (visit?.eta) {
      // Guest-communication work is done in the chat: nobody is coming.
      const by = visit.owner?.name ?? visit.team;
      // A passed time is said as past: nobody "is coming around" a time that has gone.
      const passed = Date.parse(visit.eta) <= now.getTime();
      nextStep = passed
        ? { label: `Ask ${by} for a new time`, why: doneInChat(visit) ? `${by} expected to be done by ${localTime(visit.eta)} (${visit.key}); that time has passed.` : `${by} was expected around ${localTime(visit.eta)} (${visit.key}); that time has passed.` }
        : { label: `Keep ${first} posted`, why: doneInChat(visit) ? `${by} expects to be done by ${localTime(visit.eta)} (${visit.key}).` : `${by} is coming around ${localTime(visit.eta)} (${visit.key}).` };
    } else if (visit) {
      // The copilot's reader is guest comms; a guest comms ticket (or one they own) is theirs to act on, not to chase.
      const ours = doneInChat(visit) || (!!view.assigneeName && visit.assignee === view.assigneeName);
      const chase = visit.status === "todo" ? "accept it and give an ETA" : "give an ETA";
      nextStep = ours
        ? { label: `Set an ETA on ${visit.key} and tell ${first}`, why: `${visit.key} is on your desk with no ETA; the guest is waiting on it.` }
        : { label: `Chase ${visit.owner?.name ?? visit.team} to ${chase}`, why: `${visit.key} is ${visit.status.replace("_", " ")} with no ETA; the guest is waiting on it.` };
      // No "Raise … to P1": nobody sees priorities on the board, and the SLA sweep raises them by rule.
    } else {
      nextStep = { label: "Make sure someone owns this", why: "The case is escalated but no team ticket is open for the guest." };
    }
  } else {
    // triage / self-serve: walk the guest through the apartment's own steps.
    const appliance = playbook?.selfServe?.appliance ? ctx.unit.appliances.find((a) => a.kind === playbook.selfServe?.appliance) : undefined;
    const own = appliance?.selfHelpSteps.length ? appliance.selfHelpSteps : (playbook?.selfServe?.fallbackSteps ?? []);
    // A published change that skips the steps for what the guest said is followed here too.
    const skipped = playbook ? selfHelpSkipped(playbook, guestWordsForCase({ wordsSince: c?.wordsSince ?? null }, d.messages), own) : null;
    const steps = skipped ? [] : own;
    if (steps.length) {
      const intro = playbook?.guestComms.selfServeIntro ? `${fill(playbook.guestComms.selfServeIntro, vars)} ` : "";
      suggestedReply = `${intro}${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;
      nextStep = { label: `Walk ${first} through the ${appliance?.kind ?? "self-serve"} steps`, why: `From the ${playbook!.title} playbook${appliance?.model ? ` and the ${appliance.model} in this apartment` : ""}.` };
    } else {
      const ask = playbook?.intake.find((q) => q.required);
      suggestedReply = ask ? ask.question : `Thanks ${first}. Let me check this for you.`;
      nextStep = skipped ? { label: "Escalate now", why: skipped.line } : { label: "Ask the intake questions", why: `${playbook?.title ?? "This case"} needs these before acting.` };
    }
    actions.push({ kind: "escalate", label: `Escalate now${playbook ? ` (${playbook.tickets.filter((t) => !t.when).map((t) => t.team.replace("_", " ")).join(", ")})` : ""}` });
  }

  // The fix won't come in time (blocked, waiting for the owner, or after checkout): offer a move.
  const checkOut = Date.parse(ctx.reservation.checkOutAt);
  const stuck = visit && (visit.status === "blocked" || visit.ownerApproval?.status === "pending" || (visit.eta && Date.parse(visit.eta) > checkOut));
  const best = relocation.find((o) => o.openIssues === 0);
  if (c && stuck && best && c.status !== "resolved" && c.status !== "closed") {
    actions.push({ kind: "relocate", label: `Move ${first} to ${best.code}`, unitId: best.unitId, unitCode: best.code });
    watchOuts.unshift(`${visit!.key} won't be fixed in time. ${best.code} (${best.bedrooms}-bedroom, ${best.address}) is free for the rest of the stay.`);
  }
  if (visit?.ownerApproval?.status === "pending") watchOuts.unshift(`${visit.key} is waiting for the owner to approve €${visit.ownerApproval.amountEur}.`);

  // Things not to miss.
  if (view.waitingSince) {
    const min = Math.round((now.getTime() - Date.parse(view.waitingSince)) / 60_000);
    if (min >= 3) watchOuts.push(`${first} has been waiting ${min} min for an answer.`);
  }
  if (ctx.nextArrival) {
    const inH = (Date.parse(ctx.nextArrival.checkInAt) - now.getTime()) / HOUR;
    if (inH > 0 && inH <= 48) watchOuts.push(`Next guest arrives in ${Math.round(inH)} h (${ctx.nextArrival.externalId}). It has to be fixed before then.`);
  }
  const caseTicketIds = new Set(d.tickets.map((t) => t.id));
  for (const t of ctx.openTickets.filter((t) => !caseTicketIds.has(t.id)).slice(0, 2)) watchOuts.push(`Also open here: ${t.key} ${t.title}.`);
  if (night) watchOuts.push(`It's ${ctx.localTime} at the apartment.`);
  if (view.guest.language !== "en") watchOuts.push(`${first} writes in ${languageNameOf(view.guest.language)}: reply in that language.`);
  for (const tip of playbook?.staffTips ?? []) watchOuts.push(tip);

  return {
    conversationId: view.conversationId,
    basedOnMessageId: lastVisible?.id ?? null,
    suggestedReply,
    nextStep,
    watchOuts,
    actions,
  };
}

/** Who does the work, for a guest: a role. */
export const ROLE: Record<string, string> = { property_management: "a technician", cleaning: "a cleaner", guest_communication: "a colleague", guest_experience: "a colleague", central_ops: "a colleague", finops: "a colleague" };

/** What a guest would call an appliance kind. */
const APPLIANCE_WORDS: Record<string, string> = {
  smart_lock: "door lock",
  boiler: "boiler",
  router: "Wi-Fi router",
  dishwasher: "dishwasher",
  washing_machine: "washing machine",
  heating: "heating",
  hob: "hob",
  oven: "oven",
  fridge: "fridge",
};

/** "The technician", "The cleaner", "Our colleague": who does the work, said to a guest (never a first name). */
export function roleSubject(team: string): string {
  const role = ROLE[team] ?? "a colleague";
  return role === "a colleague" ? "Our colleague" : `The ${role.replace(/^an? /, "")}`;
}

/**
 * What a colleague says to the guest when they step in: who they are (the first time), who has the
 * work (by role: "The technician has the boiler", never another colleague's first name) and when; a
 * time that is set on work done in the chat is said with the playbook's own line ("We expect it back
 * by 19:15."). Empty when it would repeat what a colleague last told the guest.
 */
export function colleagueReply(
  d: ConversationDetail,
  guest: string,
  reader: { name: string } | null,
  visit: JobView | undefined,
  appliance: string | null,
  localTime: (iso: string) => string,
  /** The playbook's `guestComms.etaSet` ("We expect it back by {eta}."). */
  etaSet: string | null = null,
  now = new Date(),
): string {
  const me = reader?.name.split(" ")[0] ?? null;
  const byMe = (name: string | undefined | null) => !!reader && !!name && (name === reader.name || name.split(" ")[0] === me);
  const introduced = !!reader && d.messages.some((m) => m.role === "staff" && m.audience === "everyone" && byMe(m.author?.name));
  const hello = me && !introduced ? `Hi ${guest}, I'm ${me}. ` : "";
  const thing = appliance ? `the ${APPLIANCE_WORDS[appliance] ?? appliance.replace(/_/g, " ")}` : "your request";
  const assignee = visit?.assignee ?? null;
  const someoneElse = !!assignee && !byMe(assignee);
  const mine = !!assignee && byMe(assignee);
  const who = visit ? roleSubject(visit.team) : "Our colleague";
  // A time that has passed is not said.
  const at = visit?.eta && visit.status !== "blocked" && Date.parse(visit.eta) > now.getTime() ? localTime(visit.eta) : null;
  const etaLine = at ? (etaSet ? fill(etaSet, { eta: at }) : null) : null;
  let work: string;
  if (!visit) work = "I'm looking into this now and will write again here shortly.";
  // Guest-communication work is done in the chat: nobody is sent, whoever has it. A time
  // that is set is the news: the playbook's line, not "I'm looking into this" again.
  else if (doneInChat(visit))
    work = at
      ? `${someoneElse ? "A colleague from our team is looking into this. " : ""}${etaLine ?? `We expect it to be sorted by ${at}.`}`
      : someoneElse
        ? "A colleague from our team is looking into this and will write here shortly."
        : "I'm looking into this now and will write again here shortly.";
  // Blocked: no arrival time, and no promise of one: on hold, longer than planned.
  else if (visit.status === "blocked")
    work = someoneElse
      ? `${who} has ${thing}. It is on hold and will take longer than planned. I'll write to you here when I know more.`
      : `${thing[0]!.toUpperCase()}${thing.slice(1)} is on hold and will take longer than planned. I'll write to you here when I know more.`;
  // The time given has passed and nobody has started, as the sweep marked it: the
  // guest's own line, never before it; no new time, nobody blamed. Nobody to name: no "them".
  else if (!mine && etaMissed(visit))
    work = visit.assignee ? `${who} is running late. We're checking with them and will write to you here.` : genericGuestComms.etaMissedNoRole;
  else if (mine) work = at ? `I'll be with you around ${at}.` : `I'm on ${thing} now and will write again here shortly.`;
  else if (assignee && at) work = `${who} has ${thing} and will be there around ${at}.`;
  // Assigned is not accepted: nothing is said as settled until they accept (or set a time).
  else if (assignee && visit.status === "todo") work = `We have given it to ${ROLE[visit.team] ?? "a colleague"}; I'll tell you here when they are on their way.`;
  else if (assignee) work = `${who} has ${thing}. We'll tell you when they are on the way.`;
  else work = `I've asked our team to send someone for ${thing}, and I'll tell you here as soon as someone has it.`;
  // Nothing new since a colleague last wrote to the guest: no draft (the rules cannot answer a
  // question; the colleague writes). The reader's own last message, and the last one any colleague
  // sent: a draft never repeats either word for word. A fact that changed makes a new work
  // sentence, and a draft.
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const staff = [...d.messages].reverse().filter((m) => m.role === "staff" && m.audience === "everyone");
  const previous = [staff.find((m) => !reader || byMe(m.author?.name)), staff[0]].filter((m): m is NonNullable<typeof m> => !!m);
  if (previous.some((m) => norm(m.text).includes(norm(work)))) return "";
  return `${hello}${work}`;
}

/** The guest's repair among a case's open tickets: guest-facing work that is not done in the chat, else any guest-facing job. */
export function repairOf(tickets: JobView[]): JobView | undefined {
  const open = tickets.filter((t) => t.guestFacing && !["done", "cancelled"].includes(t.status));
  return open.find((t) => !doneInChat(t)) ?? open[0];
}

/**
 * The question that asks the guest whether they want to move (the move suggestion's "Ask … first"),
 * from facts only: why (the repair takes longer than planned when it is blocked or past its
 * due time, else it is not fixed yet; a time only from the ticket's own arrival time, in the future,
 * on a ticket that is not blocked), the apartment by its name and address, its bedrooms and how
 * many it sleeps, and that everything else stays the same. Never an apartment code or a ticket key:
 * the guest knows neither. Never a time read from anyone's words.
 */
export function moveQuestion(o: {
  guest: string;
  option: Pick<RelocationOption, "name" | "address" | "bedrooms" | "maxGuests" | "sameBuilding">;
  /** The case's tickets; the repair is picked from them (`repairOf`). */
  tickets: JobView[];
  appliance: string | null;
  now: Date;
  tz: string;
}): string {
  const thing = o.appliance ? `the ${APPLIANCE_WORDS[o.appliance] ?? o.appliance.replace(/_/g, " ")}` : null;
  const work = thing ? `the repair of ${thing}` : "the work";
  const v = repairOf(o.tickets);
  const late = !!v && (v.status === "blocked" || (!!v.dueAt && Date.parse(v.dueAt) < o.now.getTime()));
  const eta = v?.eta && v.status !== "blocked" && Date.parse(v.eta) > o.now.getTime() ? new Date(v.eta) : null;
  const state = late ? "takes longer than planned" : "is not fixed yet";
  const why = !v
    ? `we are still working on ${thing ?? "it"}.`
    : eta
      ? `${work} ${state}: ${doneInChat(v) ? "we expect it to be sorted" : `${ROLE[v.team] ?? "a colleague"} is expected`} ${S.when(eta, o.now, o.tz)}.`
      : // No time on the job: say only what is known (a technician may have given one in their own
        // words, which are never read for a time), never that there is none.
        v.status === "blocked"
        ? `${work} is on hold and will take longer than planned.`
        : `${work} ${state}.`;
  const where = `${o.option.name}, ${o.option.address}${o.option.sameBuilding ? " (in the same building)" : ""}`;
  const size = `${o.option.bedrooms} bedroom${o.option.bedrooms === 1 ? "" : "s"}, sleeps up to ${o.option.maxGuests}`;
  return `Hi ${o.guest}, ${why} We can move you tonight to ${where}: ${size}, free for the rest of your stay. Everything else about your booking stays the same. Shall we?`;
}
