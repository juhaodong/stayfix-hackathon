/**
 * The translation cache from the terminal. Prints fixed sentences only (masked: no personal data).
 *
 *   pnpm translations refused
 *       the sentences the checks refused in this cache version, by language: guests read them in English
 *   pnpm translations set <lang> "<sentence as listed>" "<translation>" [--context "<question>"]
 *       a person's own translation: each placeholder ([[A]], …) exactly once; never overwritten by the
 *       warm-up, carried over when the cache version changes
 */
import { MikroORM } from "@mikro-orm/postgresql";
import config from "../mikro-orm.config.js";
import { GUEST_APP_LANGUAGES } from "@stayfix/contracts";
import { refusedSentences, translationKey, unmaskNumbers } from "./translation.service.js";

const [cmd, ...args] = process.argv.slice(2);
const orm = await MikroORM.init(config);
try {
  const em = orm.em.fork();
  if (cmd === "refused") {
    const rows = await refusedSentences(em);
    if (!rows.length) console.log("Nothing refused in this cache version.");
    let lang = "";
    for (const r of rows) {
      if (r.lang !== lang) console.log(`\n${(lang = r.lang)}:`);
      console.log(`  ${JSON.stringify(r.source)}${r.context ? `  --context ${JSON.stringify(r.context)}` : ""}`);
    }
  } else if (cmd === "set") {
    const at = args.indexOf("--context");
    const context = at >= 0 ? args[at + 1] : undefined;
    const [lang, source, text] = at >= 0 ? args.slice(0, at) : args;
    if (!lang || !source || !text || !(GUEST_APP_LANGUAGES as readonly string[]).includes(lang) || lang === "en") throw new Error('Usage: pnpm translations set <lang> "<sentence>" "<translation>" [--context "<question>"]');
    if (unmaskNumbers(text, source.match(/\[\[[A-Z]\]\]/g) ?? []) === null) throw new Error("The translation must hold each placeholder of the sentence exactly once.");
    const id = translationKey(source, lang, context);
    // A sentence nobody asked for yet in this version is kept too (it is ready when it is first said), but
    // most often it is a typo: say so.
    const [known] = (await em.getConnection().execute(`select "refused" from "translation" where "id" = ?`, [id])) as { refused: boolean }[];
    if (!known) console.log(`Note: "${source}" has not been translated to ${lang} in this cache version yet; check it reads exactly as \`pnpm translations refused\` lists it.`);
    await em.getConnection().execute(`delete from "translation" where "id" = ?`, [id]);
    await em.getConnection().execute(`insert into "translation" ("id", "lang", "source", "text", "refused", "manual", "context", "created_at") values (?, ?, ?, ?, false, true, ?, now())`, [id, lang, source, text, context ?? null]);
    console.log(`Kept as a hand translation (${lang}). A running api uses it for any sentence it is not holding in memory; restart it to replace one it already is.`);
  } else {
    console.log('pnpm translations refused | set <lang> "<sentence>" "<translation>" [--context "<question>"]');
  }
} catch (err) {
  // A wrong command or a translation that drops a placeholder: the reason, without a stack.
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await orm.close();
}
