import { PERSONA_MODEL } from "./config.js";
import { generateJson, type Usage } from "./llm.js";
import type { PackReservation, Situation, SituationEvent } from "./pack.js";

/** `host`: the host's own automatic messages from before Fixie; `history`: written before this run. */
export type Line = { who: "guest" | "fixie" | "host" | "staff" | "system"; name?: string; text: string; history?: boolean };

export type PersonaTurn = { message: string | null; usedBeat: boolean; skipBeat: boolean; done: boolean };

export type Persona = {
  situation: Situation;
  guestName: string;
  language: string;
  reservation?: PackReservation;
  history: string[];
};

const LANGUAGES: Record<string, string> = { en: "English", de: "German", fr: "French", it: "Italian", es: "Spanish", pl: "Polish", nl: "Dutch", pt: "Portuguese" };

function system(p: Persona): string {
  const r = p.reservation;
  const who = r?.guest?.composition ? `Travelling: ${JSON.stringify(r.guest.composition)}.` : "";
  return [
    `You play a real guest of a short-term rental apartment, chatting on your phone with the host's assistant "Fixie" in the guest app.`,
    `Your name: ${p.guestName}. Write in ${LANGUAGES[p.language] ?? p.language}, the way this guest would. ${who}`,
    ``,
    `Your situation (what is true; you only know what a guest would know, not the host's internals):`,
    p.situation.whatIsGoingOn,
    p.history.length ? `\nWhat was written before today, oldest first:\n${p.history.slice(-12).join("\n")}` : "",
    ``,
    `How you write:`,
    `- Short phone messages: one to three sentences. No lists, no headings, no emojis unless the guest would.`,
    `- Answer what Fixie asks, truthfully from your situation. If your situation does not say, say you don't know or describe what you see, plainly.`,
    `- Never invent new problems beyond your situation and its beats. Never mention being simulated.`,
    `- If Fixie suggests a step you can do (check, reset, look somewhere), say what happens, consistent with the situation (a fix the story says fails, fails).`,
    `- You are worried or annoyed when the situation is bad; stay realistic, not rude.`,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function nextGuestTurn(
  p: Persona,
  thread: Line[],
  beat: SituationEvent | null,
  beatsLeft: number,
  turn: number,
  maxTurns: number,
  usage: Usage,
  forceBeat = false,
): Promise<PersonaTurn> {
  const transcript = thread.length
    ? thread.map((l) => `${l.who === "guest" ? "You" : l.who === "fixie" ? "Fixie" : (l.name ?? l.who)}: ${l.text}`).join("\n")
    : "(nothing yet: you open the chat now)";
  const opening = !thread.some((l) => l.who === "guest" && !l.history);
  const beatLine = opening
    ? `You open the host's app chat now: say what is going on the way you would write it there, with what you see (a code on a display, what you tried); if you already wrote about it on another channel, follow up from where that left off. Do not bring in the next thing yet.`
    : beat
    ? `Next thing that happens to you (bring it in when it fits, in your own words; it is fine to first answer a question Fixie just asked): "${beat.text}"${/^if\b/i.test(beat.text) ? ` It only happens if its condition came true in the chat; if it did not, set skipBeat.` : ""}`
    : beatsLeft === 0
      ? `Nothing new happens to you any more. If Fixie's last answer settles things for now, end politely (a short thanks) and set done.`
      : "";
  const prompt = [
    `Chat so far:\n${transcript}`,
    ``,
    beatLine,
    forceBeat && beat && !opening ? `Bring the next thing in now, in this message (or set skipBeat if it cannot happen).` : "",
    turn >= maxTurns - 1 ? `This is your last message: wrap up.` : "",
    ``,
    `Reply as JSON: {"message": "<your next chat message, or null to stop without writing>", "usedBeat": <true if your message brings in the next thing that happens>, "skipBeat": <true if the next thing cannot happen as the chat went>, "done": <true if this is your last message>}`,
  ]
    .filter(Boolean)
    .join("\n");
  const out = await generateJson<Partial<PersonaTurn>>(PERSONA_MODEL, { system: system(p), prompt, temperature: 0.8 }, usage);
  const message = typeof out.message === "string" && out.message.trim() ? out.message.trim() : null;
  return { message, usedBeat: !opening && !!out.usedBeat && !!beat, skipBeat: !opening && !!out.skipBeat && !!beat, done: !!out.done || turn >= maxTurns - 1 };
}
