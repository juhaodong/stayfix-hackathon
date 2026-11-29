import { createHash } from "node:crypto";
import { turnOptions } from "../agents/turn-options.js";
import { firstName } from "../domain/names.js";
import { languageNameOf } from "@stayfix/agents";
import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { conversationContext, intakeState } from "@stayfix/agents";
import type * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES, type CopilotSuggestion, type MoveQuestion } from "@stayfix/contracts";
import { getPlaybook } from "@stayfix/playbook";
import { z } from "zod";
import { AgentsService } from "../agents/agents.service.js";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { RelocationService } from "../domain/relocation.service.js";
import { doneInChat } from "../domain/routing.js";
import { HANDOVER_STEP, waitedForOf } from "../domain/tickets.service.js";
import { timeZoneOf } from "../domain/time.js";
import { withoutClockAsides } from "../dispatcher/reason.js";
import { RoomFactsService, type JobHistory } from "../read/room-facts.service.js";
import * as S from "../read/case-view/sentences.js";
import { moveQuestion, ROLE, rulesSuggestion } from "./rules.js";

const Refinement = z.object({
  suggestedReply: z.string().describe("The reply to send, in the guest's language, 1-4 short sentences"),
  english: z.string().optional().describe("Only when the reply is not in English: what it says in English, for the colleague"),
  watchOuts: z.array(z.string()).max(2).describe("Extra things the staff member should not miss, if any; one line each, under 15 words"),
});

/**
 * Layer 2. Rules first (always available), then the copilot agent refines the reply when a
 * model is configured. Suggestions are not stored; the last one per conversation is cached
 * until a new message arrives.
 */
@Injectable()
export class CopilotService {
  private readonly log = new Logger(CopilotService.name);
  /** Model refinements by conversation, reader and a hash of the prompt they answered (watch-outs aside); the rules part is recomputed every time. */
  private readonly refined = new Map<string, z.infer<typeof Refinement>>();

  constructor(
    private readonly rooms: RoomFactsService,
    private readonly workflow: CaseWorkflowService,
    private readonly agents: AgentsService,
    private readonly relocation: RelocationService,
  ) {}

  async suggest(conversationId: string, opts: { refresh?: boolean; rulesOnly?: boolean; reader?: { name: string } | null } = {}): Promise<CopilotSuggestion> {
    const detail = await this.rooms.of(conversationId);
    // The stay's latest move, asked for once: it tells the draft a move ended the case and where the guest's
    // words about this problem start.
    const move = await this.workflow.lastMove({ conversationId, reservationId: detail.view.guest.reservationId });
    if (detail.view.case) detail.view.case = { ...detail.view.case, wordsSince: await this.workflow.wordsSince(conversationId, detail.view.case.id, move?.at) };
    const ctx = await this.workflow.reservationContext(detail.view.guest.reservationId);
    const view = detail.view.case ? await this.workflow.guestCaseView(detail.view.case.id) : null;
    const stage = view?.stage ?? null;
    const open = detail.view.case && detail.view.case.status !== "resolved" && detail.view.case.status !== "closed";
    const relocation = open ? await this.relocation.options(detail.view.case!.id) : [];
    const drafted = rulesSuggestion(detail, ctx, stage, new Date(), relocation, opts.reader ?? null);
    // No draft that repeats what a rule just told the guest ("Are you inside now?" was posted
    // by Fixie; one click would send it twice).
    const rules = repeatsRuleLine(drafted.suggestedReply, detail.messages, new Date()) ? { ...drafted, suggestedReply: "" } : drafted;
    // What happened to the job the guest waits for: the facts and the guard read it.
    const waited = waitedForOf(detail.tickets);
    const history = waited && open ? await this.rooms.jobHistory(waited.id) : null;
    // The guest said it is not fixed after it was marked done: the draft says what happened and only
    // what is true about who goes back: "I've asked …" only once "Ask Tom" was sent.
    const base = waited && history?.notFixedAt && waited.status === "todo" && !history.accepted ? { ...rules, suggestedReply: notFixedDraft(waited.team, { backWithSame: history.backWithSame, assigned: !!waited.assignee, asked: !!history.askedAgainAt }) } : rules;
    const notes = await this.blockNotes(detail);
    // The case ended by a move: the facts say so, so no draft reads it as fixed.
    const moved = stage === "moved" ? move : null;
    // The model's prompt is built first: the cache is keyed on everything the model is given (the
    // transcript, the facts, the draft, the next step), so a fact that changes asks it again,
    // except the watch-outs already noted: some follow the clock ("waiting 5 min", "arrives in 20 h",
    // the local time at night) and they are merged in fresh on a hit anyway.
    // Fixie's updates about the work are in the transcript, marked, so the reply does not
    // repeat them; they are left out of the cache key: an update is no reason for a new draft (the
    // fact behind it is in the facts already).
    const said = (m: (typeof detail.messages)[number]) =>
      m.kind === "update" ? `update to the guest (${m.role === "staff" ? `${m.author?.name ?? "a colleague"}, a fact about the work` : "Fixie, automatic"}): ${m.text}` : `${m.role}: ${m.text}${m.attachments.length ? ` [sent ${m.attachments.length} photo(s)]` : ""}`;
    const visible = detail.messages.filter((m) => m.audience === "everyone");
    const transcript = visible.map(said).join("\n");
    const keyTranscript = visible.filter((m) => m.kind !== "update").map(said).join("\n");
    const rest = `${copilotFacts(detail, ctx.unit.city, view?.openedAt, new Date(), notes, moved, history)}\n\nPlaybook-based draft reply (may be empty):\n${base.suggestedReply || "(none)"}\n\nNext step: ${base.nextStep.label} (${base.nextStep.why})`;
    const facts = `Conversation so far:\n${transcript}\n\n${rest}`;
    // The language the guest writes, not their profile's: the colleague sends what they can read in English beside it.
    const lang = detail.view.guest.language;
    const ask = `Write the colleague's reply to this guest in ${languageNameOf(lang)}, the language the guest writes${lang === "en" ? "" : ", and put what it says in English in the english field"}. Answer the guest's last message first. Never ask what the guest already answered. State only what the facts the reply may use hold: who has the work and whether they accepted it, a time only if one is set, work only if it is listed there. Promise a backup, a replacement, compensation or a refund, a visit, or a time only when the facts list it; anything else the guest asks for, the colleague will look into, never that it is arranged. A blocked job has no time; when an internal note quotes what a colleague wrote on blocking it, the reply may tell the guest what that note clearly says about when the work goes on, in the note's own terms ("the part is expected tomorrow morning"), as something expected, not promised, and nothing about costs, owners or suppliers; when the note says nothing about time, there is no time yet. Name roles (a technician), never a team and never a colleague's name other than the writer's own, never an apartment code or a ticket key, and never mention the internal jobs. Never repeat the colleague's previous message: say what is new, or that there is nothing new yet. Never repeat what an update to the guest already told them. Times are the apartment's local time as written in the facts. Add at most 2 watch-outs, one short line each, only if they're new and actionable.`;
    const content = `${facts}\nAlready noted: ${base.watchOuts.join(" | ") || "nothing"}\n\n${ask}`;
    // One refinement per conversation and reader: two colleagues in the same room don't evict each other.
    const slot = `${conversationId}|${opts.reader?.name ?? ""}|`;
    const key = `${slot}${createHash("sha256").update(`Conversation so far:\n${keyTranscript}\n\n${rest}\n\n${ask}`).digest("hex")}`;
    const hit = opts.refresh ? undefined : this.refined.get(key);
    const inEnglish = (r: z.infer<typeof Refinement>) => (lang !== "en" && r.english?.trim() ? { suggestedReplyEnglish: r.english.trim() } : {});
    if (hit) return guarded({ ...base, suggestedReply: hit.suggestedReply, ...inEnglish(hit), replyLanguage: lang, watchOuts: mergeWatchOuts(base.watchOuts, hit.watchOuts), source: "model" }, history, { ...base, source: "rules" });
    // The quick answer while the model writes: the console shows "Fixie is writing" instead of this
    // rules draft, which answers the facts, not the guest's words.
    if (opts.rulesOnly) return { ...base, source: "rules", refining: this.agents.hasModel };

    let suggestion: CopilotSuggestion = { ...base, source: "rules" };
    if (this.agents.hasModel && !opts.rulesOnly) {
      try {
        const out = await this.agents.mastra.getAgent("copilot").generate([{ role: "user", content }], {
          structuredOutput: { schema: Refinement },
          ...turnOptions(),
          requestContext: conversationContext({ conversationId, reservationId: detail.view.guest.reservationId }),
          abortSignal: AbortSignal.timeout(20_000),
        });
        const parsed = Refinement.parse(out.object);
        // The watch-outs are team-only model text: no aside about its own clock.
        const refined = { ...parsed, watchOuts: parsed.watchOuts.map((w) => withoutClockAsides(w, { now: new Date(), timeZone: timeZoneOf(ctx.unit.city) }).trim()).filter((w) => /[\p{L}\p{N}]/u.test(w)) };
        // Only the newest per slot: an older one can never be served again.
        for (const k of this.refined.keys()) if (k.startsWith(slot)) this.refined.delete(k);
        this.refined.set(key, refined);
        suggestion = guarded({ ...base, suggestedReply: refined.suggestedReply, ...inEnglish(refined), replyLanguage: lang, watchOuts: mergeWatchOuts(base.watchOuts, refined.watchOuts), source: "model" }, history, { ...base, source: "rules" });
        if (suggestion.source === "rules") this.log.warn(`copilot draft replaced by the rules' draft for ${conversationId}: it contradicts what holds now for the job, or could not be checked`);
      } catch (err) {
        this.log.warn(`copilot model failed for ${conversationId}, using rules: ${String(err).slice(0, 200)}`);
      }
    }
    return suggestion;
  }

  /** What a person wrote when they blocked the guest's work, by ticket: an internal note for the model. */
  private async blockNotes(d: C.ConversationDetail): Promise<Map<string, { text: string; by: string }>> {
    const out = new Map<string, { text: string; by: string }>();
    for (const t of d.tickets.filter((t) => t.status === "blocked" && t.guestFacing)) {
      const words = await this.rooms.blockedWords(t.id);
      if (words) out.set(t.id, words);
    }
    return out;
  }

  /** The question for "Ask the guest first" on a move suggestion: why, where, how big. */
  async moveQuestion(conversationId: string, unitId: string, now = new Date()): Promise<MoveQuestion> {
    const d = await this.rooms.of(conversationId);
    const c = d.view.case;
    const options = c ? await this.relocation.options(c.id, now) : [];
    const option = options.find((o) => o.unitId === unitId || o.code === unitId);
    if (!c || !option) throw new NotFoundException("That apartment isn't free for this guest");
    return {
      text: moveQuestion({
        guest: d.view.guest.name.split(" ")[0]!,
        option,
        tickets: d.tickets.filter((t) => OPEN_TICKET_STATUSES.includes(t.status) && t.playbookStep !== HANDOVER_STEP),
        appliance: getPlaybook(c.playbookId)?.selfServe?.appliance ?? null,
        now,
        tz: timeZoneOf(d.view.unit.city),
      }),
    };
  }
}

/** The rules' watch-outs, then the model's, without exact repeats (case-insensitive). */
export function mergeWatchOuts(rules: string[], model: string[]): string[] {
  const seen = new Set<string>();
  return [...rules, ...model].filter((w) => {
    const k = w.trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * The facts of the case the copilot may state, as plain lines: the guest's last message (answer it
 * first), the intake questions of this case (never ask again), and the guest-facing jobs by role
 * ("a technician", never a team's name) with who has them, whether they accepted and the time if one
 * is set, with its day. Jobs the guest does not see are listed apart, never to be mentioned.
 */
export function copilotFacts(
  d: C.ConversationDetail,
  city: string,
  openedAt?: string | null,
  now = new Date(),
  /** What a person wrote when they blocked a guest-facing job, by ticket id (internal). */
  blockNotes: Map<string, { text: string; by: string }> = new Map(),
  /** The guest's latest move, when the case ended by it. */
  moved: { at: Date; from: string; to: string } | null = null,
  /** What happened to the job the guest waits for: accepted, the time, done, the guest's "not fixed". */
  history: JobHistory | null = null,
): string {
  const tz = timeZoneOf(city);
  const time = (iso: string) => {
    const at = new Date(iso);
    return S.dayOffset(at, now, tz) === 0 ? `today at ${S.clock(at, tz)}` : S.when(at, now, tz);
  };
  const last = [...d.messages].reverse().find((m) => m.role === "guest" && m.audience === "everyone");
  const playbook = d.view.case ? getPlaybook(d.view.case.playbookId) : undefined;
  const intake = playbook ? intakeState(playbook, d.messages, openedAt).filter((q) => q.asked) : [];
  const open = d.tickets.filter((t) => OPEN_TICKET_STATUSES.includes(t.status) && t.playbookStep !== HANDOVER_STEP);
  const progress = (t: C.JobView) => (t.status === "todo" ? "not accepted yet" : t.status === "blocked" ? "blocked" : t.status === "done" ? "marked done" : "accepted");
  // For the guest's work, the role (never a first name: the reply says "the technician").
  const stateFacing = (t: C.JobView) => (t.assignee ? `someone has it, ${progress(t)}` : "nobody has it yet");
  const state = (t: C.JobView) => (t.assignee ? `${firstName(t.assignee)} has it, ${progress(t)}` : "nobody has it yet");
  // A blocked job has no time: its old arrival time is gone, and nobody's words are read as one.
  // A passed time is said as past.
  const eta = (t: C.JobView) => (t.eta && t.status !== "blocked" ? (Date.parse(t.eta) > now.getTime() ? `, expected ${time(t.eta)}` : `, was expected ${time(t.eta)} (that time has passed)`) : ", no time set");
  // The one job the guest waits for (`waitedForOf`); any other is internal here.
  // Open or marked done (the guest is asked about it): a done job is still the guest's work.
  const waited = waitedForOf(d.tickets);
  const waitedId = waited?.id;
  const facing = waited && waited.playbookStep !== HANDOVER_STEP && (OPEN_TICKET_STATUSES.includes(waited.status) || waited.status === "done") ? [waited] : [];
  const notes = facing.flatMap((t) => (blockNotes.has(t.id) ? [[t, blockNotes.get(t.id)!] as const] : []));
  const internal = open.filter((t) => t.id !== waitedId);
  return [
    `Facts of the case (what the reply may use):`,
    `- The guest's last message: ${last ? `“${last.text}”` : "none"}`,
    ...(moved ? [`- The case ended with a move, not a fix: the guest was moved from ${moved.from} to ${moved.to} ${time(moved.at.toISOString())} and lives there now; the repair of ${moved.from} goes on without them (never say it is fixed or sorted).`] : []),
    `- Questions already asked: ${intake.length ? intake.map((q) => `“${q.question}” → ${q.answer ? `answered: “${q.answer}”` : "asked, not answered yet"}`).join("; ") : "none"}`,
    `- Work for the guest: ${facing.length ? "" : "none (do not say anyone is coming)"}`,
    ...facing.map((t) => `  - ${doneInChat(t) ? "done in the chat, nobody is sent" : ROLE[t.team] ?? "a colleague"}: ${stateFacing(t)}${t.status === "done" ? "" : eta(t)}`),
    ...(facing.length && history ? [`  - What happened to it: ${historyLine(history, time)}`] : []),
    ...(internal.length || notes.length
      ? [
          ``,
          `Internal, never mention to the guest:`,
          ...internal.map((t) => `- “${t.title}” (${t.owner?.name ?? t.team}): ${state(t)}${eta(t)}`),
          ...notes.map(([t, n]) => `- ${n.by} wrote when blocking the guest's ${doneInChat(t) ? "chat job" : `work (${ROLE[t.team] ?? "a colleague"})`}: “${n.text}”`),
        ]
      : []),
  ].join("\n");
}

/**
 * What holds now for the job the guest waits for, in one line for the model: who has it and
 * whether they accepted it, the time that stands, on hold, done, and after "not fixed" whether the
 * person who did it was asked again. Read since the job was last reopened, so no older story.
 */
export function historyLine(h: JobHistory, time: (iso: string) => string): string {
  // No name: the reply names roles, never a colleague (the facts' "someone has it").
  const who = h.assignee ? `someone has it, ${h.accepted ? `accepted ${time(h.acceptedAt!.toISOString())}` : "not accepted"}` : "nobody has it";
  const parts = [
    h.notFixedAt ? `marked done before; the guest said it is not fixed (${time(h.notFixedAt.toISOString())}) and it was reopened` : null,
    who,
    h.eta ? `the time that stands: ${time(h.eta.toISOString())}` : h.etaWithdrawn ? "a time given earlier no longer holds; no time now" : "no time given",
    h.onHold ? "on hold" : null,
    h.doneAt && h.status === "done" ? `marked done ${time(h.doneAt.toISOString())}` : null,
    h.notFixedAt && !h.accepted ? (h.askedAgainAt ? `the team asked the person who did it to look again (${time(h.askedAgainAt.toISOString())})` : "nobody has asked the person who did it to look again yet") : null,
  ].filter(Boolean);
  return `${parts.join("; ")}.`;
}

/**
 * The draft after the guest said it is not fixed: what happened, and only what is true about
 * who goes back. "I've asked the same technician to come back." once "Ask Tom" was sent; before that
 * it is back with them (the reopen did that) and asking is the colleague's own act (the Fix tab's
 * "Ask Tom"), never a promise in the draft. Nothing about who came: work done from the office or in
 * the chat had nobody come.
 */
export function notFixedDraft(team: string, at: { backWithSame: boolean; assigned: boolean; asked: boolean }): string {
  const start = "They told us it was done, and it is still not right for you.";
  if (team === "guest_communication") return `${start} ${at.backWithSame ? "It is back with the colleague who looked at it. They will answer you here." : "A colleague will look at it again."}`;
  const role = (ROLE[team] ?? "a colleague").replace(/^an? /, "");
  if (at.backWithSame && at.asked) return `${start} I've asked the ${role} who worked on it to look at it again.`;
  if (at.backWithSame) return `${start} It is back with the ${role} who worked on it.`;
  return at.assigned ? `${start} Another ${role} has it now.` : `${start} It is back with the team.`;
}

/** The draft is what a rule line said to the guest in the last 15 minutes. */
export function repeatsRuleLine(draft: string, messages: readonly (Pick<C.Message, "role" | "audience" | "kind" | "text" | "createdAt"> & { ruleLine?: boolean })[], now: Date): boolean {
  if (!draft.trim()) return false;
  const since = now.getTime() - 15 * 60_000;
  return messages.some((m) => m.audience === "everyone" && (m.role === "agent" || m.role === "system") && (m.kind === "update" || m.ruleLine) && new Date(m.createdAt).getTime() >= since && m.text.trim() === draft.trim());
}

/** Says nobody accepted / confirmed / took the job: untrue once someone accepted it or it was marked done. */
const NOBODY_ON_IT = /\b(nobody|no one|no-one)\b[^.!?]{0,40}\b(confirmed|accepted|assigned|taken|took|booked)\b|\bnot (been )?(confirmed|accepted|assigned) (yet|so far)\b/i;
/** Says there is no time: untrue once a time was given (and not taken back). */
const NO_TIME = /\bcan(?:'|no)t give you a time\b|\b(do not|don't) have a time\b|\bno time (yet|so far)\b/i;

/**
 * A draft is checked against what holds now for the job the guest waits for: "nobody has
 * accepted / confirmed it" is false while someone has accepted it (or it is marked done); "I can't
 * give you a time" is false while a time stands. A draft that says otherwise, or that cannot be
 * checked (written in the guest's language without its English), is not shown: the rules' draft,
 * which is true, takes its place, never nothing.
 */
export function guarded(s: CopilotSuggestion, h: JobHistory | null, rules: CopilotSuggestion): CopilotSuggestion {
  if (!s.suggestedReply) return s;
  const english = s.replyLanguage && s.replyLanguage !== "en" ? s.suggestedReplyEnglish : s.suggestedReply;
  if (!english) return { ...rules, watchOuts: s.watchOuts, source: "rules" };
  if (!h) return s;
  const onIt = h.accepted || h.status === "done";
  const timed = !!h.eta;
  if ((onIt && NOBODY_ON_IT.test(english)) || (timed && NO_TIME.test(english))) return { ...rules, watchOuts: s.watchOuts, source: "rules" };
  return s;
}
