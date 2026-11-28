/**
 * When the concierge pulls a person into the guest's chat, and why. What to do lives here,
 * with the playbooks: the model's prompt and its call_colleague tool read the descriptions, the rules
 * concierge reads the word lists, the api reads the rank. How to say it stays in the prompt.
 */

export type PersonCallKind = "asked_for_person" | "money" | "needs_answer" | "urgent";

export interface PersonCall {
  kind: PersonCallKind;
  /** When to call, in one plain sentence (for the prompt and the tool). */
  when: string;
  /** Whether the call also escalates the work through the playbook (only the guest asking for a person does). */
  escalatesWork: boolean;
}

export const PERSON_CALLS: PersonCall[] = [
  {
    kind: "urgent",
    when: "It is urgent and nobody has accepted the job yet: a phone about to die, someone outside in the cold, a child, a safety worry. While the playbook still has questions or steps to go through, the call only alerts the team: carry on with them and tell the guest nothing about it. A danger to people (a smell of gas, water coming through the ceiling) is its own case, and its playbook calls a person by itself.",
    escalatesWork: false,
  },
  {
    kind: "money",
    when: "The guest asks for money back: a refund, compensation, a discount on what they paid. In any language, as a demand or a question, during a case or after it, also after a move. The price of something new (more nights, a paid extra) is not money back: that is needs_answer.",
    escalatesWork: false,
  },
  { kind: "asked_for_person", when: "The guest asks for a person (a person, a human, someone real, a manager). Not a question about when someone comes.", escalatesWork: true },
  {
    kind: "needs_answer",
    when: "The guest needs an answer you cannot give from what you know: there is no time yet, a decision (moving to another apartment, an exception), a policy.",
    escalatesWork: false,
  },
];

/** Which reason wins on the open hand-over when a person is called again: urgency first, then money, a person, an answer. */
export const PERSON_CALL_RANK: Record<PersonCallKind, number> = { needs_answer: 1, asked_for_person: 2, money: 3, urgent: 4 };

/** What a guest asks for when they ask about money; the team reads it ("Mei asks for compensation"). */
export type MoneyAsk = "a refund" | "compensation" | "a discount" | "money back";

/**
 * The rules concierge's word lists (it has no model). Deliberately narrow: a miss goes on to the
 * normal turn; a false hit would call a person for nothing.
 */
export const PERSON_CALL_WORDS = {
  /** A refund, compensation, a discount, money back. Not "devolución de las llaves", "voucher". */
  money:
    /\b(refunds?|refunded|refunding|reimburs\w*|compensat\w*|discounts?|money\s+back|pay\s+(me|us)\s+back|how\s+much\s+(money|do\s+we\s+get|will\s+we\s+get)|(rück)?erstatt\w*|zurückerstatt\w*|zurückgezahlt|zurückzahl\w*|zurückbekomm\w*|geld\s+zurück|entschädig\w*|rabatt|preisnachlass|gutschrift|ermäßigung|kompensation|rembours\w*|dédommag\w*|réduction|reembols\w*|devoluci[oó]n\s+del\s+dinero|devolver\s+el\s+dinero|compensaci[oó]n|descuento|rimbors\w*|risarciment\w*|sconto|terugbetal\w*|korting|vergoeding)(?![\p{L}])|환불|보상/iu,
  compensation: /(compensat\w*|entschädig\w*|kompensation|dédommag\w*|compensaci[oó]n|risarciment\w*|vergoeding)|보상/iu,
  discount: /(discounts?|rabatt|preisnachlass|ermäßigung|réduction|descuento|sconto|korting)(?![\p{L}])/iu,
  moneyBack: /money\s+back|geld\s+zurück|how\s+much\s+money/iu,
  /** Urgent: hurry, a phone about to die, a call or flight that cannot wait, the cold. */
  urgent:
    /\b(urgent\w*|asap|hurry|emergency|right\s+now|immediately|battery|freezing|really\s+need\s+it|work\s+call\s+at|call\s+at\s+\d|meeting\s+at\s+\d|flight|dringend|schnell|beeil\w*|notfall|akku|eilig|vite|urgence|rápido|urgente|batería|presto|subito)(?![\p{L}])|\d{1,2}\s?%/iu,
  /** A wish to move: not "the noise is from the other apartment". */
  move: /\b(can|could|may)\s+(we|i)\s+(move|change\s+(rooms?|apartments?))\b|\b(move|moving)\s+(us|me)\b|\b(want|like)\s+to\s+move\b|\b(another|a\s+different)\s+(room|apartment|flat)\b|\b(können|könnten|dürfen)\s+wir\s+(umziehen|in\s+eine\s+andere\s+wohnung)|\bumziehen\b/iu,
  /** A person asked for by name of the thing: "a person", "a human", "call me". */
  person: /\b(person|human|call\s+me|agent|colleague|staff|manager|talk\s+to\s+(someone|somebody)|speak\s+(to|with)\s+(someone|somebody))\b/i,
};

/**
 * A negation that governs the money word itself, right before it in the clause: "I don't want
 * a refund", "we do not need any compensation", "brauche keine Rückerstattung". A
 * negation elsewhere ("The heating doesn't work and I want a refund", "Not happy at all — I want a
 * refund") does not.
 */
const GOVERNED_BEFORE = [
  /\b(don't|do\s+not|doesn't|does\s+not|didn't|did\s+not|won't|will\s+not|never)\s+(really\s+)?(want|need|expect|require|ask\s+for|asking\s+for)\s+(a|an|any|the|my|our|your|some)?\s*$/iu,
  /\b(brauche[n]?|möchte[n]?|will|wollen|erwarte[n]?)\s+(ich\s+|wir\s+)?kein\w*\s*$/iu,
];
/** "no refund needed", "kein Geld zurück nötig": the negation before, "needed" after. */
const NO_BEFORE = /\b(no|kein\w*)\s+$/iu;
const NEEDED_AFTER = /^\s*(needed|necessary|required|nötig|notwendig|erforderlich)\b/iu;
/** A question about the terms ("what is your refund policy"): only this mention, not another ask in the message. */
const TERMS_AFTER = /^\s*(polic(y|ies)|terms|rules|richtlinie\w*|bedingungen)\b/iu;
const MONEY_ALL = new RegExp(PERSON_CALL_WORDS.money.source, "giu");

/**
 * Whether the guest asks for money. Any mention counts unless the negation governs the money
 * word itself or the mention is the name of the terms ("refund policy"); when unsure it is a request
 * (a colleague has "Not a refund request"). The rules concierge and the record of a request while a
 * colleague answers read it the same.
 */
export function asksForMoney(text: string): boolean {
  const t = text.replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g, "'").replace(/\s+/g, " ");
  for (const m of t.matchAll(MONEY_ALL)) {
    const at = m.index ?? 0;
    const clause = t.slice(0, at).split(/[.!?;,:—–]/).at(-1) ?? "";
    const after = t.slice(at + m[0].length, at + m[0].length + 40);
    if (TERMS_AFTER.test(after)) continue;
    if (GOVERNED_BEFORE.some((r) => r.test(clause))) continue;
    if (NO_BEFORE.test(clause) && NEEDED_AFTER.test(after)) continue;
    return true;
  }
  return false;
}

/** What money the guest asks about, for the team's words. */
export function moneyAskOf(text: string): MoneyAsk {
  if (PERSON_CALL_WORDS.compensation.test(text)) return "compensation";
  if (PERSON_CALL_WORDS.discount.test(text)) return "a discount";
  if (PERSON_CALL_WORDS.moneyBack.test(text)) return "money back";
  return "a refund";
}
