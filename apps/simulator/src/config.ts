import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const SIM_ROOT = fileURLToPath(new URL("../", import.meta.url));

const rootEnv = `${REPO_ROOT}.env`;
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export type Options = {
  ids: string[];
  apiUrl: string;
  remote: boolean;
  guestUrl: string;
  parallel: number;
  maxTurns: number;
  driver: "ui" | "api";
  video: boolean;
  grid: boolean;
  headed: boolean;
  size: { width: number; height: number };
  scale: number;
  screen: { width: number; height: number } | null;
  replyTimeoutMs: number;
  quietMs: number;
  typingDelayMs: number;
  judge: boolean;
  staffId: string | null;
  reset: boolean;
  keepColleague: boolean;
  freeze: boolean;
};

const HELP = `pnpm simulate [S01 S03 … | all] [options]

  --api <url>          api (default SIM_API_URL, http://localhost:3000)
  --remote             allow an api that is not on this machine (it writes guest messages there)
  --guest <url>        guest app (default SIM_GUEST_URL, http://localhost:5173)
  --parallel <n>       windows at once (default: all chosen)
  --max-turns <n>      guest messages per run (default 8)
  --driver ui|api      through the guest app in a headless browser (default), or straight to the chat api
  --size <WxH>         the guest app's viewport (default 800x500), recorded at --scale (default 2)
  --no-video           do not record (ui driver)
  --no-grid            do not compose grid.mp4 from the recordings
  --headed             show the browser windows, tiled on the screen (never by default)
  --screen <WxH>       screen to tile headed windows on (default: the main display)
  --no-judge           skip the judge pass
  --staff <id>         staff id for reading the case's jobs (default: first that works)
  --fast               type instantly (default types like a person)
  --reset              reset the demo data first (POST /demo/reset; wipes the database)
  --keep-colleague     leave a chat the seed gave to a colleague with them (default: hand it back to Fixie)
  --freeze             after each run, write its rows to data/stayfix/replays/<situation>.json for the seed
                       (times moved so the run ends at the pack's 10:00); --max-turns 0 freezes the seed as it is
`;

export function parseOptions(argv: string[]): Options {
  const ids: string[] = [];
  const o: Options = {
    ids,
    apiUrl: process.env.SIM_API_URL || "http://localhost:3000",
    remote: false,
    guestUrl: process.env.SIM_GUEST_URL || "http://localhost:5173",
    parallel: 0,
    maxTurns: 8,
    driver: "ui",
    video: true,
    grid: true,
    headed: false,
    size: { width: 800, height: 500 },
    scale: 2,
    screen: null,
    replyTimeoutMs: 150_000,
    quietMs: 6_000,
    typingDelayMs: 18,
    judge: true,
    staffId: null,
    reset: false,
    keepColleague: false,
    freeze: false,
  };
  let guestGiven = !!process.env.SIM_GUEST_URL;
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
    else if (a === "--remote") o.remote = true;
    else if (a === "--guest") {
      o.guestUrl = next();
      guestGiven = true;
    }
    else if (a === "--parallel") o.parallel = Number(next());
    else if (a === "--max-turns") o.maxTurns = Number(next());
    else if (a === "--driver") {
      const d = next();
      if (d !== "ui" && d !== "api") throw new Error("--driver takes ui or api");
      o.driver = d;
    } else if (a === "--no-video") o.video = false;
    else if (a === "--no-grid") o.grid = false;
    else if (a === "--headed") o.headed = true;
    else if (a === "--scale") o.scale = Number(next());
    else if (a === "--size") o.size = dims(next(), a);
    else if (a === "--no-judge") o.judge = false;
    else if (a === "--fast") o.typingDelayMs = 0;
    else if (a === "--reset") o.reset = true;
    else if (a === "--keep-colleague") o.keepColleague = true;
    else if (a === "--freeze") o.freeze = true;
    else if (a === "--staff") o.staffId = next();
    else if (a === "--screen") o.screen = dims(next(), a);
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}\n\n${HELP}`);
    else ids.push(a.toUpperCase());
  }
  o.apiUrl = o.apiUrl.replace(/\/$/, "");
  const host = new URL(o.apiUrl).hostname;
  if (!o.remote && !["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error(`${o.apiUrl} is not on this machine: pass --remote to play guests against it`);
  if (o.remote && o.driver === "ui" && !guestGiven) throw new Error("a remote api with the guest app needs --guest: a guest app built against that same api");
  o.guestUrl = o.guestUrl.replace(/\/$/, "");
  return o;
}

function dims(v: string, flag: string): { width: number; height: number } {
  const [width, height] = v.split("x").map(Number);
  if (!width || !height) throw new Error(`${flag} takes WxH, e.g. 800x500`);
  return { width, height };
}

export const PERSONA_MODEL = process.env.SIM_PERSONA_MODEL || bare(process.env.STAYFIX_TRANSLATE_MODEL) || "gemini-3.8-flash";
export const JUDGE_MODEL = process.env.SIM_JUDGE_MODEL || bare(process.env.STAYFIX_MODEL) || "gemini-4-neon";

function bare(id: string | undefined): string | undefined {
  if (!id?.startsWith("google/")) return undefined;
  return id.slice("google/".length);
}
