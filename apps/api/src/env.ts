import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseCorsOrigins } from "./cors.js";

/** Load the repo-root .env once (Node's built-in loader). Real env vars win. */
const rootEnv = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
// Tests never reach real services and don't depend on local switches, whatever .env holds.
if (process.env.VITEST) {
  // The secrets' key stays: the tests' setup (test/setup.ts) sets a fixed one before this module loads.
  for (const k of Object.keys(process.env)) if (/^(ANTHROPIC_|GOOGLE_|OPENAI_|GRADIUM_|STAYFIX_|DEMO_|TAVILY_)/.test(k) && k !== "STAYFIX_SECRET_KEY") delete process.env[k];
}

const CONCIERGE_MODES = ["auto", "rules", "model"] as const;
// An empty value (KEY= in an env file) counts as unset.
const concierge = process.env.STAYFIX_CONCIERGE || "auto";
if (!(CONCIERGE_MODES as readonly string[]).includes(concierge)) {
  throw new Error(`STAYFIX_CONCIERGE must be one of ${CONCIERGE_MODES.join(", ")} (got "${concierge}")`);
}

/**
 * Whether a model router id's provider has its key ("anthropic/…" → ANTHROPIC_API_KEY, "openai/…" →
 * OPENAI_API_KEY): a model without it fails every call. The Google provider reads
 * GOOGLE_GENERATIVE_AI_API_KEY.
 */
function providerHasKey(modelId: string): boolean {
  const provider = modelId.split("/")[0] ?? "";
  const name = provider === "google" ? "GOOGLE_GENERATIVE_AI" : provider.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  return !!process.env[`${name}_API_KEY`];
}

const FAST_TRANSLATE_MODEL = "anthropic/claude-haiku-5-5";

/**
 * The translator's model: the one chosen (STAYFIX_TRANSLATE_MODEL), else the fast one, when its
 * provider has a key; else the main model when its provider has one (slower, but it translates). Neither:
 * the first, and the translator is off (`AgentsService.hasTranslator`).
 */
export function chooseTranslateModel(chosen: string | undefined, main: string, hasKey: (modelId: string) => boolean = providerHasKey): string {
  const first = chosen || FAST_TRANSLATE_MODEL;
  return [first, main].find(hasKey) ?? first;
}

/**
 * The key apartments' secrets are encrypted with: 32 bytes, as 64 hex characters. A developer's
 * comes from `pnpm secret:key`, which writes one into the local .env and never prints it; the tests set a
 * fixed one of their own in `test/setup.ts`.
 */
const secretKey = process.env.STAYFIX_SECRET_KEY || undefined;

const model = process.env.STAYFIX_MODEL || "anthropic/claude-opus-5-5";
export const env = {
  /** True under vitest: background timers stay off, tests drive them. */
  test: !!process.env.VITEST,
  anthropicKey: process.env.ANTHROPIC_API_KEY || undefined,
  providerHasKey,
  databaseUrl: process.env.DATABASE_URL || "postgres://stayfix:stayfix@localhost:5433/stayfix",
  port: Number(process.env.API_PORT || 3000),
  /** The commit the running build was made from (the image's GIT_SHA build arg); "dev" locally. */
  version: process.env.GIT_SHA || "dev",
  /** Origins allowed besides localhost (the deployed front ends), from CORS_ORIGINS. */
  corsOrigins: parseCorsOrigins(process.env.CORS_ORIGINS),
  /** Encrypts apartments' codes and Wi-Fi passwords; unset outside tests until `pnpm secret:key`. */
  secretKey,
  model,
  /**
   * The translator's own model: fast, so a rule line reaches the guest in their language the
   * first time it is said. Translating short fixed sentences needs no large model. Default: the fast
   * model when its provider has a key, else the main model (slower, but it translates); set
   * STAYFIX_TRANSLATE_MODEL to choose. No key for it either: no translation.
   */
  translateModel: chooseTranslateModel(process.env.STAYFIX_TRANSLATE_MODEL, model),
  /** Fixie's model on a phone call, where the guest waits in silence: the fast one unless STAYFIX_PHONE_MODEL says otherwise. */
  phoneModel: process.env.STAYFIX_PHONE_MODEL || chooseTranslateModel(process.env.STAYFIX_TRANSLATE_MODEL, model),
  /** "auto" (model if one is configured, else rules), "rules" or "model". */
  concierge: concierge as (typeof CONCIERGE_MODES)[number],
  /**
   * POST /demo/reset wipes the database and loads the demo again. On unless DEMO_RESET=off. A
   * demo deployment keeps it on; any other deployment turns it off.
   */
  demoReset: process.env.DEMO_RESET !== "off",
  /** When set, POST /demo/reset needs `x-demo-reset` equal to it instead of `1`. */
  demoResetToken: process.env.DEMO_RESET_TOKEN || undefined,
  /**
   * "off" (default): Fixie, the copilot, the dispatcher and the translator answer without a thinking
   * phase first (Gemini `thinkingBudget: 0`); a chat turn waits seconds, not half a minute. "on"
   * (STAYFIX_THINKING=on): the provider's default.
   */
  thinking: process.env.STAYFIX_THINKING === "on" ? ("on" as const) : ("off" as const),
  /** Translate every fixed sentence into every guest language at start-up (STAYFIX_TRANSLATION_WARMUP=on); else on first use. */
  translationWarmUp: process.env.STAYFIX_TRANSLATION_WARMUP === "on",
  /** Web search for Fixie and the copilot (outages, nearby places); off without TAVILY_API_KEY. */
  tavilyKey: process.env.TAVILY_API_KEY || undefined,
  /** Phone calls with Fixie (Gradium speech); off without GRADIUM_API_KEY. */
  gradium: process.env.GRADIUM_API_KEY
    ? {
        apiKey: process.env.GRADIUM_API_KEY,
        host: process.env.GRADIUM_HOST || "eu.api.gradium.ai",
        voiceId: process.env.GRADIUM_VOICE_ID || "vjFyp2BcCyTlUmYb",
        language: "en",
        delayInFrames: 10,
        /** "words": Fixie's reply goes to the voice word by word; "phrases": a sentence at a time. */
        ttsFeed: process.env.GRADIUM_TTS_FEED === "phrases" ? ("phrases" as const) : ("words" as const),
        /** "on": a round starts on the guest's words once they have stood still, before the turn ends. */
        speculate: process.env.GRADIUM_SPECULATE === "on",
      }
    : undefined,
};
