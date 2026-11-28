import type { Message, MoveQuestion, RelocationOption } from "@stayfix/contracts";

import { api } from "./api";

/**
 * The question for "Ask the guest first" on a move suggestion, written by the api from facts: why,
 * the apartment by its name and address, how big, and that the rest stays the same. Never an
 * apartment code: when the api can't answer, a plain question the person completes.
 */
export async function moveQuestionFor(conversationId: string, unitCode: string, guest: string): Promise<string> {
  try {
    return (await api<MoveQuestion>(`/conversations/${conversationId}/move-question?unit=${encodeURIComponent(unitCode)}`)).text;
  } catch {
    return `Hi ${guest}, the repair takes longer than planned. We could move you to another apartment for the rest of your stay; everything else about your booking stays the same. Shall we?`;
  }
}

/**
 * Has the guest been asked about moving to this suggestion's apartment? Asked means the
 * question this console prepared for that apartment was sent: a colleague's message to the guest
 * (not a team note) that contains the exact text "Ask <guest> first" put in the box (kept for the
 * tab's session). After a reload without that note, a colleague's message to the guest sent after the
 * suggestion was written that names the apartment and its address together, the way the api's
 * question writes them ("<name>, <address>"). Not the name alone (names repeat across apartments),
 * not the address alone (it is the building's). Asked is not agreed: what the guest answered is for
 * the person to read.
 */
export function wasAskedAboutMove(
  messages: readonly Message[] | undefined,
  conversationId: string,
  unitCode: string,
  option: Pick<RelocationOption, "name" | "address"> | undefined,
  suggestedAt: string,
): boolean {
  if (!messages) return false;
  const prepared = preparedQuestions(conversationId, unitCode);
  const where = option ? norm(`${option.name}, ${option.address}`) : null;
  return messages.some((m) => {
    if (m.role !== "staff" || m.internal) return false;
    const text = norm(m.text);
    if (prepared.some((q) => text.includes(q))) return true;
    return !!where && Date.parse(m.createdAt) >= Date.parse(suggestedAt) && text.includes(where);
  });
}

const norm = (t: string) => t.replace(/\s+/g, " ").trim();
const preparedKey = (conversationId: string, unitCode: string) => `stayfix-ops-move-question:${conversationId}:${unitCode}`;
function preparedQuestions(conversationId: string, unitCode: string): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(preparedKey(conversationId, unitCode)) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
/** The question "Ask the guest first" put in the box, kept so it can be recognised once sent. */
export function rememberMoveQuestion(conversationId: string, unitCode: string, text: string) {
  try {
    const all = [...new Set([...preparedQuestions(conversationId, unitCode), norm(text)])].slice(-5);
    sessionStorage.setItem(preparedKey(conversationId, unitCode), JSON.stringify(all));
  } catch {
    // Storage blocked: the thread alone decides.
  }
}
