import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const SIM_ROOT = fileURLToPath(new URL("../", import.meta.url));

const rootEnv = `${REPO_ROOT}.env`;
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export type Options = {
  ids: string[];
  apiUrl: string;
  guestUrl: string;
  parallel: number;
  maxTurns: number;
  video: boolean;
  headless: boolean;
  screen: { width: number; height: number } | null;
  replyTimeoutMs: number;
  quietMs: number;
  typingDelayMs: number;
  judge: boolean;
  staffId: string | null;
  reset: boolean;
};

const HELP = `pnpm simulate [S01 S03 … | all] [options]

  --api <url>          api (default SIM_API_URL, VITE_API_URL, http://localhost:3000)
  --guest <url>        guest app (default SIM_GUEST_URL, http://localhost:5173)
  --parallel <n>       windows at once (default: all chosen)
  --max-turns <n>      guest messages per run (default 8)
  --video              record one video per window into the run folder
  --headless           no windows (judging only)
  --screen <WxH>       screen to tile on (default: the main display)
  --no-judge           skip the judge pass
  --staff <id>         staff id for reading the case's jobs (default: first that works)
  --fast               type instantly (default types like a person)
  --reset              reset the demo data first (POST /demo/reset; wipes the database)
`;

export function parseOptions(argv: string[]): Options {
  const ids: string[] = [];
  const o: Options = {
    ids,
    apiUrl: process.env.SIM_API_URL || process.env.VITE_API_URL || "http://localhost:3000",
    guestUrl: process.env.SIM_GUEST_URL || "http://localhost:5173",
    parallel: 0,
    maxTurns: 8,
    video: false,
    headless: false,
    screen: null,
    replyTimeoutMs: 150_000,
    quietMs: 6_000,
    typingDelayMs: 18,
    judge: true,
    staffId: null,
    reset: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = () => {
      const v = argv[++i];
      if (!v) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--help" || a === "-h") {
      console.log(HELP);
      process.exit(0);
    } else if (a === "--") continue;
    else if (a === "--api") o.apiUrl = next();
    else if (a === "--guest") o.guestUrl = next();
    else if (a === "--parallel") o.parallel = Number(next());
    else if (a === "--max-turns") o.maxTurns = Number(next());
    else if (a === "--video") o.video = true;
    else if (a === "--headless") o.headless = true;
    else if (a === "--no-judge") o.judge = false;
    else if (a === "--fast") o.typingDelayMs = 0;
    else if (a === "--reset") o.reset = true;
    else if (a === "--staff") o.staffId = next();
    else if (a === "--screen") {
      const [w, h] = next().split("x").map(Number);
      if (!w || !h) throw new Error("--screen takes WxH, e.g. 2560x1440");
      o.screen = { width: w, height: h };
    } else if (a.startsWith("--")) throw new Error(`unknown option ${a}\n\n${HELP}`);
    else ids.push(a.toUpperCase());
  }
  o.apiUrl = o.apiUrl.replace(/\/$/, "");
  o.guestUrl = o.guestUrl.replace(/\/$/, "");
  return o;
}

export const PERSONA_MODEL = process.env.SIM_PERSONA_MODEL || bare(process.env.STAYFIX_TRANSLATE_MODEL) || "gemini-3.8-flash";
export const JUDGE_MODEL = process.env.SIM_JUDGE_MODEL || bare(process.env.STAYFIX_MODEL) || "gemini-4-neon";

function bare(id: string | undefined): string | undefined {
  if (!id?.startsWith("google/")) return undefined;
  return id.slice("google/".length);
}
