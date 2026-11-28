// Writes a key for apartments' secrets (STAYFIX_SECRET_KEY) into the repo-root .env when it has
// none. Never prints the key. Run once per checkout: `pnpm secret:key`. A new key makes the seeded codes
// unreadable: reset the demo (or `pnpm db:seed`) after changing it.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(new URL("../.env", import.meta.url));
const text = existsSync(file) ? readFileSync(file, "utf8") : "";
if (/^STAYFIX_SECRET_KEY=\S+/m.test(text)) {
  console.log("STAYFIX_SECRET_KEY is already set in .env; nothing changed.");
} else {
  appendFileSync(file, `${text && !text.endsWith("\n") ? "\n" : ""}# Encrypts apartments' door codes and Wi-Fi passwords. Keep it out of git.\nSTAYFIX_SECRET_KEY=${randomBytes(32).toString("hex")}\n`);
  console.log("Added STAYFIX_SECRET_KEY to .env. Reset the demo so the codes are sealed with it.");
}
