import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { GUEST_APP_LANGUAGES } from "@stayfix/contracts";
import { fixedConfirmAnswers, fixedGuestLines } from "../domain/case-workflow.service.js";
import { env } from "../env.js";
import { maskValues, TranslationService, WarmUpStopped } from "./translation.service.js";

/** Translations running at once while warming: the start-up never crowds the model. */
const WARM_CONCURRENCY = 4;
/** After the provider failed (a rate limit, an outage): try again after this long, doubling, at most 30 min. */
const RETRY_FIRST_MS = 60_000;
const RETRY_MAX_MS = 30 * 60_000;

/**
 * Warms the translation cache at start-up: the sentences that really go through the
 * translator's `fixed()` (status lines, updates, the confirm question and its answers with that
 * question), numbers masked, in the guest app's languages, so the first guest who hears a line waits
 * for nothing. Only with STAYFIX_TRANSLATION_WARMUP=on; in the background, never blocking the start;
 * only when the translator can run (its provider has its key); never in tests. What is cached, or was refused once (kept in the table),
 * costs no call. At the first provider failure (a rate limit, an outage, a wrong key) it stops, says so
 * in one log line, remembers nothing as failed (a guest's real line is still waited for), and tries
 * again later with a backoff. It stops when the api shuts down.
 */
@Injectable()
export class TranslationWarmer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(TranslationWarmer.name);
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The refused sentences were listed in this start's log. */
  private listed = false;

  constructor(private readonly translations: TranslationService) {}

  onApplicationBootstrap() {
    if (env.test) return;
    // Never silent: which model translates, or why nothing does.
    if (!this.translations.available)
      this.log.warn(
        env.concierge === "rules"
          ? "translation off: the concierge runs on rules (guests read English, colleagues see no English of guests' words)"
          : `translation off: no key for ${env.translateModel.split("/")[0]} (the translator's model) or ${env.model.split("/")[0]} (the main model); guests read English, colleagues see no English of guests' words`,
      );
    else {
      this.log.log(`translation by ${env.translateModel}${env.translationWarmUp ? "" : "; fixed sentences are translated on first use (STAYFIX_TRANSLATION_WARMUP=on warms them all at start-up)"}`);
      if (env.translationWarmUp) this.schedule(0, RETRY_FIRST_MS);
    }
  }

  /**
   * One log block per start, after the first warm-up: the fixed sentences the checks refused, per
   * language (masked, from code: no personal data). Guests read each of them in English until a person
   * sets a translation: `pnpm translations set <lang> "<sentence>" "<translation>"`.
   */
  async logRefused(): Promise<string | null> {
    try {
      const rows = await this.translations.refusedList();
      if (!rows.length) return null;
      const lines = rows.map((r, i) => `${i === 0 || rows[i - 1]!.lang !== r.lang ? `\n  ${r.lang}:\n` : ""}    ${JSON.stringify(r.source)}${r.context ? ` (answer to ${JSON.stringify(r.context)})` : ""}`);
      const block = `${rows.length} fixed sentences are refused by the checks; guests read them in English (list: pnpm translations refused; set one by hand: pnpm translations set <lang> "<sentence>" "<translation>"):${lines.join("\n")}`;
      this.log.warn(block);
      return block;
    } catch (err) {
      this.log.warn(`refused translations not listed: ${(err as Error).message}`);
      return null;
    }
  }

  onApplicationShutdown() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private schedule(delayMs: number, nextBackoffMs: number) {
    this.timer = setTimeout(() => {
      void this.warm().then(
        async (r) => {
          // One block per start, after the first warm-up, whatever it reached.
          if (!this.listed && !this.stopped) {
            this.listed = true;
            await this.logRefused();
          }
          if (r.stopped && !this.stopped) {
            this.log.warn(`translation cache warm-up stopped after ${r.calls} calls: ${r.stopped}; trying again in ${Math.round(nextBackoffMs / 60_000)} min`);
            this.schedule(nextBackoffMs, Math.min(nextBackoffMs * 2, RETRY_MAX_MS));
          }
        },
        (err) => this.log.warn(`translation cache not warmed: ${(err as Error).message}`),
      );
    }, delayMs);
    this.timer.unref?.();
  }

  /** Every such sentence in every language of the guest app; stops at the first provider failure. */
  async warm(): Promise<{ sentences: number; calls: number; refused: number; stopped: string | null }> {
    const plain = [...new Map(fixedGuestLines().map((l) => [maskValues(l).masked, l])).values()].map((line) => ({ line, context: undefined as string | undefined }));
    const answers = fixedConfirmAnswers().map((a) => ({ line: a.text, context: a.context }));
    const langs = GUEST_APP_LANGUAGES.filter((l) => l !== "en");
    const work = [...plain, ...answers].flatMap(({ line, context }) => langs.map((lang) => ({ line, context, lang })));
    const before = this.translations.calls;
    let refused = 0;
    let stopped: string | null = null;
    let next = 0;
    const started = Date.now();
    await Promise.all(
      Array.from({ length: WARM_CONCURRENCY }, async () => {
        while (next < work.length && !stopped && !this.stopped) {
          const { line, context, lang } = work[next++]!;
          try {
            if ((await this.translations.fixed(line, lang, { context, warm: true })) === null) refused++;
          } catch (err) {
            if (!(err instanceof WarmUpStopped)) throw err;
            stopped ??= err.message.slice(0, 160);
          }
        }
      }),
    );
    const calls = this.translations.calls - before;
    if (!stopped && !this.stopped) this.log.log(`translation cache warmed: ${work.length} sentences (${plain.length + answers.length} × ${langs.length} languages), ${calls} model calls, ${refused} not translated, ${Math.round((Date.now() - started) / 1000)} s`);
    return { sentences: work.length, calls, refused, stopped };
  }
}
