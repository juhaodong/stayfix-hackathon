import { Agent } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";

/** What every translation keeps, whoever wrote the text. */
const BASE = `You translate short chat messages for a short-term rental service.
- Translate the text you are given into the target language you are told. Keep its meaning, tone and
  length; do not add, explain or answer anything.
- Keep exactly as written: clock times (10:55, 9:06), dates, numbers, amounts, people's names,
  apartment codes (BER-MIT-101), door codes, Wi-Fi names and passwords, and anything in quotation marks
  that is a name.
- Placeholders such as [[A]] or [[B]] stand for values (a time, a name, a code, an address) that must come
  back unchanged: keep each one exactly as written, once, where it belongs in the sentence; never write a
  value of your own.
- Address a guest politely (German "Sie", French "vous", Spanish "usted", Italian "Lei").
- Output only the translation, nothing else: no quotes around it, no notes.`;

/**
 * Words a person wrote (a guest's message, a colleague's reply, Fixie's answer): translated faithfully.
 * Their pronouns and their gender are theirs: "he", "she" and "they" stay as they chose them.
 */
const FAITHFUL = `${BASE}
- The text is a person's own words. Keep who they speak of as they wrote it: "he", "she" and "they" stay
  "he", "she" and "they"; a role they name stays that role.`;

/**
 * A sentence the rules or a playbook say to every guest: written once, kept for every guest, so
 * it must not choose a gender nobody chose. The forms to write come with each request, in the target
 * language only (`fixedSentenceForms`): with all languages' forms at once, and with a list of words not
 * to write, the model wrote a gendered draft first and corrected itself inside its answer.
 */
const FIXED = `${BASE}
- The text is a sentence our system says to every guest, whoever they are: it never chooses anyone's
  gender, neither ours nor the guest's. The message gives you the forms to use in the target language:
  write them from the first word.
- Write the final translation once. Never a first version followed by a correction, never "Wait", never a
  comment on the rules.`;

/**
 * What to write in each language for a fixed sentence: an unnamed person from us is "someone from
 * our team" (a role adds its team), "they" later in the sentence needs no pronoun, the guest speaking
 * and the guest addressed agree with no gender. Sent with the request, for the target language only.
 */
const FORMS: Record<string, string> = {
  de: `- A person from us the text does not name ("a colleague", "someone", "they", "our colleague"): "jemand aus unserem Team" ("Jemand aus unserem Team hat das übernommen.", "Jemand aus unserem Team ist gegen [[A]] bei Ihnen.").
- A role: "a technician", "the technician" is "jemand aus unserem Technikteam", also as the object and at the start ("Jemand aus unserem Technikteam hat Ihren Fall übernommen.", "Ich habe jemanden aus unserem Technikteam angefragt.", "Jemand aus unserem Technikteam verspätet sich. Wir klären das gerade."); "a cleaner", "the cleaner" is "jemand aus unserem Reinigungsteam".
- "they" or "them" again later: "jemand" or no pronoun ("sobald sich jemand auf den Weg macht", "Wir klären das gerade").
- The guest speaking: "Ja, ich bin drin", "Nein, ich komme immer noch nicht rein", "Ja, es funktioniert".`,
  fr: `- A person from us the text does not name ("a colleague", "someone", "they", "our colleague"): "quelqu'un de notre équipe" ("Quelqu'un de notre équipe s'en occupe.", "Quelqu'un de notre équipe sera chez vous vers [[A]].").
- A role: "a technician", "the technician" is "quelqu'un de notre équipe technique", also as the object and at the start ("J'ai demandé à quelqu'un de notre équipe technique de passer.", "Quelqu'un de notre équipe technique a du retard. Nous vérifions."); "a cleaner", "the cleaner" is "quelqu'un de notre équipe de ménage".
- "they" or "them" again later: "quelqu'un" or no pronoun ("dès que quelqu'un sera en route", "Nous vérifions et je vous écris ici").
- The guest speaking: with a verb, so that no word agrees with them ("Oui, je suis à l'intérieur", "Non, je n'arrive toujours pas à entrer", "Oui, ça marche").
- The guest addressed: no agreement with their gender ("nous vous avons trouvé un autre appartement", never "relogé(e)").`,
  es: `- A person from us the text does not name ("a colleague", "someone", "they", "our colleague"): "alguien de nuestro equipo" ("Alguien de nuestro equipo se encarga de esto.", "Alguien de nuestro equipo estará con usted sobre las [[A]].").
- A role: "a technician", "the technician" is "alguien de nuestro equipo técnico", also as the object and at the start ("He pedido a alguien de nuestro equipo técnico que venga.", "Alguien de nuestro equipo técnico llega con retraso. Lo estamos comprobando."); "a cleaner", "the cleaner" is "alguien de nuestro equipo de limpieza".
- "they" or "them" again later: "alguien" or no pronoun ("en cuanto alguien esté en camino", "Lo estamos comprobando y le escribo aquí").
- The guest speaking: with a verb, so that no word agrees with them ("Sí, ya estoy dentro", "No, sigo sin poder entrar", "Sí, funciona").
- The guest addressed: no agreement with their gender ("le hemos encontrado otro apartamento").`,
  it: `- A person from us the text does not name ("a colleague", "someone", "they", "our colleague"): "qualcuno del nostro team" ("Qualcuno del nostro team se ne occupa.", "Qualcuno del nostro team sarà da Lei verso le [[A]].").
- A role: "a technician", "the technician" is "qualcuno del nostro team tecnico", also as the object and at the start ("Ho chiesto a qualcuno del nostro team tecnico di passare.", "Qualcuno del nostro team tecnico è in ritardo. Stiamo verificando."); "a cleaner", "the cleaner" is "qualcuno del nostro team delle pulizie".
- "they" or "them" again later: "qualcuno" or no pronoun ("appena qualcuno sarà in arrivo", "Stiamo verificando e Le scrivo qui").
- The guest speaking: with a verb, so that no word agrees with them ("Sì, sono dentro", "No, non riesco ancora a entrare", "Sì, funziona", "No, non funziona ancora").
- The guest addressed: no agreement with their gender ("Le abbiamo trovato un altro appartamento", never "trasferito/a").`,
};

/** The forms of the target language for a fixed sentence's request; none for a language without them. */
export function fixedSentenceForms(lang: string): string | null {
  return FORMS[lang] ?? null;
}

const make = (id: string, name: string, instructions: string, model: MastraModelConfig) => new Agent({ id, name, model, instructions });

/**
 * Translates guest-visible or guest-written text between English and the guest's language: a
 * guest's message into English for colleagues, a line the rules wrote into the guest's language. No
 * tools, no context: it sees only the text it translates. Two instructions: `translator` keeps a
 * person's own words faithful; `fixedTranslator` is for sentences the system says, where nobody's gender is chosen.
 */
export function createTranslator(model: MastraModelConfig) {
  return make("translator", "StayFix Translator", FAITHFUL, model);
}

export function createFixedTranslator(model: MastraModelConfig) {
  return make("fixedTranslator", "StayFix Fixed-Sentence Translator", FIXED, model);
}
