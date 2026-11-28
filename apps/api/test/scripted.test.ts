import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { answerOf, classify } from "@stayfix/agents";
import type { UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { UnitSchema } from "../src/entities/index.js";
import { createTestOrm, resetDb, services, equipmentOf } from "./db.js";

const tech: Actor = { type: "staff", staffId: "tom1", name: "Tom" };
let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
  const em = orm.em.fork();
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Vaillant ecoTEC plus", selfHelpSteps: ["Open the cupboard left of the sink.", "Press the flame button for 3 seconds."] }]);
  await em.flush();
});

async function say(chat: ChatService, conversationId: string, text: string) {
  const chunks: UIMessageChunk[] = [];
  for await (const c of chat.turn(conversationId, text) as unknown as AsyncIterable<UIMessageChunk>) chunks.push(c);
  const reply = chunks.flatMap((c) => (c.type === "text-delta" ? [c.delta] : [])).join("");
  const activity = chunks.flatMap((c) => (c.type === "data-activity" ? [(c as { data: { label: string } }).data.label] : []));
  return { reply, activity, chunks };
}

const local = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }).format(new Date(iso));

function setup() {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow); // no model, no key -> rules
  expect(agents.hasModel).toBe(false);
  return { s, chat: new ChatService(agents, s.conversations) };
}

it("handles the hot-water case end to end without a model", async () => {
  const { s, chat } = setup();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });

  const one = await say(chat, conv.id, "Hi, there's no hot water in the shower");
  expect(one.activity[0]).toBe("Checking your apartment…");
  expect(one.reply).toContain("1. Open the cupboard left of the sink.");
  const c = (await s.cases.openCaseOf(conv.id))!;
  expect(c).toMatchObject({ playbookId: "no_hot_water", status: "self_serve" });

  const two = await say(chat, conv.id, "I pressed it, still cold");
  expect(two.reply).toBe("Thanks for trying. I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way.");
  const [fix] = await s.tickets.list({ caseId: c.id });
  expect(fix).toMatchObject({ team: "property_management", guestFacing: true });

  const eta = new Date(Date.now() + 35 * 60_000).toISOString();
  await s.tickets.changeStatus(fix!.id, { to: "acknowledged" }, tech);
  await s.tickets.setEta(fix!.id, { eta }, tech);
  await s.workflow.syncGuestStatus(c.id, { type: "system" });
  const three = await say(chat, conv.id, "How long will it take?");
  // The playbook's own line for a set time, the time in the apartment's zone.
  expect(three.reply).toBe(`The technician expects to arrive around ${local(eta)}. I'll tell you if anything changes.`);

  await s.tickets.changeStatus(fix!.id, { to: "done" }, tech);
  await s.workflow.syncGuestStatus(c.id, { type: "system" });
  const four = await say(chat, conv.id, "Yes, it's hot now, thanks!");
  expect(four.reply).toMatch(/^Great, glad it's sorted/);
  expect((await s.cases.get(c.id)).status).toBe("resolved");

  // Everything said is stored; nothing internal leaked into the stream.
  const roles = (await s.conversations.messages(conv.id, { includeInternal: false })).map((m) => m.role);
  expect(roles.filter((r) => r === "agent").length).toBeGreaterThanOrEqual(4);
  expect(JSON.stringify([one, two, three, four].flatMap((x) => x.chunks))).not.toMatch(/maintenance|SF-\d+|Why:/);
});

it("escalates straight away when the guest has a call, and sends unknown problems to a person", async () => {
  const { s, chat } = setup();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const wifi = await say(chat, conv.id, "The wifi is not working and I have a client call in 30 minutes");
  expect(wifi.reply).toContain("I've asked a colleague to check the connection");
  expect((await s.cases.openCaseOf(conv.id))?.status).toBe("escalated");

  const s2 = services(orm);
  const conv2 = await s2.conversations.findOrStart({ reservationId: "r1", channel: "whatsapp" });
  const other = await say(new ChatService(new AgentsService(s2.cases, s2.tickets, s2.workflow), s2.conversations), conv2.id, "The neighbour's cat keeps coming onto our balcony");
  expect(other.reply).toBe("I've passed this to a colleague. I'll tell you here as soon as someone has it.");
});

it("answers \"when?\" on chat work with the playbook's line, not a visit", async () => {
  const { s, chat } = setup();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await say(chat, conv.id, "The wifi is not working and I have a client call in 30 minutes");
  const c = (await s.cases.openCaseOf(conv.id))!;
  const [check] = await s.tickets.list({ caseId: c.id });
  expect(check).toMatchObject({ team: "guest_communication", guestFacing: true });

  const eta = new Date(Date.now() + 40 * 60_000).toISOString();
  await s.tickets.changeStatus(check!.id, { to: "acknowledged" }, tech);
  await s.tickets.setEta(check!.id, { eta }, tech);
  await s.workflow.syncGuestStatus(c.id, { type: "system" });
  expect((await s.workflow.guestCaseView(c.id)).stage).toBe("working");

  const when = await say(chat, conv.id, "When will it work again?");
  expect(when.reply).toBe(`We expect it back by ${local(eta)}. I'll tell you if anything changes.`);
  expect(when.reply).not.toMatch(/be there|on the way|arrive/);
  expect(JSON.stringify(when.chunks)).not.toMatch(/guest_communication|Guest Communication|SF-\d+|hotspot option/);

  // Blocked: no time is promised any more; the reply is the status line as it is.
  await s.tickets.changeStatus(check!.id, { to: "blocked", reason: "Provider outage" }, tech);
  await s.workflow.syncGuestStatus(c.id, { type: "system" });
  // The hold line was posted in the chat just now: the answer does not say it again.
  const said = (await s.conversations.messages(conv.id, { includeInternal: false })).at(-1)!;
  expect(said.text).toMatch(/is on hold for now/);
  const blocked = await say(chat, conv.id, "When will it work again?");
  expect(blocked.reply).toBe("There is no new time yet. I'll tell you here as soon as there is news.");
  expect(blocked.reply).not.toContain(local(eta));
});

it("says the time on \"when?\" for a job nobody has accepted yet", async () => {
  const { s, chat } = setup();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await say(chat, conv.id, "The wifi is not working and I have a client call in 30 minutes");
  const c = (await s.cases.openCaseOf(conv.id))!;
  const [check] = await s.tickets.list({ caseId: c.id });

  // A time on a ticket nobody has accepted (a time set on a To-do job): the view has the
  // time, and the status line tells it too.
  const eta = new Date(Date.now() + 25 * 60_000).toISOString();
  await s.tickets.setEta(check!.id, { eta }, tech);
  await s.workflow.syncGuestStatus(c.id, { type: "system" });
  const view = await s.workflow.guestCaseView(c.id);
  expect(view).toMatchObject({ eta, etaLocal: local(eta), stage: "working" });
  expect(view.guestStatus).toContain(local(eta));

  const when = await say(chat, conv.id, "When will it work again?");
  expect(when.reply).toBe(`We expect it back by ${local(eta)}. I'll tell you if anything changes.`);
});

it("reads mixed answers as a question, not an action", () => {
  expect(answerOf("Thanks, but it's still cold")).toBe("mixed");
  expect(answerOf("Yes, it's hot now, no more problems")).toBe("yes");
  expect(answerOf("No, still not working")).toBe("no");
  expect(answerOf("Still not working")).toBe("no");
  expect(answerOf("Yes, it's fixed")).toBe("yes");
  expect(answerOf("That worked!")).toBe("yes");
  expect(answerOf("The water isn't hot")).toBe("no");
  expect(answerOf("ok I'll try")).toBe("none");
});

it("classifies every starter chip of the guest app, on whole words", () => {
  // Keep in sync with STARTERS in apps/guest/src/routes/chat.tsx.
  const starters: Record<string, string> = {
    "There's no hot water": "no_hot_water",
    "I can't get in": "locked_out",
    "The Wi-Fi isn't working": "wifi_down",
    "The apartment isn't clean": "unit_not_clean",
  };
  for (const [text, id] of Object.entries(starters)) expect(classify(text)?.id, text).toBe(id);
  expect(classify("The cloud backup is fine")?.id).not.toBe("noise_at_night");
});

it("thanks the guest for a photo it can't read", async () => {
  const { s, chat } = setup();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  for await (const _ of chat.turn(conv.id, "", [{ mediaType: "image/png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) }]) as unknown as AsyncIterable<UIMessageChunk>) void _;
  const msgs = await s.conversations.messages(conv.id, { includeInternal: false });
  expect(msgs.map((m) => [m.role, m.attachments.length])).toEqual([["guest", 1], ["agent", 0]]);
  expect(msgs[1]!.text).toMatch(/Thanks for the photo/);
});

it("dirty tap water: the cold tap first, then a technician for the guest (water_quality)", async () => {
  const { s, chat } = setup();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const one = await say(chat, conv.id, "The tap water is brown");
  const c = (await s.cases.openCaseOf(conv.id))!;
  expect(c).toMatchObject({ playbookId: "water_quality", status: "self_serve" });
  expect(one.reply).toContain("Let the cold tap run for a minute.");
  await say(chat, conv.id, "I let it run, still brown");
  expect((await s.cases.get(c.id)).status).toBe("escalated");
  const [job] = await s.tickets.list({ caseId: c.id });
  expect(job).toMatchObject({ team: "property_management", guestFacing: true, playbookStep: "check_water" });
});

it("a cleaning complaint in the guest's own words opens the cleaning case and its re-clean", async () => {
  const { s, chat } = setup();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const first = await say(chat, conv.id, "The apartment wasn't cleaned when we arrived, there is dirt everywhere");
  const c = (await s.cases.openCaseOf(conv.id))!;
  expect(c).toMatchObject({ playbookId: "unit_not_clean", status: "escalated" });
  // The playbook's words: a cleaner is asked, the guest is asked for a photo and a time; never a team.
  expect(first.reply).toBe("That's not the welcome we want for you. Could you send a photo? I've asked for a cleaner. When would suit you for them to come by?");
  const jobs = await s.tickets.list({ caseId: c.id });
  // The re-clean for the guest in house (the cleaning team, the guest waits for it) and the check of the last clean.
  expect(jobs.find((j) => j.playbookStep === "reclean")).toMatchObject({ team: "cleaning", guestFacing: true });
  expect(jobs.find((j) => j.playbookStep === "cleaning_qa")).toMatchObject({ team: "property_management", guestFacing: false });
});
