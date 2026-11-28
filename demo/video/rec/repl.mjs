// Exploration: a long-lived take that evaluates .work/cmd/*.js snippets in order (run with repl.sh).
import fs from "node:fs";
import path from "node:path";
import * as lib from "./lib.mjs";

const CMD = path.join(lib.WORK, "cmd");
fs.mkdirSync(CMD, { recursive: true });
const take = await lib.startTake(process.argv[2] || "explore");
const state = {};
const done = new Set(fs.readdirSync(CMD));
for (;;) {
  for (const f of fs.readdirSync(CMD).filter((f) => f.endsWith(".js") && !done.has(f)).sort()) {
    done.add(f);
    const code = fs.readFileSync(path.join(CMD, f), "utf8");
    const out = [];
    const log = (...a) => out.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x, null, 1))).join(" "));
    try {
      const fn = new Function("ctx", `return (async ({take,lib,state,log,sleep}) => {${code}\n})(ctx)`);
      const res = await fn({ take, lib, state, log, sleep: lib.sleep });
      if (res !== undefined) log("RESULT", res);
    } catch (e) {
      log("ERROR", String(e?.stack ?? e).slice(0, 1500));
    }
    fs.writeFileSync(path.join(CMD, f.replace(/\.js$/, ".out")), out.join("\n") + "\n");
    if (code.includes("//EXIT")) { await take.finish(); process.exit(0); }
  }
  await lib.sleep(200);
}
