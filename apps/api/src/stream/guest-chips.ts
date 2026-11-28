import { isDanger } from "@stayfix/playbook";
import { STARTER_CHIPS, type GuestCaseView, type GuestChip, type GuestPresence, type Message } from "@stayfix/contracts";

/**
 * The quick replies the api offers the guest now, by id; the guest app shows them in its
 * language. They answer what the last message to the guest asks: nothing after a colleague's
 * message, except the confirm question's two answers, which stay while that question is open whoever
 * spoke since (the guest's yes or no counts whoever is answering); "worked / not / a person" while steps are being tried;
 * "how long / a person" while someone is to come; the starters while the chat is empty; for a danger
 * only the confirm answers. A tapped id is
 * trusted only if it is one of these.
 */
export function offeredChips(input: { view: GuestCaseView | null; presence: GuestPresence; said: Pick<Message, "role" | "audience">[] }): GuestChip[] {
  const { view, presence } = input;
  const visible = input.said.filter((m) => m.audience === "everyone" && m.role !== "system");
  if (!view) return visible.length ? [] : STARTER_CHIPS;
  if (view.stage === "fixed" || view.stage === "moved") return [];
  if (view.stage === "confirm") return ["confirm_yes", "confirm_no"];
  const last = visible.findLast((m) => m.role === "agent" || m.role === "staff");
  if (last?.role === "staff") return [];
  const personAsked = (presence.asked?.length ?? 0) > 0 || presence.people.length > 0;
  const person: GuestChip[] = personAsked ? [] : ["person"];
  // A danger: nothing to tap under "leave the apartment now". No "how long" (the status line
  // says when someone is on the way) and no "a person" (one is called at once); only the answers to
  // "is it gone?" once it is asked (above).
  if (isDanger(view.playbookId)) return [];
  if (view.tryingSteps ?? (view.status === "triage" || view.status === "self_serve")) return ["worked", "not_working", ...person];
  if (view.stage === "visit") return ["how_long", ...person];
  return [];
}
