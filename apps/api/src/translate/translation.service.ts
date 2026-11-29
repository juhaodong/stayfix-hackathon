import { createHash } from "node:crypto";
import { turnOptions } from "../agents/turn-options.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { fixedSentenceForms, languageNameOf } from "@stayfix/agents";
import { AgentsService } from "../agents/agents.service.js";
import { TranslationSchema } from "../entities/index.js";
import { env } from "../env.js";

/**
 * Bump to translate every fixed sentence again (a bad translation can be corrected). v5: a
 * fixed sentence names an unnamed person from us as "someone from our team" and agrees with nobody's
 * gender, from the forms of its target language sent with it. A hand translation (`pnpm translations
 * set`) is carried over to the new version.
 */
export const CACHE_VERSION = "v5";
/**
 * How long a rule line may wait for its translation: it answers nothing the guest just typed,
 * so it may wait longer than a reply would; after that English goes out and stays.
 */
export const DELIVERY_TIMEOUT_MS = 6_000;
/** A colleague's English is made in the background: it may take longer. */
const BACKGROUND_TIMEOUT_MS = 15_000;
/** A failed translation (the provider, a timeout) is not asked again for this long. A refusal is kept in the table. */
const FAILURE_MEMORY_MS = 10 * 60_000;
/** Fixed sentences kept in memory (the table keeps them all). */
const MEMO_MAX = 500;
/** After a wait ran out (the model is slow or hangs), nobody waits for this long; translations still run in the background. */
export const SLOW_PAUSE_MS = 20_000;

const CJK = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Hangul}]/u;
const SCRIPT: Record<string, RegExp> = { ja: /[\p{Script=Hiragana}\p{Script=Katakana}]/u, ko: /\p{Script=Hangul}/u, ru: /[Ѐ-ӿ]/ };
const digitRuns = (s: string): string[] => [...new Set(s.match(/\d+/g) ?? [])];
const words = (s: string) => (s.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((w) => w !== "a");
/** Most of the result's words (three or more of them) are the source's own. */
function untranslated(source: string, result: string): boolean {
  const out = words(result);
  if (out.length < 3) return result.trim() === source.trim() && out.length > 0;
  const src = new Set(words(source));
  return out.filter((w) => src.has(w)).length / out.length >= 0.6;
}

/** A clock time ("14:25") or any other run of digits. */
const NUMBER = /\d{1,2}:\d{2}|\d+/g;
const TAG = /\[\[[A-Z]\]\]/g;
const tag = (i: number) => `[[${String.fromCharCode(65 + i)}]]`;

const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replace in the parts of `text` that are not placeholders already. */
function outsideTags(text: string, re: RegExp, fn: (m: string) => string): string {
  return text
    .split(/(\[\[[A-Z]\]\])/)
    .map((part) => (/^\[\[[A-Z]\]\]$/.test(part) ? part : part.replace(re, fn)))
    .join("");
}

/**
 * A fixed sentence without its values: every value the system filled in (`known`: a name, an
 * address, a door code, a Wi-Fi password, an apartment's name), then every clock time and other run of
 * digits, becomes a placeholder ([[A]], [[B]], …). Each occurrence has its own placeholder (a door code
 * said twice is two), and a known value is replaced only where it stands whole: never inside a longer
 * word or number ("3" is not taken out of "13"). "… around 14:25." and "… around 16:10." are one
 * translation, the masked sentence carries no personal data, and every value comes back byte for byte.
 * More than 26 values: left as it is (not translated by the caller). Exported for tests.
 */
export function maskValues(text: string, known: string[] = []): { masked: string; values: string[]; complete: boolean } {
  const values: string[] = [];
  const next = (v: string) => {
    values.push(v);
    return tag(values.length - 1);
  };
  let masked = text;
  // Longest first: "Stay-BER-KRZ-204" before "BER-KRZ-204".
  for (const v of [...new Set(known.map((k) => k.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)) {
    masked = outsideTags(masked, new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(v)}(?![\\p{L}\\p{N}])`, "gu"), next);
  }
  masked = outsideTags(masked, NUMBER, next);
  return values.length > 26 ? { masked: text, values: [], complete: false } : { masked, values, complete: true };
}

/** Numbers only (a sentence with no filled values). Exported for tests. */
export const maskNumbers = (text: string) => maskValues(text);

/** The values put back: every placeholder exactly once and no other (else null: refused). Exported for tests. */
export function unmaskNumbers(translated: string, values: string[]): string | null {
  const tags: string[] = translated.match(TAG) ?? [];
  if (tags.length !== values.length) return null;
  for (let i = 0; i < values.length; i++) if (!tags.includes(tag(i))) return null;
  return translated.replace(TAG, (t) => values[t.charCodeAt(2) - 65]!);
}

/**
 * A translation the guest may be shown: the source and the result hold the same numbers, however often
 * each is written ("24 ore su 24" is "24 hours a day"), so a time, "112", "€60", "27/11", a phone number
 * come through unchanged and none is added (no time nobody gave); it is in the target language, and its
 * length is sane (no answer, no explanation added). Exported for tests.
 */
export function plausible(source: string, result: string, to: string): boolean {
  return refusal(source, result, to) === null;
}

/** Why a translation is refused (`plausible`), or null. Exported for tests and the log. */
export function refusal(source: string, result: string, to: string): string | null {
  const out = digitRuns(result).sort();
  const src = digitRuns(source).sort();
  if (out.length !== src.length || out.some((run, i) => run !== src[i])) return "numbers";
  const script = SCRIPT[to];
  if (script ? !script.test(result) : CJK.test(result) && !CJK.test(source)) return "script";
  // Left in the source language (the model did not translate): most of its words are the source's.
  // The word detector is not asked: on short sentences it reads Italian as French and Spanish as Dutch.
  if (to !== "en" && untranslated(source, result)) return "untranslated";
  // A few words ("Ja", "Behoben") translate to a few words: only a cap.
  if (source.length < 12) return result.length <= 60 ? null : "length";
  const ratio = result.length / source.length;
  // A short sentence may grow more: "A colleague is on it." is "Alguien de nuestro equipo se está encargando de esto.".
  const [lo, hi] = script && !CJK.test(source) ? [0.12, 1.6] : CJK.test(source) && !script ? [0.5, 10] : [0.4, source.length < 40 ? 3 : 2.5];
  return ratio >= lo && ratio <= hi ? null : "length";
}

/** A fixed sentence's row: the version, the language, the masked sentence and, for a short answer, its question. */
export function translationKey(text: string, to: string, context?: string): string {
  return createHash("sha256").update(`${CACHE_VERSION}\n${to}\n${text.trim()}${context ? `\ncontext: ${context.trim()}` : ""}`).digest("hex");
}

export type RefusedSentence = { lang: string; source: string; context: string | null };

/**
 * The fixed sentences the checks refused in this cache version, by language: guests read them in English
 * until a person sets a translation (`pnpm translations set`). Masked sources: no personal data.
 */
export async function refusedSentences(em: EntityManager): Promise<RefusedSentence[]> {
  const rows = await em.find(TranslationSchema, { refused: true }, { orderBy: { lang: "asc", source: "asc" } });
  // The table holds rows of older versions too: only those this version would read.
  return rows.filter((r) => r.id === translationKey(r.source, r.lang, r.context ?? undefined)).map((r) => ({ lang: r.lang, source: r.source, context: r.context ?? null }));
}

/** The provider failed (a rate limit, an outage, no key) while warming the cache: the warm-up stops. */
export class WarmUpStopped extends Error {}

/** `refused` keeps the refused answer's text, masked (no personal data), so a refusal can be read in the table. */
type Answer = { text: string } | { refused: string; answer?: string } | { error: string } | { empty: true };

/**
 * Translates guest-visible and guest-written text, by the translator's own fast model.
 * - `fixed`: a sentence the rules or a playbook say to guests (a status line, an update, a confirm
 *   answer, the move's message). Translated without its values (`maskValues`: the cache key is the
 *   masked sentence, the values go back afterwards), once per language, and kept (the `translation`
 *   table, versioned, and a bounded memory); two asks at once share one call. An answer the checks
 *   refuse is asked once more; a second refusal is kept in the table too (never asked again until
 *   `CACHE_VERSION` changes, or a person sets a translation); no answer or a timeout is asked again
 *   later; a provider failure is remembered for a while, except while warming.
 * - `once`: anything else (a guest's message, Fixie's reply, a colleague's reply on their click). Never
 *   kept here: its translation lives on the message only.
 * - `peek`: a fixed sentence already translated, without ever calling the model.
 * No translator (no key for its provider, or the rules concierge), a failure, a refusal, a timeout: null.
 */
@Injectable()
export class TranslationService {
  private readonly log = new Logger(TranslationService.name);
  private readonly memo = new Map<string, string>();
  private readonly failed = new Map<string, number>();
  private readonly inflight = new Map<string, Promise<Answer>>();
  /** Sentences whose wait ran out while their translation is still running: not waited for again. */
  private readonly late = new Set<string>();
  /** Until then nobody waits (a wait ran out: the model is slow or hangs). */
  private slowUntil = 0;
  /** Model calls made (for tests and the log). */
  calls = 0;

  constructor(
    private readonly em: EntityManager,
    private readonly agents: AgentsService,
  ) {}

  /** The translator can run: its own provider has its key. */
  get available(): boolean {
    return this.agents.hasTranslator;
  }

  private key(text: string, to: string, context?: string) {
    return translationKey(text, to, context);
  }

  private remember(key: string, text: string) {
    this.memo.delete(key);
    this.memo.set(key, text);
    if (this.memo.size > MEMO_MAX) this.memo.delete(this.memo.keys().next().value!);
  }

  /** A fixed sentence's translation already made, from memory or the table, with its values; never the model. */
  async peek(text: string, to: string, opts: { context?: string; values?: string[] } = {}): Promise<string | null> {
    const { masked, values, complete } = maskValues(text.trim(), opts.values);
    if (!complete) return null;
    const hit = await this.peekMasked(masked, to, opts.context);
    return typeof hit === "string" ? unmaskNumbers(hit, values) : null;
  }

  /** The masked translation, `false` when it was refused, null when there is none. */
  private async peekMasked(masked: string, to: string, context?: string): Promise<string | false | null> {
    const key = this.key(masked, to, context);
    const hit = this.memo.get(key);
    if (hit !== undefined) return hit;
    // A refusal is read from the table each time (rare): a hand translation set meanwhile is found at once.
    try {
      const em = this.em.fork();
      let row = await em.findOne(TranslationSchema, key);
      if (!row) {
        // A hand translation written for another cache version is carried over.
        const manual = await em.findOne(TranslationSchema, { manual: true, lang: to, source: masked, context: context ?? null }, { orderBy: { createdAt: "desc" } });
        if (manual) {
          await this.keep(key, to, masked, manual.text, { manual: true, context });
          row = manual;
        }
      }
      if (!row) return null;
      if (row.refused) return false;
      this.remember(key, row.text);
      return row.text;
    } catch (err) {
      this.log.warn(`translation cache not read: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * A fixed sentence in `to`, translated once and kept. `values`: what the system filled in (masked like
   * numbers). `waitMs`: how long the caller waits (a guest waiting for the line); the translation goes
   * on after that and is kept for the next time the same sentence is said, while this caller gets null
   * (English). Once a wait has run out, nobody waits for `SLOW_PAUSE_MS`, and a sentence whose wait ran
   * out is not waited for again. `warm`: the start-up's warm-up: a provider failure throws
   * `WarmUpStopped` and is not remembered (a guest's first real line is still waited for).
   */
  async fixed(text: string, to: string, opts: { waitMs?: number; context?: string; values?: string[]; warm?: boolean } = {}): Promise<string | null> {
    const { masked: source, values, complete } = maskValues(text.trim(), opts.values);
    if (!source || !complete || !this.available) return null;
    const key = this.key(source, to, opts.context);
    // A known translation is always used, also while nobody waits (the pause below); a refusal is English.
    const known = await this.peekMasked(source, to, opts.context);
    if (known === false) return null;
    if (known !== null) return unmaskNumbers(known, values);
    if (!opts.warm && (this.failed.get(key) ?? 0) > Date.now()) return null;
    let work = this.inflight.get(key);
    if (!work) {
      work = this.translateAndKeep(key, source, to, opts.context).finally(() => {
        this.inflight.delete(key);
        this.late.delete(key);
      });
      this.inflight.set(key, work);
    }
    const restored = work.then((a) => {
      // No answer at all: English this time, nothing remembered, asked again the next time.
      if ("empty" in a) return null;
      if ("error" in a) {
        if (opts.warm) throw new WarmUpStopped(a.error);
        this.log.warn(`translation to ${to} failed: ${a.error}`);
        this.failed.set(key, Date.now() + FAILURE_MEMORY_MS);
        return null;
      }
      return "text" in a ? unmaskNumbers(a.text, values) : null;
    });
    if (!opts.waitMs) return restored;
    if (this.late.has(key) || Date.now() < this.slowUntil) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), opts.waitMs)));
    const out = await Promise.race([restored, late]).finally(() => clearTimeout(timer));
    if (out === null && this.inflight.has(key)) {
      this.late.add(key);
      this.slowUntil = Date.now() + SLOW_PAUSE_MS;
      this.log.warn(`translation to ${to} took longer than ${opts.waitMs} ms: English went out; nobody waits for ${SLOW_PAUSE_MS / 1000} s (kept for next time when it arrives)`);
    }
    return out;
  }

  private async translateAndKeep(key: string, source: string, to: string, context?: string): Promise<Answer> {
    let answer = await this.checked(source, to, context);
    // The checks refused a real answer: asked once more for the final version only. The model
    // most often wrote a first version and corrected itself inside its answer ("… Wait, …").
    if ("refused" in answer) {
      this.log.debug(`translation to ${to} refused (${answer.refused}): asked once more`);
      answer = await this.checked(source, to, context, true);
    }
    if ("error" in answer || "empty" in answer) return answer;
    if ("refused" in answer) this.log.warn(`translation to ${to} refused: ${answer.refused}`);
    else this.remember(key, answer.text);
    await this.keep(key, to, source, "text" in answer ? answer.text : (answer.answer ?? ""), { refused: "refused" in answer, context });
    return answer;
  }

  /** One call for a fixed sentence, and its checks: each placeholder exactly once (no value lost, doubled or made up), else refused. */
  private async checked(source: string, to: string, context: string | undefined, again = false): Promise<Answer> {
    const a = await this.ask(source, to, BACKGROUND_TIMEOUT_MS, { fixed: true, context, again });
    return "text" in a && unmaskNumbers(a.text, source.match(TAG) ?? []) === null ? { refused: "placeholders", answer: a.text } : a;
  }

  /** One row of the table; never replaces a row (a hand translation stays). */
  private async keep(key: string, to: string, source: string, text: string, opts: { refused?: boolean; manual?: boolean; context?: string }) {
    try {
      await this.em
        .fork()
        .getConnection()
        .execute(`insert into "translation" ("id", "lang", "source", "text", "refused", "manual", "context", "created_at") values (?, ?, ?, ?, ?, ?, ?, now()) on conflict ("id") do nothing`, [
          key,
          to,
          source,
          text,
          !!opts.refused,
          !!opts.manual,
          opts.context ?? null,
        ]);
    } catch (err) {
      this.log.warn(`translation not kept: ${(err as Error).message}`);
    }
  }

  /** The sentences refused in this cache version, by language (masked sources: no personal data). */
  refusedList(): Promise<RefusedSentence[]> {
    return refusedSentences(this.em.fork());
  }

  /** The translation of a fixed sentence still running, if any (to follow it when it arrives). */
  pending(text: string, to: string, opts: { context?: string; values?: string[] } = {}): Promise<string | null> | undefined {
    const { masked, values } = maskValues(text.trim(), opts.values);
    return this.inflight.get(this.key(masked, to, opts.context))?.then((a) => ("text" in a ? unmaskNumbers(a.text, values) : null));
  }

  /** Any text in `to`, translated now and kept nowhere (the caller keeps it with its message). */
  async once(text: string, to: string): Promise<string | null> {
    const source = text.trim();
    if (!source || !this.available) return null;
    const a = await this.ask(source, to, BACKGROUND_TIMEOUT_MS);
    if ("refused" in a) this.log.warn(`translation to ${to} refused: ${a.refused}`);
    if ("error" in a) this.log.warn(`translation to ${to} failed: ${a.error}`);
    return "text" in a ? a.text : null;
  }

  /**
   * One call to the translator. Never logs the text: a fixed sentence's log names its length only (the
   * masked sentence is safe, but a playbook change could still carry a value), a guest's words never.
   */
  private async ask(source: string, to: string, timeoutMs: number, opts: { fixed?: boolean; context?: string; again?: boolean } = {}): Promise<Answer> {
    const started = Date.now();
    try {
      this.calls++;
      // A fixed sentence comes with the forms to write in its target language only.
      const forms = opts.fixed ? fixedSentenceForms(to) : null;
      const out = await this.agents.mastra.getAgent(opts.fixed ? "fixedTranslator" : "translator").generate(
        [
          {
            role: "user",
            content: `Target language: ${languageNameOf(to)}\n\n${forms ? `Forms to use in ${languageNameOf(to)}:\n${forms}\n\n` : ""}${opts.again ? "Your first answer to this could not be used: it held more than one version, a comment, or a changed placeholder. Write only the final translation, once.\n\n" : ""}${opts.context ? `The text is the guest's answer to this question (translate only the answer): ${opts.context}\n\n` : ""}Text:\n${source}`,
          },
        ],
        { abortSignal: AbortSignal.timeout(timeoutMs), ...turnOptions() },
      );
      const text = (out.text ?? "").trim().replace(/^["“„](.*)["”“]$/s, "$1").trim();
      this.log.debug(`translated ${opts.fixed ? "a fixed sentence" : "a message"} to ${to} in ${Date.now() - started} ms (${source.length} characters)`);
      // No answer is no refusal: never kept, asked again the next time the sentence is said.
      if (!text) {
        this.log.warn(`translation to ${to}: the model answered nothing`);
        return { empty: true };
      }
      const why = refusal(source, text, to);
      return why ? { refused: why, answer: text } : { text };
    } catch (err) {
      // Logged by the caller: the warm-up says it once for all its calls.
      return { error: String(err).slice(0, 200) };
    }
  }
}
