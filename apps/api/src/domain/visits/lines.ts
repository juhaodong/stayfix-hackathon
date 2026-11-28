import type { QuickReply, TeamKind } from "@stayfix/contracts";
import { fill, type VisitSettings } from "@stayfix/playbook";

/**
 * What Fixie says to the guest about a visit, one template each, filled from the record. Guest-safe:
 * a role and a name, never a team, a ticket, a cost or anyone else's visit. The values filled in come
 * back as `values`, so a translation masks them.
 */
export type Say = { text: string; values: string[]; replies?: QuickReply[] };

export const ROLE: Record<TeamKind, string> = { property_management: "technician", cleaning: "cleaner", guest_communication: "colleague", guest_experience: "colleague", central_ops: "colleague", finops: "colleague" };

export const ENTRY_REPLIES: QuickReply[] = [
  { id: "entry:in", label: "I'll be in", kind: "entry" },
  { id: "entry:key", label: "Yes, with the key", kind: "entry" },
  { id: "entry:no", label: "No, only when I'm in", kind: "entry" },
];
export const NONE_REPLY: QuickReply = { id: "none", label: "None of these work", kind: "none" };

/** "Sat 28 Nov, 10:00–11:00", in the apartment's zone. */
export function visitWhen(start: Date, end: Date, timeZone: string): string {
  const day = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" }).format(start).replace(/,/g, "");
  const hm = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return `${day}, ${hm(start)}–${hm(end)}`;
}

const comes = (who: string | null, role: string) => (who ? `${who}, a ${role},` : `A ${role}`);

export function offerSay(input: { lines?: VisitSettings["guestLines"]; role: string; who: string | null; options: string[] }): Say {
  const replies: QuickReply[] = [...input.options.map((label, i) => ({ id: `slot:${i}`, label, kind: "slot" as const })), NONE_REPLY];
  const times = input.options.join(" or ");
  if (input.lines?.offer) return { text: fill(input.lines.offer, { slot: times, firstName: input.who ?? `a ${input.role}`, role: input.role }), values: [...(input.who ? [input.who] : []), ...input.options], replies };
  return { text: `${comes(input.who, input.role)} can come ${times}. Which works for you?`, values: [...(input.who ? [input.who] : []), ...input.options], replies };
}

export function entryAskSay(role: string): Say {
  return { text: `If you're out then, may the ${role} come in with the key?`, values: [], replies: ENTRY_REPLIES };
}

export function bookedSay(input: { lines?: VisitSettings["guestLines"]; when: string; who: string | null; role: string; entry: "guest_in" | "key" | null }): Say {
  const name = input.who ?? `a ${input.role}`;
  const main = input.lines?.booked ? fill(input.lines.booked, { slot: input.when, firstName: name, role: input.role }) : `Booked: ${input.when}. ${input.who ? comes(input.who, input.role) : `A ${input.role}`} will come.`;
  const entry = input.entry === "key" ? ` If you're out, they will use the key and let you know here when the work is done.` : input.entry === "guest_in" ? " Please be in then: nobody comes in without you." : "";
  return { text: `${main}${entry}`, values: [input.when, ...(input.who ? [input.who] : [])] };
}

export function reminderSay(input: { lines?: VisitSettings["guestLines"]; who: string | null; role: string; from: string; to: string }): Say {
  const name = input.who ?? `the ${input.role}`;
  const text = input.lines?.reminder ? fill(input.lines.reminder, { firstName: name, from: input.from, to: input.to }) : `Reminder: ${name} comes today between ${input.from} and ${input.to}.`;
  return { text, values: [...(input.who ? [input.who] : []), input.from, input.to] };
}

export function enteredSay(who: string | null): Say {
  return { text: `${who ?? "The technician"} came, nobody was in, so they used the key and will let you know here when the work is done.`, values: who ? [who] : [] };
}

export function missedSay(who: string | null, personLine: string | null): Say {
  const line = (personLine ?? "A colleague will find a new time with you here.").replace(/will answer you here\.$/, "will find a new time with you here.");
  return { text: `${who ?? "The technician"} came and nobody was in. ${line}`, values: who ? [who] : [] };
}

export function handedSay(personLine: string | null, keeps: string | null): Say {
  const line = (personLine ?? "A colleague from our team will find another time with you here.").replace(/will answer you here\.$/, "will find another time with you here.");
  return { text: `Okay. ${line}${keeps ? ` Your visit on ${keeps} stays until then.` : ""}`, values: keeps ? [keeps] : [] };
}

/** The guest moved: the visit they were told about stays with the old apartment. */
export function movedSay(input: { address: string; when: string | null }): Say {
  const what = input.when ? `The visit on ${input.when} at ${input.address}` : `The visit at ${input.address}`;
  return { text: `${what} no longer concerns you: our team takes care of it there.`, values: input.when ? [input.when, input.address] : [input.address] };
}
