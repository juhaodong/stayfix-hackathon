/**
 * How Fixie words a turn when the guest waits on the team: rules the context note carries, in English,
 * for a reply in the guest's language.
 */

/** The guest asks after the answer, or says there still is none (English, German, French, Spanish, Italian). */
const ASKS_AFTER =
  /\b(any (?:news|update)|an update|no (?:answer|reply|news) yet|still (?:no|nothing|waiting)|heard (?:anything|back)|when will|hear from|get back to me|neuigkeiten|noch (?:keine|nichts)|antwort|meldet sich|des nouvelles|toujours (?:pas|rien|aucune)|une réponse|novedades|noticias|todavía (?:no|nada)|respuesta|notizie|ancora (?:nessuna|niente)|risposta)\b/iu;

export const asksAfterAnswer = (text: string): boolean => ASKS_AFTER.test(text);

export const WORDING = {
  /** The guest asks after the answer while nobody has accepted the job. */
  untaken:
    "The guest asks after the answer and nobody has taken the job yet: say so plainly and kindly in one sentence (\"I'm sorry for the wait; nobody from our team has taken it yet\"), whoever the guest names. Then the next step, in a second sentence.",
  /** Every reply while the guest waits. */
  nextStep:
    "End the reply with a next step that is new in this chat: what happens next (you write here the moment someone takes it), or what the guest can do now. \"A colleague will answer you here\" does not count once it was said. Never end on an apology or a status alone.",
  /** Nothing said twice. */
  noRepeat: "Never give again a tip, a step or a sentence you already wrote in this chat, above all one the guest said did not help; say something new or nothing.",
  /** A stay change the plan rules out. */
  ruledOut:
    "When stay_times rules the time out, that is the answer, given now: say it is not possible and why; for a later check-out offer no other time, only help with the luggage. Do not also say that the team has not answered or that nobody has taken it.",
} as const;
