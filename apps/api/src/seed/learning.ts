import { guestJoins, joinRoom } from "../domain/room.js";
/**
 * Closed cases for the playbooks that learn: the history Fixie learns from. Two patterns,
 * so one learning run proposes the two things of the design:
 *  - nine "anything else" cases about a hob that will not turn on: in seven the child lock was on
 *    and the guest fixed it once told how, two needed an electrician → a new playbook;
 *  - six hot-water cases where the guest mentioned F28 and the reset did not help → a change.
 *
 * These cases are history, so they are written directly with back-dated times (rows and their
 * events), not through the services: nothing reacts to them, no guest stream.
 * They sit on past stays (completed reservations) without a conversation in the pack.
 */
import { nextCaseKey } from "../domain/cases.service.js";
import type { EntityManager, MikroORM } from "@mikro-orm/postgresql";
import type { Actor, CaseStatus, DomainEvent, RoomMember, TicketStatus } from "@stayfix/contracts";
import { newId } from "../domain/ids.js";
import { CAST } from "./cast.js";
import { DEMO } from "./demo.js";
import { CaseSchema, ConversationSchema, DecisionSchema, EventSchema, MessageSchema, ReservationSchema, PersonSchema, TicketSchema, type Reservation } from "../entities/index.js";
import { actorStaffId } from "../domain/people.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const guest: Actor = { type: "guest" };
const lena: Actor = CAST.lena;
const LENA: RoomMember = { id: CAST.lena.staffId, name: CAST.lena.name };
/** Who took the repair, by city: the technician company the pack names for that city. */
const TECHNICIAN: Record<string, Actor> = {
  Berlin: CAST.kowalczyk,
  Wien: CAST.wagner,
};
const system: Actor = { type: "system" };

type Line = { after: number; role: "guest" | "agent" | "staff"; text: string; internal?: boolean };
interface Story {
  playbookId: string;
  summary: string;
  severity: "medium" | "high";
  lines: Line[];
  /** Case status moves, minutes after the report. */
  moves: { after: number; to: CaseStatus }[];
  tickets: { after: number; done: number; team: "guest_communication" | "property_management"; title: string; step: string | null; guestFacing: boolean; by: Actor | "technician"; note: string }[];
  /** A refund given for the trouble, minutes after the report: by the team within the limit, by a lead above it. */
  refund?: { after: number; cents: number; decider: "team" | "lead" };
}

const OTHER_ACK = "Thanks for letting us know.";
const OTHER_ESCALATED = "I've passed this to a colleague. I'll tell you here as soon as someone has it.";

/** A hob with the child lock on: Lena tells the guest how, it works. */
function childLock(summary: string, report: string, tip: string, thanks: string): Story {
  return {
    playbookId: "other",
    summary,
    severity: "medium",
    lines: [
      { after: 0, role: "guest", text: report },
      { after: 0.2, role: "agent", text: `${OTHER_ACK} ${OTHER_ESCALATED}` },
      { after: 6, role: "staff", text: tip },
      { after: 9, role: "guest", text: thanks },
    ],
    moves: [
      { after: 1, to: "escalated" },
      { after: 10, to: "resolved" },
    ],
    tickets: [{ after: 1, done: 10, team: "guest_communication", title: `Guest needs help: ${summary}`, step: "human_review", guestFacing: false, by: lena, note: "Child lock was on, guest switched it off" }],
  };
}

/** A hob that really is broken: no lock, no power, an electrician goes. */
function electrician(summary: string, report: string, reply: string, fix: string): Story {
  return {
    playbookId: "other",
    summary,
    severity: "medium",
    lines: [
      { after: 0, role: "guest", text: report },
      { after: 0.2, role: "agent", text: `${OTHER_ACK} ${OTHER_ESCALATED}` },
      { after: 5, role: "staff", text: "Hi, Lena here. Is there a lock symbol on the display? If so, hold it for 4 seconds." },
      { after: 8, role: "guest", text: reply },
      { after: 10, role: "staff", text: "Thanks for checking. I'm sending an electrician, he'll be with you within a few hours." },
      { after: 200, role: "guest", text: "The electrician fixed it, thanks." },
    ],
    moves: [
      { after: 1, to: "escalated" },
      { after: 12, to: "in_progress" },
      // A minute after the guest's thanks: the case closed on it, so the guest waits for nothing.
      { after: 201, to: "resolved" },
    ],
    tickets: [
      { after: 1, done: 10, team: "guest_communication", title: `Guest needs help: ${summary}`, step: "human_review", guestFacing: false, by: lena, note: "No lock symbol, no power: electrician needed" },
      { after: 10, done: 190, team: "property_management", title: "Hob has no power", step: null, guestFacing: true, by: "technician", note: fix },
    ],
  };
}

/** No hot water, the boiler shows F28: the reset does nothing, a technician has to come. */
function f28(summary: string, report: string, tried: string, wait: number, fix: string): Story {
  return {
    playbookId: "no_hot_water",
    summary,
    severity: "high",
    lines: [
      { after: 0, role: "guest", text: report },
      {
        after: 0.2,
        role: "agent",
        text: "Sorry about the cold water. Let's get it sorted. Most of the time a boiler reset fixes it: press and hold the reset button for 5 seconds, wait 2 minutes, then run the hot tap.",
      },
      { after: wait, role: "guest", text: tried },
      { after: wait + 0.2, role: "agent", text: "Thanks for trying. I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way." },
      { after: wait + 150, role: "guest", text: "Hot water is back, thank you." },
    ],
    moves: [
      { after: 1, to: "self_serve" },
      { after: wait, to: "escalated" },
      { after: wait + 20, to: "in_progress" },
      { after: wait + 151, to: "resolved" },
    ],
    tickets: [{ after: wait, done: wait + 140, team: "property_management", title: "No hot water", step: "fix_boiler", guestFacing: true, by: "technician", note: fix }],
  };
}

export const LEARNING_STORIES: Story[] = [
  childLock("Hob will not turn on", "The hob won't turn on. Nothing happens when I touch it.", "Hi, Lena here. That sounds like the child lock: hold the key symbol for 4 seconds until it beeps, then turn on a ring.", "That was it, it works now. Thank you!"),
  childLock("Hob will not turn on", "Hi, the stove top doesn't work, the hob stays off.", "Hi, it's Lena. The child lock is probably on. Press and hold the key symbol for 4 seconds, it beeps once it's off.", "Yes!! Working, thanks."),
  childLock("Hob will not turn on", "We can't cook, the hob will not switch on.", "Hi, Lena from guest support. Please check the child lock: hold the lock key for a few seconds until it beeps.", "Perfect, it's on now."),
  childLock("Hob won't switch on", "The induction hob is dead, only a small L on the display.", "Hi, Lena here. The L means the child lock is on. Hold the key symbol for 4 seconds and it goes away.", "Great, that worked."),
  childLock("Induction hob does not react", "Kochfeld geht nicht an, nothing reacts.", "Hi, I'm Lena. The child lock is on, that's why it doesn't react. Hold the key symbol for 4 seconds.", "Danke, works now!"),
  childLock("Hob will not turn on", "The hob won't heat up, the buttons do nothing.", "Hi, Lena here. Most likely the child lock: hold the key symbol for 4 seconds until you hear a beep.", "Thank you, all good."),
  childLock("Kitchen hob not working", "The hob is not working, there is a key sign blinking.", "Hi, it's Lena. The blinking key is the child lock. Hold it for 4 seconds and the hob works again.", "Ah, thanks, it works."),
  electrician("Hob will not turn on", "The hob will not turn on, the display stays completely dark.", "No symbol at all. The kitchen lights are off too.", "Fuse of the kitchen circuit had tripped and was faulty, replaced it."),
  electrician("Hob dead, no display", "Our hob is dead, not even the display comes on.", "No, nothing on the display. The oven doesn't work either.", "Loose wire at the hob connection, fixed and tested."),
  { ...f28("No hot water, boiler shows F28", "There's no hot water. The boiler display says F28.", "I held the reset button, still F28 and the water is cold.", 12, "Gas supply valve was half closed, F28 = no flame. Opened and tested."), refund: { after: 170, cents: 2500, decider: "team" } },
  { ...f28("Shower cold, boiler error F28", "The shower is ice cold and the boiler shows F28.", "Did the reset twice, still showing F28.", 14, "Ignition electrode worn, replaced it."), refund: { after: 175, cents: 4000, decider: "team" } },
  { ...f28("No hot water, code F28", "No hot water since this morning, there is a red light and F28.", "Reset done, nothing changed, F28 again.", 10, "Gas meter had tripped, reset it with the supplier."), refund: { after: 180, cents: 12000, decider: "lead" } },
  f28("Boiler F28, no hot water", "Hi, no hot water. Boiler screen: F28.", "Pressed it for 5 seconds, F28 comes back after a minute.", 13, "Flame sensor dirty, cleaned it."),
  f28("No hot water, F28 on boiler", "We have no hot water, the boiler shows F28 and makes clicking sounds.", "Reset did not help, still clicking and F28.", 11, "Ignition fault, replaced the ignition unit."),
  f28("Cold water only, F28", "Only cold water. The display on the boiler shows F28.", "Tried the reset, F28 is still there.", 12, "Gas valve closed after maintenance in the building, opened it."),
];

/**
 * A guest whose problem went away with Fixie's steps or answer: nobody else was needed. `replyS`: how
 * many seconds Fixie took; `thanksAfter`: minutes until the guest confirmed.
 */
function solvedByFixie(playbookId: string, summary: string, report: string, steps: string, thanks: string, replyS = 12, thanksAfter = 8): Story {
  const reply = replyS / 60;
  return {
    playbookId,
    summary,
    severity: "medium",
    lines: [
      { after: 0, role: "guest", text: report },
      { after: reply, role: "agent", text: steps },
      { after: thanksAfter, role: "guest", text: thanks },
      { after: thanksAfter + reply, role: "agent", text: "Glad that helped. Write here any time if something else comes up." },
    ],
    moves: [
      { after: 1, to: "self_serve" },
      { after: thanksAfter + 1, to: "resolved" },
    ],
    tickets: [],
  };
}

/** Closed cases Fixie solved with the guest alone, on other past stays: Insights counts them. */
export const SOLVED_BY_FIXIE_STORIES: Story[] = [
  solvedByFixie("wifi_down", "Wi-Fi not working", "The wifi is gone, my laptop says no internet.", "Sorry about that. Please unplug the router in the hallway cupboard, wait 30 seconds and plug it back in. It takes about two minutes to come back.", "It's back, thanks!"),
  solvedByFixie("wifi_down", "No internet", "We have no internet since this morning.", "Let's try a restart: pull the router's power cable for 30 seconds, then plug it in again and give it two minutes.", "Works again, great."),
  solvedByFixie("wifi_down", "Wi-Fi keeps dropping", "Wi-Fi connects but nothing loads.", "A restart usually clears that: unplug the router for 30 seconds and plug it back in, then reconnect after two minutes.", "All good now, thank you."),
  solvedByFixie("no_heating", "Radiators cold", "The radiators in the bedroom stay cold.", "The thermostat in the living room may be on night mode. Please set it to 21 degrees and open the valve on the radiator to 4.", "Warming up now, thanks."),
  solvedByFixie("no_heating", "No heating in the flat", "It's cold in the apartment, heating seems off.", "Please check the thermostat by the door: if it shows a moon, press the sun button once and set it to 21 degrees.", "That was it, heating is on."),
  solvedByFixie("wifi_down", "Can't find the Wi-Fi", "Which wifi is ours? I see five networks.", "Yours is the one printed on the sticker under the router in the hallway; the password is on the same sticker.", "Found it, connected.", 9, 4),
  solvedByFixie("wifi_down", "Wi-Fi password not accepted", "The wifi password from the welcome sheet doesn't work.", "The password is case sensitive: the first letter is a capital. If it still fails, restart the router and try again in two minutes.", "Capital letter, my bad. Works!", 14, 6),
  solvedByFixie("wifi_down", "Slow internet", "Internet is super slow tonight, can't even load a video.", "Please restart the router (power off for 30 seconds). If you are in the bedroom, the 5 GHz network ending in -5G is faster close to the router, the other one reaches further.", "Much better after the restart, thanks.", 11, 15),
  solvedByFixie("no_heating", "Bathroom radiator cold", "The towel radiator in the bathroom is cold.", "The bathroom radiator has its own knob at the bottom; turn it to 5. It takes about 20 minutes to warm up.", "It's warm now, thank you.", 16, 24),
  solvedByFixie("no_heating", "Heating makes no difference", "We turned the heating up but it stays chilly.", "The radiator valves were probably set to the snowflake. Please turn each one to 3 or 4; the thermostat alone doesn't open them.", "Yes, that was it. Cosy now.", 10, 18),
  solvedByFixie("no_hot_water", "Hot water runs out", "The shower goes cold after a few minutes.", "The water heater in this flat holds 80 litres; it takes about 40 minutes to heat up again after two showers. Waiting a bit between showers helps.", "Ok, makes sense. All fine now.", 13, 12),
  solvedByFixie("no_hot_water", "Only cold water in the kitchen", "No hot water from the kitchen tap, the shower is fine.", "The kitchen tap has a small hot-water switch under the sink; please check that it's on (the light should be red).", "Switch was off. Hot water now, thanks!", 8, 5),
  solvedByFixie("getting_in", "Can't find the entrance", "We're outside but can't find the entrance to the building.", "The entrance is in the courtyard: walk through the gate next to the bakery, the door is on your left with the blue sign.", "Found it, we're in!", 15, 3),
  solvedByFixie("getting_in", "Key box won't open", "The key box doesn't open with the code.", "Please press the code and then pull the lever down firmly while you lift the cover; the box sticks a little when it's cold.", "Got the keys, thank you.", 12, 4),
  solvedByFixie("getting_in", "Which door code", "Is the door code for the house door or the flat?", "The code opens the house door downstairs. The flat door opens with the key from the key box.", "Perfect, thanks.", 9, 3),
  solvedByFixie("getting_in", "Check-in instructions", "We arrive tonight, where do I find how to get in?", "The address, the door code and the key box are sent here on the day of arrival at 14:00, and you can check in from 15:00. The building is two minutes from the tram stop.", "Great, got them now.", 18, 20),
  solvedByFixie("getting_in", "Which floor", "We're in the stairwell, which floor is the apartment on?", "It's on the third floor, the door on the right when you come out of the lift.", "Thanks, we're in!", 10, 3),
  solvedByFixie("getting_in", "Parking on arrival", "We're arriving by car, where can we park to unload?", "You can stop for 15 minutes in the loading bay in front of the house door. For the night, the garage on the next street costs €18 a day and you can come and go.", "We'll take the garage, thanks.", 12, 7),
  solvedByFixie("getting_in", "Flat door sticks", "The key turns but the flat door won't open.", "The lock needs two full turns, then push the door while you turn the handle; it sticks a little in the cold.", "Two turns, got it. We're in.", 9, 4),
  solvedByFixie("early_checkin", "Luggage after check-out", "We check out at 10 but our train is at 4. Can we stay longer or leave our bags?", "A later check-out isn't possible this time: the flat has to be cleaned for the next guests. The café downstairs keeps bags for guests until 18:00, just mention the apartment; the station also has lockers for about €5.", "The café works for us, thank you.", 17, 9),
  solvedByFixie("no_hot_water", "Hot water takes long", "The hot water takes ages to come in the shower.", "The boiler is at the other end of the flat: let the hot tap run for about 30 seconds, then it stays hot.", "Yes, it comes after a bit. All good.", 9, 4),
  solvedByFixie("water_quality", "Brownish tap water", "The water from the tap looks a bit brown.", "That happens when the pipes have not been used for a few days. Please let the cold tap run for two minutes, it clears up.", "It's clear now, thanks.", 14, 6),
  solvedByFixie("wifi_down", "TV has no internet", "The TV says no internet but my phone works.", "The TV is on the extra network ending in -TV. Please open Settings, Network on the TV and pick it; the password is on the router sticker.", "TV works now, thank you.", 11, 10),
];

/** Completed stays without a conversation in the pack, Berlin first: the history's cases go there. */
async function pastStays(em: EntityManager, now: Date): Promise<Reservation[]> {
  const talked = new Set((await em.find(ConversationSchema, { reservation: { $ne: null } }, { fields: ["reservation"] })).map((c) => c.reservation!.id));
  const found = (await em.find(ReservationSchema, { lifecycleState: "completed", checkOutAt: { $lt: now } }, { populate: ["unit"], orderBy: { checkOutAt: "desc" } })).filter((r) => !talked.has(r.id));
  return [...found.filter((r) => r.unit.city === "Berlin"), ...found.filter((r) => r.unit.city !== "Berlin")];
}

export async function seedLearning(orm: MikroORM, now = new Date()): Promise<{ cases: number }> {
  const em = orm.em.fork();
  const past = await pastStays(em, now);
  // The boiler's F28 never has a history on the story's apartment: there it is news on the day the story is told.
  const awayFromStory = past.filter((r) => r.unit.id !== DEMO.anna.unitId);
  if (!past.length) return { cases: 0 };
  for (const [i, story] of LEARNING_STORIES.entries()) {
    const pool = story.playbookId === "other" || !awayFromStory.length ? past : awayFromStory;
    await writeCase(em, pool[i % pool.length]!, story, i, now);
  }
  await em.flush();
  return { cases: LEARNING_STORIES.length };
}

/** After the learning history: Fixie's own solved cases, on stays that have no conversation yet. */
export async function seedSolvedByFixie(orm: MikroORM, now = new Date()): Promise<{ cases: number }> {
  const em = orm.em.fork();
  const past = await pastStays(em, now);
  if (!past.length) return { cases: 0 };
  for (const [i, story] of SOLVED_BY_FIXIE_STORIES.entries()) await writeCase(em, past[i % past.length]!, story, LEARNING_STORIES.length + i, now);
  await em.flush();
  return { cases: SOLVED_BY_FIXIE_STORIES.length };
}

/** One closed case, with its conversation, tickets and events at back-dated times. */
async function writeCase(em: EntityManager, r: Reservation, s: Story, i: number, now: Date) {
  // During the stay, in the evening; never later than an hour before now.
  const evening = new Date(r.checkInAt.getTime() + (27 + (i % 4)) * 3_600_000 + (i * 7) % 50 * 60_000);
  const latest = Math.min(r.checkOutAt.getTime(), now.getTime()) - (Math.max(...s.lines.map((l) => l.after)) + 60) * 60_000;
  const opened = new Date(Math.min(evening.getTime(), latest));
  const at = (min: number) => new Date(opened.getTime() + min * 60_000);
  const events: DomainEvent[] = [];
  const ev = (minutes: number, actor: Actor, e: Record<string, unknown>) => events.push({ id: newId("evt"), at: at(minutes).toISOString(), actor, ...e } as DomainEvent);

  const conv = em.create(ConversationSchema, { id: newId("cnv"), reservation: r, channel: "app_chat", mode: "agent", createdAt: at(-1) });
  guestJoins(em, conv);
  ev(-1, guest, { type: "conversation.started", conversationId: conv.id, reservationId: r.id });

  const caseId = newId("cas");
  const closed = s.moves.at(-1)!.after;
  em.create(CaseSchema, {
    id: caseId,
    key: await nextCaseKey(em),
    conversation: conv,
    reservation: r,
    unit: r.unit,
    playbookId: s.playbookId,
    severity: s.severity,
    status: "resolved",
    summary: s.summary,
    guestStatus: "Fixed — thanks for confirming.",
    createdAt: at(0.5),
    updatedAt: at(closed),
  });

  let joined = false;
  for (const l of s.lines) {
    const author = l.role === "staff" ? LENA : null;
    if (author && !joined) {
      joined = await joinRoom(em, conv, LENA, { at: at(l.after) });
      ev(l.after, lena, { type: "conversation.members_changed", conversationId: conv.id, memberId: LENA.id, memberName: LENA.name, joined: true });
    }
    const id = newId("msg");
    em.create(MessageSchema, { id, conversation: conv, role: l.role, text: l.text, audience: l.internal ? "team" : "everyone", attachments: null, author, createdAt: at(l.after) });
    const actor = l.role === "guest" ? guest : l.role === "staff" ? lena : concierge;
    ev(l.after, actor, { type: "message.received", conversationId: conv.id, messageId: id, role: l.role, audience: l.internal ? "team" : "everyone", internal: l.internal ?? false });
    if (l.after === 0) ev(0.5, concierge, { type: "case.opened", caseId, conversationId: conv.id, playbookId: s.playbookId });
  }

  let from: CaseStatus = "triage";
  for (const m of s.moves) {
    ev(m.after, m.to === "in_progress" ? (TECHNICIAN[r.unit.city] ?? system) : concierge, { type: "case.status_changed", caseId, from, to: m.to });
    from = m.to;
  }

  for (const t of s.tickets) {
    const [{ n }] = await em.getConnection().execute<{ n: string }[]>("select nextval('ticket_key_seq') as n");
    const id = newId("job");
    const keys = { ticketId: id, caseId };
    const by = t.by === "technician" ? (TECHNICIAN[r.unit.city] ?? system) : t.by;
    const who = by.type === "staff" ? by.name : null;
    em.create(TicketSchema, {
      id,
      key: `SF-${n}`,
      case: caseId,
      title: `${t.title} at ${r.unit.name}`,
      description: t.step === "human_review" ? "No playbook covers this case. Read the conversation and decide the next step." : `${t.title}. Self-serve did not help.`,
      team: t.team,
      assignee: who ? await em.findOne(PersonSchema, { id: actorStaffId(by) ?? "" }) : null,
      scope: { kind: "reservation", reservationId: r.id, unitId: r.unit.id },
      status: "done",
      priority: "p2",
      dueAt: at(t.after + (t.team === "guest_communication" ? 30 : 120)),
      slaBreachedAt: null,
      eta: null,
      playbookStep: t.step,
      guestFacing: t.guestFacing,
      costEstimateEur: null,
      createdBy: t.team === "guest_communication" ? concierge : lena,
      createdAt: at(t.after),
      updatedAt: at(t.done),
    });
    ev(t.after, t.team === "guest_communication" ? concierge : lena, { type: "ticket.created", ...keys });
    if (who) ev(t.after + 1, by, { type: "ticket.assigned", ...keys, assignee: who });
    const steps: [TicketStatus, TicketStatus][] = [["todo", "in_progress"], ["in_progress", "done"]];
    ev(t.after + 2, by, { type: "ticket.status_changed", ...keys, from: steps[0]![0], to: steps[0]![1] });
    ev(t.done, by, { type: "ticket.status_changed", ...keys, from: steps[1]![0], to: steps[1]![1] });
    ev(t.done, by, { type: "ticket.comment", ...keys, text: t.note, internal: true });
  }
  ev(closed, concierge, { type: "case.guest_status_set", caseId, guestStatus: "Fixed — thanks for confirming." });

  if (s.refund) {
    const decider = s.refund.decider === "lead" ? CAST.jonas : lena;
    const id = newId("dec");
    const euros = `€${s.refund.cents / 100}`;
    em.create(DecisionSchema, {
      id,
      kind: "refund",
      case: caseId,
      ticketId: null,
      reservationId: r.id,
      title: `Refund ${euros} for ${r.guest.firstName ?? "the guest"}`,
      decider: s.refund.decider,
      deciderId: null,
      waitingFor: [],
      askedBy: lena,
      askedAt: at(s.refund.after - 5),
      limitCents: 5000,
      amountCents: s.refund.cents,
      currency: "EUR",
      alreadyCents: 0,
      reason: "No hot water for part of the stay.",
      facts: null,
      dueAt: null,
      status: "decided",
      outcome: "approved",
      note: null,
      decidedBy: decider,
      decidedAt: at(s.refund.after),
      remindedAt: null,
    });
    const keys = { decisionId: id, kind: "refund", caseId, ticketId: null, ownerId: null };
    ev(s.refund.after - 5, lena, { type: "decision.requested", ...keys, amountEur: s.refund.cents / 100, reason: "No hot water for part of the stay." });
    ev(s.refund.after, decider, { type: "decision.decided", ...keys, approved: true, note: null });
  }

  for (const e of events) {
    const p = e as unknown as Record<string, unknown>;
    const str = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : null);
    em.create(EventSchema, { id: e.id, type: e.type, at: new Date(e.at), actor: e.actor, ticketId: str("ticketId"), caseId: str("caseId"), conversationId: str("conversationId"), payload: e });
  }
}
