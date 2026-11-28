import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { CopilotService } from "../src/copilot/copilot.service.js";
import { MessageSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { JobViewService } from "../src/read/job-view.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { createTestOrm, resetDb, services, equipmentOf, legacyReservation } from "./db.js";
import { scriptedModel } from "./mock-model.js";
import { dayWord } from "./day-word.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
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
  em.create(ReservationSchema, legacyReservation({
    id: "r_next", code: "R-NEXT", unit: "u1", guest: { name: "Next Guest", email: "n@example.com", language: "de" },
    checkIn: new Date(Date.now() + 20 * 3_600_000), checkOut: new Date(Date.now() + 70 * 3_600_000), guests: 2, channel: "airbnb", status: "upcoming", purpose: "leisure",
  }));
  await em.flush();
});

function setup(model?: ReturnType<typeof scriptedModel>["model"]) {
  const s = services(orm);
  const inbox = new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model);
  return { s, copilot: new CopilotService(inbox, s.workflow, agents, s.relocation) };
}

it("follows the case: self-serve steps, then chasing the team, then confirming", async () => {
  const { s, copilot } = setup();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water!", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);

  const selfServe = await copilot.suggest(conv.id);
  expect(selfServe.source).toBe("rules");
  expect(selfServe.nextStep.label).toBe("Walk Anna through the boiler steps");
  expect(selfServe.suggestedReply).toContain("1. Open the cupboard left of the sink.");
  expect(selfServe.actions.map((a) => a.kind)).toEqual(["escalate"]);
  expect(selfServe.watchOuts.some((w) => w.startsWith("Next guest arrives in 20 h"))).toBe(true);
  expect(selfServe.watchOuts.join(" ")).not.toContain("Next Guest"); // staff see the booking code, not needed names

  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  const fix = tickets.find((t) => t.guestFacing)!;
  const chasing = await copilot.suggest(conv.id);
  expect(chasing.nextStep.label).toMatch(/^Chase .* to accept it and give an ETA$/);
  expect(chasing.nextStep.why).toContain(fix.key);

  await s.tickets.changeStatus(fix.id, { to: "done" }, tech);
  await s.cases.setGuestStatus(c.id, "The technician marked the boiler as fixed. Is the water hot now?", { type: "system" });
  const confirm = await copilot.suggest(conv.id);
  expect(confirm.nextStep.label).toBe("Confirm with Anna that it's fixed");
  expect(confirm.actions).toEqual([{ kind: "resolve", label: "Mark as fixed" }]);
});

it("lets the model refine the reply, and falls back to the rules when it can't", async () => {
  const good = setup(scriptedModel([{ text: JSON.stringify({ suggestedReply: "Hallo Anna! Kein Problem.", watchOuts: ["Guest sounds stressed"] }) }]).model);
  const conv = await good.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await good.s.conversations.post(conv.id, { role: "guest", text: "Kein Warmwasser", audience: "everyone" }, { type: "guest" });
  // The panel asks for the rules first (instant) and the refinement in parallel.
  expect((await good.copilot.suggest(conv.id, { rulesOnly: true })).source).toBe("rules");
  const refined = await good.copilot.suggest(conv.id);
  expect(refined).toMatchObject({ source: "model", suggestedReply: "Hallo Anna! Kein Problem." });
  expect(refined.watchOuts).toContain("Guest sounds stressed");
  // Once refined, the quick answer is the cached refinement.
  expect((await good.copilot.suggest(conv.id, { rulesOnly: true })).source).toBe("model");

  const broken = setup(scriptedModel([{ text: "not json at all" }]).model);
  const fallback = await broken.copilot.suggest(conv.id, { refresh: true });
  expect(fallback.source).toBe("rules");
  expect(fallback.nextStep.label).toBe("Find out what's wrong");
});

it("offers to move the guest when the repair is blocked and an apartment is free", async () => {
  const { s, copilot } = setup();
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water!", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  const fix = tickets.find((t) => t.guestFacing)!;
  expect((await copilot.suggest(conv.id)).actions.some((a) => a.kind === "relocate")).toBe(false);

  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part on order" }, tech);
  const stuck = await copilot.suggest(conv.id);
  expect(stuck.actions).toContainEqual({ kind: "relocate", label: "Move Anna to U2", unitId: "u2", unitCode: "U2" });
  expect(stuck.watchOuts[0]).toMatch(/U2 \(1-bedroom, Test 1, Berlin\) is free/);
});

it("asks the model again when a fact changes under the same draft, and drops repeated watch-outs", async () => {
  const tip = "Check the provider's outage page before sending anyone.";
  const { model, prompts } = scriptedModel([
    { text: JSON.stringify({ suggestedReply: "I don't have a time for the fix yet.", watchOuts: [tip.toUpperCase()] }) },
    { text: JSON.stringify({ suggestedReply: "We expect it back within the hour.", watchOuts: [] }) },
  ]);
  const { s, copilot } = setup(model);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The Wi-Fi is down", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  const chat = tickets.find((t) => t.guestFacing)!;
  expect(chat.team).toBe("guest_communication");

  const draft = (await copilot.suggest(conv.id, { rulesOnly: true })).suggestedReply;
  const before = await copilot.suggest(conv.id);
  expect(before).toMatchObject({ source: "model", suggestedReply: "I don't have a time for the fix yet." });
  // The model's watch-out repeats the playbook's tip in other case: shown once.
  expect(before.watchOuts.filter((w) => w.toLowerCase() === tip.toLowerCase())).toHaveLength(1);
  expect(prompts).toHaveLength(1);

  const eta = new Date(Date.now() + 45 * 60_000);
  await s.tickets.setEta(chat.id, { eta: eta.toISOString() }, tech);
  const rulesAfter = await copilot.suggest(conv.id, { rulesOnly: true });
  expect(rulesAfter.basedOnMessageId).toBe(before.basedOnMessageId);
  // The time set is the news: the rules say it with the playbook's line.
  expect(draft).not.toContain("We expect it back by");
  expect(rulesAfter.suggestedReply).toMatch(/We expect it back by \d{2}:\d{2}\.$/);
  expect(rulesAfter.source).toBe("rules"); // the old refinement is not served for the new facts
  expect(rulesAfter.refining).toBe(true); // and the console says Fixie is writing
  const after = await copilot.suggest(conv.id);
  expect(prompts).toHaveLength(2);
  expect(after).toMatchObject({ source: "model", suggestedReply: "We expect it back within the hour." });
  // Same last message; only the facts changed.
  expect(JSON.stringify(prompts[1])).toContain(`expected ${dayWord(eta)} at`);
  expect(after.nextStep.why).toMatch(/expects to be done by \d{2}:\d{2}/);
  expect(after.nextStep.why).not.toContain("coming");
});

it("serves the refinement again a minute later when only the clock moved", async () => {
  const { model, prompts } = scriptedModel([
    { text: JSON.stringify({ suggestedReply: "Hi Anna, I'm on it.", watchOuts: [] }) },
    { text: JSON.stringify({ suggestedReply: "Second wording.", watchOuts: [] }) },
  ]);
  const { s, copilot } = setup(model);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const msg = await s.conversations.post(conv.id, { role: "guest", text: "The Wi-Fi is down", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, agent);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  const waitedFor = async (min: number) => {
    await orm.em.fork().nativeUpdate(MessageSchema, { id: msg.id }, { createdAt: new Date(Date.now() - min * 60_000 - 5_000) });
  };

  await waitedFor(4);
  const first = await copilot.suggest(conv.id);
  expect(first).toMatchObject({ source: "model", suggestedReply: "Hi Anna, I'm on it." });
  expect(first.watchOuts).toContain("Anna has been waiting 4 min for an answer.");

  await waitedFor(5);
  const later = await copilot.suggest(conv.id);
  expect(prompts).toHaveLength(1);
  expect(later).toMatchObject({ source: "model", suggestedReply: "Hi Anna, I'm on it." });
  // The watch-outs are the rules' of now.
  expect(later.watchOuts).toContain("Anna has been waiting 5 min for an answer.");
  expect(later.watchOuts).not.toContain("Anna has been waiting 4 min for an answer.");

  // Another colleague's draft is their own slot: it does not evict the first one.
  await copilot.suggest(conv.id, { reader: { name: "Jonas Ops" } });
  expect(prompts).toHaveLength(2);
  expect((await copilot.suggest(conv.id)).suggestedReply).toBe("Hi Anna, I'm on it.");
  expect(prompts).toHaveLength(2);
});
