import type { CaseCard, PanelCase, CaseStage, CopilotSuggestion, FixStep, Message, RelocationOption, RoomMember } from "@stayfix/contracts";

import { at, CARDS } from "./board";
import { documentsFor } from "./docs";

/** The design's sample cases, as the api would send them. */

const LENA: RoomMember = { id: "lena", name: "Lena Meyer" };
const HANNES: RoomMember = { id: "hannes", name: "Hannes Haas" };
const ERIK: RoomMember = { id: "erik", name: "Erik Lange" };

const STAGES: CaseStage[] = ["reported", "assigned", "in_progress", "fixed", "confirmed"];
const LABEL: Record<CaseStage, string> = { reported: "Reported", assigned: "Assigned", in_progress: "In progress", fixed: "Fixed", confirmed: "Confirmed" };

type Step = PanelCase["fix"]["steps"][number];
type StepIn = Partial<Step> & { state: FixStep["state"] };
/** Five steps in stage order on one ticket; anything not given is still to do. */
const steps = (ticketId: string, ticketKey: string, given: StepIn[]): Step[] =>
  STAGES.map((stage, i) => ({
    stage,
    label: LABEL[stage],
    at: null,
    note: null,
    detail: null,
    ticketId,
    ticketKey,
    actions: [],
    ...(given[i] ?? { state: "todo" as const }),
  }));

/** `documents` reads the documents fixtures each time, so a decision there shows in the case (its tab's dot, the Fix tab). */
const detail = (c: CaseCard, d: Partial<PanelCase> & Pick<PanelCase, "subtitle" | "status">): PanelCase =>
  Object.defineProperty(baseDetail(c, d), "documents", { get: () => documentsFor(c.caseId), enumerable: true });
const baseDetail = (c: CaseCard, d: Partial<PanelCase> & Pick<PanelCase, "subtitle" | "status">): PanelCase => ({
  card: c,
  conversationId: c.caseId.replace("case_", "conv_"),
  mode: "agent",
  statusTone: "plain",
  members: [],
  assignee: null,
  unitId: `unit_${c.place.toLowerCase()}`,
  unitCode: c.place,
  fix: { callouts: [], steps: steps(`tkt_${c.caseId.slice(5)}`, "SF-300", [{ state: "now", at: c.updatedAt }]), next: [] },
  documents: [],
  ...d,
});

export const DETAILS: Record<string, PanelCase> = {
  case_wifi: detail(CARDS.wifi, {
    mode: "assisted",
    subtitle: "Anna Nguyen · VIE-NEU-101 · here until Friday",
    status: "Waiting for you",
    statusTone: "waiting",
    members: [LENA],
    assignee: LENA,
    fix: {
      callouts: [],
      steps: steps("tkt_wifi", "SF-301", [
        { state: "done", at: at("22:05"), detail: "Anna told Fixie the Wi-Fi is down. Restarting the router twice did not help." },
        { state: "done", at: at("22:14"), detail: "Guest Communication. You took it when Anna asked for a person." },
        { state: "stuck", note: "6 minutes over", detail: "The playbook gives 30 minutes once a guest asks for a person. That was 22:44.", actions: ["mark_fixed", "set_eta"] },
        { state: "todo" },
        { state: "todo", label: "Confirmed by Anna" },
      ]),
      next: [],
    },
  }),
  case_lift: detail(CARDS.lift, {
    subtitle: "Lindenstraße 112 · 2 guests arrive tomorrow",
    unitId: "unit_ber-lin-401",
    unitCode: "BER-LIN-401",
    status: "Blocked",
    statusTone: "stuck",
    members: [LENA, ERIK],
    fix: {
      callouts: [
        {
          kind: "owner_approval",
          ticketId: "tkt_lift",
          ownerName: "K. Brandt",
          limitEur: 300,
          approval: { ownerId: "o_brandt", status: "pending", amountEur: 640, reason: "New door sensor with fitting", requestedAt: at("19:40"), decidedAt: null, note: null },
        },
      ],
      steps: steps("tkt_lift", "SF-302", [
        { state: "done", at: at("16:10"), detail: "Found by Building services on the weekly round." },
        { state: "done", at: at("16:20"), detail: "Erik Lange took it." },
        { state: "stuck", label: "Blocked", note: "since 19:40", detail: "A new door sensor." },
      ]),
      next: [],
    },
  }),
  case_water: detail(CARDS.water, {
    mode: "assisted",
    subtitle: "Mei Rossi · BER-MIT-101 · checks out tomorrow 11:00",
    status: "In progress",
    members: [LENA, HANNES],
    assignee: LENA,
    fix: {
      callouts: [{ kind: "nothing_needed", body: "Fixie tells Mei when Hannes arrives, and asks her to confirm once it is fixed." }],
      steps: steps("tkt_water", "SF-303", [
        { state: "done", at: at("22:31"), detail: "Mei told Fixie the boiler shows a red light. The reset from the playbook did not help." },
        { state: "done", at: at("22:33"), detail: "Maintenance Berlin. Hannes accepted it." },
        { state: "now", note: "arrives 23:09", detail: null, actions: ["mark_fixed", "set_eta"] },
        { state: "todo" },
        { state: "todo", label: "Confirmed by Mei" },
      ]),
      next: [{ ticketId: "tkt_water_check", ticketKey: "SF-308", title: "Check hot water before the next arrival", line: "Local team Berlin. Due tomorrow 14:00, the next guest arrives at 15:00." }],
    },
  }),
  case_bath: detail(CARDS.bath, {
    subtitle: "Anna Rossi · BER-KRZ-102 · here until Sunday",
    status: "In progress",
    fix: {
      callouts: [
        {
          kind: "suggestion",
          title: "Fixie suggests moving the guest",
          body: "Marta cannot be there before 23:39 and Anna has two small children with her. BER-KRZ-204, same building, is free tonight and ready. Fixie has the offer written. Nothing moves until Anna says yes.",
          suggestion: {
            id: "sug_bath",
            caseId: "case_bath",
            ticketId: null,
            change: { kind: "relocate", unitCode: "BER-KRZ-204" },
            reason: "The cleaner cannot come before 23:39 and the guest has small children.",
            status: "pending",
            createdBy: { type: "agent", agentId: "dispatcher" },
            createdAt: at("22:42"),
            resolvedBy: null,
            resolvedAt: null,
            resultTicketId: null,
          },
        },
      ],
      steps: steps("tkt_bath", "SF-304", [
        { state: "done", at: at("22:20"), detail: "Anna sent two photos: hair in the shower, no towels." },
        { state: "done", at: at("22:24"), detail: "Cleaning Berlin. Marta accepted it." },
        { state: "now", note: "arrives 23:39", detail: "Marta is finishing another apartment first." },
        { state: "todo" },
        { state: "todo", label: "Confirmed by Anna" },
      ]),
      next: [{ ticketId: "tkt_bath_check", ticketKey: "SF-309", title: "Quality check on the last clean", line: "Local team Berlin. Due in 2 days." }],
    },
  }),
  case_keypad: detail(
    { ...CARDS.keypad, stage: "confirmed", closedAt: at("21:52"), line: "Fixed and confirmed in 40 minutes." },
    {
      subtitle: "Yuki Schmidt · MUC-SCH-102 · Isar Homes",
      status: "Closed",
      fix: {
        callouts: [],
        steps: steps("tkt_keypad", "SF-305", [
          { state: "done", at: at("21:12"), detail: "Yuki told Fixie the keypad does not accept her code." },
          { state: "done", at: at("21:14"), detail: "Isar Homes Maintenance. David accepted it." },
          { state: "done", at: at("21:30"), detail: "David reset the keypad." },
          { state: "done", at: at("21:50") },
          { state: "done", at: at("21:52"), label: "Confirmed by Yuki" },
        ]),
        next: [],
      },
    },
  ),
  case_dish: detail(CARDS.dish, {
    subtitle: "BER-MIT-205 · empty until Saturday",
    status: "Reported",
    fix: {
      callouts: [
        {
          kind: "unassigned",
          ticketId: "tkt_dish",
          body: "Found at check-out cleaning: water under the dishwasher after the cycle.",
          candidates: [
            { name: "Tom Weber", note: "Free tomorrow from 8:00" },
            { name: "Hannes Haas", note: "On the boiler at BER-MIT-101 until about 23:40" },
          ],
        },
      ],
      steps: steps("tkt_dish", "SF-306", [{ state: "now", at: at("18:05"), detail: "Maintenance Berlin.", actions: ["assign", "take"] }]),
      next: [],
    },
  }),
  case_heat: detail(CARDS.heat, {
    subtitle: "Lukas Bauer · MUC-SCH-305 · Isar Homes",
    status: "Assigned",
    fix: {
      callouts: [{ kind: "nothing_needed", body: "Fixie reminds Lukas tomorrow morning that David comes at 10:00." }],
      steps: steps("tkt_heat", "SF-307", [
        { state: "done", at: at("20:05"), detail: "Lukas told Fixie the radiator knocks at night." },
        { state: "now", note: "tomorrow 10:00", detail: "Isar Homes Maintenance.", actions: ["set_eta"] },
      ]),
      next: [],
    },
  }),
};

/** The lift once the owner said yes: what the calm board's lift opens to. */
export const LIFT_APPROVED: PanelCase = {
  ...DETAILS.case_lift!,
  status: "In progress",
  statusTone: "plain",
  card: { ...CARDS.lift, needsYou: null, stage: "in_progress", line: "The owner approved. Erik fits the sensor tomorrow at 9:00." },
  fix: {
    callouts: [
      {
        kind: "owner_approval",
        ticketId: "tkt_lift",
        ownerName: "K. Brandt",
        limitEur: 300,
        approval: { ownerId: "o_brandt", status: "approved", amountEur: 640, reason: "New door sensor with fitting", requestedAt: at("19:40"), decidedAt: at("20:15"), note: null },
      },
    ],
    steps: steps("tkt_lift", "SF-302", [
      { state: "done", at: at("16:10"), detail: "Found by Building services on the weekly round." },
      { state: "done", at: at("16:20"), detail: "Erik Lange took it." },
      { state: "now", note: "tomorrow 9:00", detail: "The sensor arrives in the morning.", actions: ["mark_fixed", "set_eta"] },
    ]),
    next: [],
  },
};

/** Closed today: a short record each. */
for (const c of [CARDS.fuse, CARDS.towels, CARDS.keycard]) {
  DETAILS[c.caseId] = detail(c, {
    subtitle: `${c.guestName} · ${c.place}`,
    status: "Closed",
    fix: { callouts: [], steps: steps(`tkt_${c.caseId.slice(5)}`, "SF-290", STAGES.map(() => ({ state: "done" as const, at: c.closedAt }))), next: [] },
  });
}

let seq = 0;
const msg = (conversationId: string, m: Partial<Message> & Pick<Message, "role" | "text" | "createdAt">): Message => ({
  id: `msg_${conversationId}_${++seq}`,
  conversationId,
  author: null,
  attachments: [],
  ...m,
  internal: !!m.internal,
  audience: m.audience ?? (m.privateTo ? "private" : m.internal ? "team" : "everyone"),
});
const fixieAuthor = { id: "fixie", name: "Fixie" };
const lenaAuthor = { id: "lena", name: "Lena Meyer" };

export const MESSAGES: Record<string, Message[]> = {
  conv_wifi: [
    msg("conv_wifi", { role: "guest", text: "The Wi-Fi is down and I have a work call at 9.", createdAt: at("22:05") }),
    msg("conv_wifi", { role: "agent", text: "Sorry, Anna. Could you unplug the router for 10 seconds and plug it back in?", createdAt: at("22:05") }),
    msg("conv_wifi", { role: "guest", text: "Did that twice. Still nothing. Can I talk to a real person please?", createdAt: at("22:14") }),
    msg("conv_wifi", { role: "guest", text: "Still not working, and my call starts at 9.", createdAt: at("22:15") }),
  ],
  conv_water: [
    msg("conv_water", { role: "guest", text: "There is no hot water in the shower. The boiler shows a red light.", createdAt: at("22:31") }),
    msg("conv_water", { role: "agent", text: "Sorry about that, Mei. I have sent a technician for the boiler and will tell you when they are on the way.", createdAt: at("22:31") }),
    msg("conv_water", { role: "system", internal: true, text: "Mei asked for a person. Lena Meyer joined.", createdAt: at("22:38") }),
    msg("conv_water", { role: "staff", text: "Hi Mei, I’m Lena. The technician should be with you around 23:09.", author: lenaAuthor, createdAt: at("22:39") }),
    msg("conv_water", { role: "staff", internal: true, text: "@maintenance the guest is home until 23:30.", author: lenaAuthor, createdAt: at("22:44") }),
    msg("conv_water", {
      role: "staff",
      internal: true,
      text: "On my way, 20 minutes. I have a spare heating element with me.",
      author: { id: "hannes", name: "Hannes" },
      createdAt: at("22:46"),
    }),
  ],
  conv_bath: [
    msg("conv_bath", {
      role: "guest",
      text: "We just arrived and the bathroom is dirty. Hair in the shower, and there are no towels.",
      attachments: [
        { id: "att_bath_1", mediaType: "image/jpeg" },
        { id: "att_bath_2", mediaType: "image/jpeg" },
      ],
      createdAt: at("22:20"),
    }),
    msg("conv_bath", { role: "agent", text: "I’m sorry, Anna, that is not how it should be. I have asked our cleaning team to come now and bring fresh towels.", createdAt: at("22:20") }),
    msg("conv_bath", { role: "system", internal: true, text: "Cleaning Berlin accepted. Marta arrives around 23:39.", createdAt: at("22:24") }),
    msg("conv_bath", { role: "agent", text: "Marta from our cleaning team will be with you around 23:39. I’ll tell you if that changes.", createdAt: at("22:25") }),
    msg("conv_bath", { role: "guest", text: "Ok. The kids are tired, please hurry.", createdAt: at("22:41") }),
  ],
  conv_keypad: [
    msg("conv_keypad", { role: "guest", text: "The keypad does not accept my code.", createdAt: at("21:12") }),
    msg("conv_keypad", { role: "agent", text: "Sorry, Yuki. I have asked our technician to reset it. He is close by.", createdAt: at("21:12") }),
    msg("conv_keypad", { role: "system", internal: true, text: "Isar Homes Maintenance accepted. David arrives around 21:30.", createdAt: at("21:14") }),
    msg("conv_keypad", { role: "system", internal: true, text: "David marked it as fixed at 21:50.", createdAt: at("21:50") }),
    msg("conv_keypad", { role: "agent", text: "David says the keypad is fixed. Is the door working now?", createdAt: at("21:50") }),
    msg("conv_keypad", { role: "guest", text: "Yes we are in, thank you!", createdAt: at("21:52") }),
  ],
  conv_lift: [
    msg("conv_lift", { role: "staff", internal: true, text: "Door sensor is dead. New one is €640 with fitting.", author: { id: "erik", name: "Erik" }, createdAt: at("19:38") }),
    msg("conv_lift", { role: "staff", internal: true, text: "That is above the owner’s €300 limit. I sent K. Brandt the approval to sign.", author: fixieAuthor, createdAt: at("19:40") }),
  ],
};

// Guests only chatting with Fixie: no case, nothing to fix.
MESSAGES.conv_checkout = [
  msg("conv_checkout", { role: "guest", text: "Hi! Could we check out a bit later on Sunday? Our train is at 15:00.", createdAt: at("22:12") }),
  msg("conv_checkout", { role: "agent", text: "Of course, Omar. Check-out at 12:00 instead of 10:00 is possible for €20. Shall I book it for you?", createdAt: at("22:12") }),
];
MESSAGES.conv_parking = [
  msg("conv_parking", { role: "guest", text: "Where can I park the car tonight?", createdAt: at("21:40") }),
  msg("conv_parking", { role: "agent", text: "The garage at Schellingstraße 40 is 3 minutes on foot and open all night. Guests pay €14 a day with the code in your app.", createdAt: at("21:40") }),
];

export const COPILOT: Record<string, string> = {
  conv_wifi: "Hi Anna, I’m Lena. I’m checking the line with our provider right now and will write again within 15 minutes.",
  conv_water: "Hi Mei, Hannes is on his way and should be with you around 23:09.",
  conv_bath: "Anna, I can move you to a clean apartment next door right now. Would that help?",
};

/** What the rules would draft: written for the facts, not the guest's last words (shown only without a model). */
export const RULES_DRAFT: Record<string, string> = {
  conv_wifi: "I'm looking into this now and will write again here shortly.",
  conv_water: "The technician has the boiler. It takes longer than planned; I'll tell you here as soon as there is a new time.",
};

/** How long the fixtures' model takes to write its draft (`?fixture=nomodel`: no model at all). */
export const MODEL_DELAY_MS = 6_000;

/**
 * `?source=rules` answers at once with the rules draft and, with a model, `refining: true` (the
 * console then says Fixie is writing); the model's draft comes `MODEL_DELAY_MS` later.
 */
export const copilotFor = async (conversationId: string, source: string | null, withModel = true): Promise<CopilotSuggestion> => {
  const base = {
    conversationId,
    basedOnMessageId: MESSAGES[conversationId]?.at(-1)?.id ?? null,
    nextStep: { label: "Answer the guest", why: "They are waiting for a person." },
    watchOuts: [],
    actions: [],
  };
  const rules = RULES_DRAFT[conversationId] ?? COPILOT[conversationId] ?? "";
  if (source === "rules" || !withModel) return { ...base, suggestedReply: rules, source: "rules", ...(withModel ? { refining: true } : {}) };
  await new Promise((r) => setTimeout(r, MODEL_DELAY_MS));
  return { ...base, suggestedReply: COPILOT[conversationId] ?? "", source: "model" };
};

/** The move question the api writes from facts. */
export const moveQuestionFixture = (conversationId: string, unit: string) => {
  const o = RELOCATION.find((x) => x.code === unit || x.unitId === unit) ?? RELOCATION[0]!;
  const guest = conversationId === "conv_water" ? "Mei" : conversationId === "conv_bath" ? "Anna" : "there";
  const why = conversationId === "conv_water" ? "the repair of the boiler takes longer than planned, and we don't have a time for it yet." : "the work is not fixed yet: a cleaner is expected at 23:39.";
  return {
    text: `Hi ${guest}, ${why} We can move you tonight to ${o.name}, ${o.address}${o.sameBuilding ? " (in the same building)" : ""}: ${o.bedrooms} bedrooms, sleeps up to ${o.maxGuests}, free for the rest of your stay. Everything else about your booking stays the same. Shall we?`,
  };
};

export const RELOCATION: RelocationOption[] = [
  { unitId: "unit_krz_204", code: "BER-KRZ-204", name: "Kreuzberg 204", address: "Oranienstraße 18, 2nd floor", bedrooms: 2, maxGuests: 4, sameBuilding: true, openIssues: 0 },
  { unitId: "unit_krz_301", code: "BER-KRZ-301", name: "Kreuzberg 301", address: "Oranienstraße 18, 3rd floor", bedrooms: 1, maxGuests: 2, sameBuilding: true, openIssues: 1 },
];

/** Links to a job name a ticket: SF-… → its case. */
export const TICKET_CASE: Record<string, string> = {
  "SF-301": "case_wifi",
  "SF-302": "case_lift",
  "SF-303": "case_water",
  "SF-304": "case_bath",
  "SF-305": "case_keypad",
  "SF-306": "case_dish",
};


/**
 * The closed cases Fixie learned from (fixtures/playbooks.ts): nine guests whose hob would not turn
 * on, six whose boiler showed F28. "See the cases" on a proposal lists these, and each opens.
 */
const LEARNED_FROM: { prefix: string; title: string; line: (guest: string) => string; places: string[]; guests: string[] }[] = [
  {
    prefix: "case_hob",
    title: "Hob will not turn on",
    line: (g) => `The child lock was on. ${g} turned the hob on after a minute.`,
    places: ["BER-MIT-101", "BER-KRZ-102", "BER-KRZ-204", "VIE-NEU-101", "VIE-NEU-203", "BER-MIT-205", "BER-LIN-302", "MUC-SCH-204", "BER-LIN-401"],
    guests: ["Sofia Lind", "Omar Haddad", "Priya Nguyen", "Lukas Bauer", "Mateo Schmidt", "Ana Costa", "Jonas Weber", "Emma Vogel", "Kenji Sato"],
  },
  {
    prefix: "case_f28",
    title: "No hot water, boiler shows F28",
    line: (g) => `The reset did not help. A technician refilled the boiler; ${g} confirmed.`,
    places: ["BER-MIT-101", "BER-KRZ-102", "BER-MIT-205", "VIE-NEU-203", "BER-KRZ-204", "BER-LIN-302"],
    guests: ["Clara Meyer", "Ravi Patel", "Lea Hoffmann", "Tom Becker", "Ines Duarte", "Noah Klein"],
  },
];
export const LEARNED_CASE_IDS: Record<string, string[]> = {};
for (const g of LEARNED_FROM) {
  LEARNED_CASE_IDS[g.prefix] = [];
  g.places.forEach((place, i) => {
    const id = `${g.prefix}_${i + 1}`;
    const closedAt = at("19:00", -3 - i * 3);
    const card: CaseCard = {
      caseId: id,
      origin: "guest",
      title: g.title,
      place,
      guestName: g.guests[i]!,
      managerId: place.startsWith("MUC") ? "m_isar" : "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
      stage: "confirmed",
      line: g.line(g.guests[i]!.split(" ")[0]!),
      needsYou: null,
      answering: "ai",
      closedAt,
      solvedByFixie: g.prefix === "case_hob" && i < 7,
      updatedAt: closedAt,
    } as CaseCard;
    DETAILS[id] = detail(card, {
      subtitle: `${g.guests[i]} · ${place}`,
      status: "Closed",
      fix: {
        callouts: [],
        steps: steps(`tkt_${id.slice(5)}`, `SF-${200 + i}`, [
          { state: "done", at: at("18:20", -3 - i * 3) },
          { state: "done", at: at("18:25", -3 - i * 3) },
          { state: "done", at: at("18:40", -3 - i * 3) },
          { state: "done", at: at("18:55", -3 - i * 3) },
          { state: "done", at: closedAt },
        ]),
        next: [],
      },
    });
    LEARNED_CASE_IDS[g.prefix]!.push(id);
  });
}
