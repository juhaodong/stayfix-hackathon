import type { MikroORM } from "@mikro-orm/postgresql";
import { answerOf, classify } from "@stayfix/agents";
import type { UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { createTestOrm, resetDb, services } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
});

async function say(chat: ChatService, conversationId: string, text: string) {
  const chunks: UIMessageChunk[] = [];
  for await (const c of chat.turn(conversationId, text) as unknown as AsyncIterable<UIMessageChunk>) chunks.push(c);
  return chunks.flatMap((c) => (c.type === "text-delta" ? [c.delta] : [])).join("");
}

it("without a model the guest gets the fixed line and a colleague is called in", async () => {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  expect(agents.hasModel).toBe(false);
  const chat = new ChatService(agents, s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });

  const reply = await say(chat, conv.id, "Hi, there's no hot water in the shower");
  expect(reply).toBe("Sorry, I can't answer right now. A colleague will reply here. In an emergency, call 112.");
  const stored = await s.conversations.messages(conv.id, { includeInternal: false });
  expect(stored.map((m) => [m.role, m.text])).toEqual([
    ["guest", "Hi, there's no hot water in the shower"],
    ["agent", reply],
  ]);
  const called = await s.tickets.list({ caseId: (await s.cases.openCaseOf(conv.id))!.id });
  expect(called).toEqual([expect.objectContaining({ team: "guest_communication" })]);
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
  // Keep in sync with the "starter.*" lines in apps/guest/src/lib/i18n.ts.
  const starters: Record<string, string> = {
    "There's no hot water": "no_hot_water",
    "I can't get in": "locked_out",
    "The Wi-Fi isn't working": "wifi_down",
    "The apartment isn't clean": "unit_not_clean",
  };
  for (const [text, id] of Object.entries(starters)) expect(classify(text)?.id, text).toBe(id);
  expect(classify("The cloud backup is fine")?.id).not.toBe("noise_at_night");
});
