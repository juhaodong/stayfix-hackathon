import type { MikroORM } from "@mikro-orm/postgresql";
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { createTestOrm, resetDb, services } from "./db.js";
import { scriptedModel } from "./mock-model.js";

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

async function drain(stream: ReadableStream<UIMessageChunk>) {
  const chunks: UIMessageChunk[] = [];
  const [a, b] = stream.tee();
  const reader = b.getReader();
  const collect = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  })();
  let last: UIMessage | undefined;
  for await (const m of readUIMessageStream({ stream: a })) last = m;
  await collect;
  return { chunks, message: last };
}

function setup(steps: Parameters<typeof scriptedModel>[0]) {
  const s = services(orm);
  const { model, prompts } = scriptedModel(steps);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model);
  return { s, prompts, chat: new ChatService(agents, s.conversations) };
}

it("streams the concierge's reply, runs its tools on this conversation, and stores both sides", async () => {
  const { s, chat, prompts } = setup([
    { text: "Let me check that for you.", tools: [{ name: "get_stay", input: {} }] },
    { tools: [{ name: "open_case", input: { playbookId: "no_hot_water", summary: "No hot water in shower" } }] },
    { text: "Sorry about the cold water. Is it cold in every tap, or only the shower?" },
  ]);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });

  const { chunks, message } = await drain(chat.turn(conv.id, "There's no hot water"));

  const text = message?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
  expect(text).toBe("Let me check that for you. Sorry about the cold water. Is it cold in every tap, or only the shower?");
  // No tool traffic reaches the guest: only plain activity labels.
  expect(chunks.filter((c) => c.type.startsWith("tool-"))).toEqual([]);
  expect(JSON.stringify(chunks)).not.toContain("No hot water in shower");
  expect(chunks.filter((c) => c.type === "data-activity").map((c) => (c as { data: { label: string } }).data.label)).toEqual(["Checking your apartment…", "Making a note…"]);
  // The stay was given as context up front.
  expect(JSON.stringify(prompts[0])).toContain("Context for this turn");
  const ids = (type: string) => chunks.flatMap((c) => (c.type === type ? [(c as { data: { messageId: string } }).data.messageId] : []));
  expect(ids("data-guest-stored")).toHaveLength(1);
  expect(ids("data-agent-stored")[0]).toMatch(/^msg-[0-9a-f]{12}$/);
  // The guest's id comes before any of the agent's text.
  expect(chunks.findIndex((c) => c.type === "data-guest-stored")).toBeLessThan(chunks.findIndex((c) => c.type === "text-delta"));

  const stored = await s.conversations.messages(conv.id, { includeInternal: false });
  expect(stored.map((m) => [m.role, m.text])).toEqual([
    ["guest", "There's no hot water"],
    ["agent", "Let me check that for you.\n\nSorry about the cold water. Is it cold in every tap, or only the shower?"],
  ]);
  // The tool ran against the bound conversation.
  expect((await s.cases.openCaseOf(conv.id))?.playbookId).toBe("no_hot_water");
});

it("feeds the model our stored history, without internal notes", async () => {
  const { s, chat, prompts } = setup([{ text: "OK." }]);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "Hello", audience: "everyone" }, { type: "guest" });
  await s.conversations.post(conv.id, { role: "agent", text: "Hi, how can I help?", audience: "everyone" }, { type: "agent", agentId: "concierge" });
  await s.conversations.post(conv.id, { role: "staff", text: "SECRET internal note", audience: "team" }, { type: "system" });

  await drain(chat.turn(conv.id, "The wifi is slow"));
  const prompt = JSON.stringify(prompts[0]);
  expect(prompt).toContain("Hello");
  expect(prompt).toContain("Hi, how can I help?");
  expect(prompt).toContain("The wifi is slow");
  expect(prompt).not.toContain("SECRET internal note");
});

it("doesn't run the agent once a person has taken over", async () => {
  const { s, chat, prompts } = setup([{ text: "should not be said" }]);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.setMode(conv.id, { mode: "human", assigneeId: "lena" }, { type: "staff", staffId: "lena", name: "Lena" });

  const { chunks } = await drain(chat.turn(conv.id, "Are you still there?"));
  expect(prompts).toHaveLength(0);
  expect(chunks.some((c) => c.type === "data-handoff")).toBe(true);
  expect((await s.conversations.messages(conv.id, { includeInternal: false })).map((m) => m.role)).toEqual(["guest"]);
});

it("runs turns of one conversation one after another; two messages that arrive together are answered once", async () => {
  // A round gives its model only the messages it read (and what was said before); both arrive while the
  // conversation is busy, so the one round that starts reads both.
  const { s, chat, prompts } = setup([{ text: "first" }, { text: "second" }]);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  let release!: () => void;
  const busy = new Promise<void>((r) => (release = r));
  void (chat as unknown as { serial: (k: string, w: () => Promise<void>) => Promise<void> }).serial(conv.id, () => busy);
  const both = Promise.all([drain(chat.turn(conv.id, "one")), drain(chat.turn(conv.id, "two"))]);
  for (let i = 0; i < 200 && (await s.conversations.messages(conv.id, { includeInternal: false })).length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  release();
  await both;
  expect(prompts).toHaveLength(1);
  const asked = (prompts[0] as { role: string; content: unknown }[]).filter((m) => m.role === "user").map((m) => JSON.stringify(m.content));
  expect(asked).toHaveLength(2);
  expect(asked.join(" ")).toContain('"one"');
  expect(asked.join(" ")).toContain('"two"');
  // Then one after another: a third message gets its own round after the answer.
  await drain(chat.turn(conv.id, "three"));
  const roles = (await s.conversations.messages(conv.id, { includeInternal: false })).map((m) => m.role + (m.role === "agent" ? `:${m.text}` : ""));
  expect(roles).toEqual(["guest", "guest", "agent:first", "guest", "agent:second"]);
});

it("gives the guest the fixed line when the model can't be reached, calls a colleague in, and leaves the staff a note", async () => {
  const { s, chat } = setup([{ fail: "overloaded" }]);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const { chunks, message } = await drain(chat.turn(conv.id, "There's no hot water"));
  expect(chunks.some((c) => c.type === "error")).toBe(false);
  expect(JSON.stringify(chunks)).not.toContain("overloaded");
  expect(message?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ")).toBe("Sorry, I can't answer right now. A colleague will reply here. In an emergency, call 112.");
  const all = await s.conversations.messages(conv.id, { includeInternal: true });
  expect(all.map((m) => [m.role, m.internal])).toEqual([["guest", false], ["system", true], ["agent", false], ["agent", true]]);
  expect(all[1]!.text).toContain("overloaded");
  expect(all[3]!.text).toBe("Fixie could not answer (the model failed).");
  expect(await s.cases.openCaseOf(conv.id)).toMatchObject({ status: "escalated" });
});

it("apologises when the model fails halfway through a reply", async () => {
  const { s, chat } = setup([{ text: "Let me check your apartment.", tools: [{ name: "get_stay", input: {} }] }, { fail: "overloaded" }]);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const { chunks } = await drain(chat.turn(conv.id, "Hello?"));
  const errors = chunks.filter((c) => c.type === "error").map((c) => (c as { errorText: string }).errorText);
  expect(errors).toHaveLength(1);
  expect(errors[0]).toMatch(/^Sorry, something went wrong/);
  expect(JSON.stringify(chunks)).not.toContain("overloaded");
  const all = await s.conversations.messages(conv.id, { includeInternal: true });
  expect(all.map((m) => [m.role, m.internal])).toEqual([["guest", false], ["system", true], ["agent", false]]);
});

it("stores a guest's photo with the message and shows it to the model", async () => {
  const { s, chat, prompts } = setup([{ text: "I can see error code F28 on the display." }]);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  await drain(chat.turn(conv.id, "This is what the boiler shows", [{ mediaType: "image/jpeg", data: jpeg }]));

  const [said] = await s.conversations.messages(conv.id, { includeInternal: false });
  expect(said!.attachments).toHaveLength(1);
  const photo = await s.conversations.photo(said!.attachments[0]!.id);
  expect(photo).toMatchObject({ mediaType: "image/jpeg", conversationId: conv.id });
  expect(photo.data.equals(jpeg)).toBe(true);

  // The model got the image as a file part next to the guest's words.
  const user = (prompts[0] as { role: string; content: { type: string; mediaType?: string; text?: string }[] }[]).findLast((m) => m.role === "user")!;
  expect(user.content.map((c) => c.type)).toEqual(["file", "text"]);
  expect(user.content[0]!.mediaType).toBe("image/jpeg");

  await expect(s.conversations.post(conv.id, { role: "guest", text: "", audience: "everyone", photos: [{ mediaType: "text/html", data: Buffer.from("<script>") }] }, { type: "guest" })).rejects.toThrow(/images/);
});
