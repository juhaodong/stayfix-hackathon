import type { GuestVisit, QuickReply } from "@stayfix/contracts";

/**
 * The visit-booking design's phones as data: Anna's group about the router, Fixie offering
 * times, the visit booked, and the time changed. The guest app's design harness draws them with the
 * real parts; the concierge sends the same shapes (`Message.replies`, `GuestCaseView.visit`).
 */
export type PhoneItem =
  | { kind: "event"; text: string }
  | { kind: "message"; from: "agent" | "staff" | "guest"; who?: string; text: string }
  | { kind: "replies"; replies: QuickReply[]; picked?: string };

export interface Phone {
  title: string;
  sub: string;
  visit?: GuestVisit;
  items: PhoneItem[];
}

const slot = (id: string, label: string, note?: string): QuickReply => ({ id, label, note: note ?? null, kind: "slot" });
const none: QuickReply = { id: "none", label: "None of these work", kind: "none" };
const title = "Neubaugasse 12 · C-148";

const visit: GuestVisit = {
  start: "2026-11-28T09:00:00.000Z",
  end: "2026-11-28T10:00:00.000Z",
  when: "Sat 28 Nov, 10:00–11:00",
  firstName: "Tom",
  role: "technician",
  what: "swaps the router",
  entry: "key",
};

export const PHONES: Record<string, Phone> = {
  "T2-pick": {
    title,
    sub: "Fixie · AI assistant",
    items: [
      { kind: "event", text: "Router swap needed · 14:10" },
      { kind: "message", from: "agent", who: "Fixie", text: "A technician can come to swap the router. It takes about 45 minutes. Which time suits you?" },
      { kind: "replies", replies: [slot("s1", "Today, 16:00–17:00"), slot("s2", "Sat 28 Nov, 10:00–11:00"), slot("s3", "Sat 28 Nov, 14:00–15:00"), none], picked: "s2" },
      { kind: "message", from: "guest", text: "Sat 28 Nov, 10:00–11:00" },
      { kind: "message", from: "agent", who: "Fixie", text: "If you're out then, may the technician let himself in with the key?" },
      {
        kind: "replies",
        replies: [
          { id: "in", label: "I'll be in", kind: "entry" },
          { id: "key", label: "Yes, he may come in", kind: "entry" },
          { id: "no", label: "No, only when I'm in", kind: "entry" },
        ],
      },
    ],
  },
  "T2-booked": {
    title,
    sub: "Fixie · AI assistant · Tom · technician",
    visit,
    items: [
      { kind: "message", from: "guest", text: "Yes, he may come in" },
      { kind: "event", text: "Visit booked · Sat 28 Nov, 10:00–11:00 · 14:12" },
      { kind: "message", from: "agent", who: "Fixie", text: "Booked: Saturday, 10:00–11:00. Tom, a technician, will come. If you're out, he'll use the key and let you know here when he's done." },
      { kind: "event", text: "Tom joined the group · 14:13" },
      { kind: "message", from: "staff", who: "Tom · technician", text: "Hi Anna, see you Saturday. I'll bring a new router." },
    ],
  },
  "T2-change": {
    title,
    sub: "Fixie · AI assistant · Tom · technician",
    items: [
      { kind: "event", text: "Saturday" },
      { kind: "message", from: "agent", who: "Fixie", text: "Reminder: Tom comes today between 10:00 and 11:00." },
      { kind: "message", from: "guest", text: "Can he come later? I'm out until 3." },
      { kind: "message", from: "agent", who: "Fixie", text: "Here are other times before you leave:" },
      { kind: "replies", replies: [slot("s1", "Sat 28 Nov, 15:00–16:00"), slot("s2", "Sun 29 Nov, 08:00–09:00", "before check-out"), none], picked: "none" },
      { kind: "message", from: "guest", text: "None of these work" },
      { kind: "message", from: "agent", who: "Fixie", text: "Okay. Lena, a colleague, will find a time with you here. Your 10:00 visit stays until then." },
      { kind: "event", text: "Lena joined the group · 09:14" },
    ],
  },
};
