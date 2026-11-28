/**
 * Rounds through the real chat endpoint and its stream, with no wall-clock margins: the model answers
 * and the settle ends when the test opens their gates. A first message after a quiet while starts at
 * once; what arrives during its reply is read together in the next round and answered once, after our
 * reply; a take-over, a timeout, an error and a client that goes away end a round cleanly.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatController } from "../src/chat/chat.controller.js";
import { ChatService } from "../src/chat/chat.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { TeamSchema } from "../src/entities/index.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
type Chunk = { type: string; delta?: string; data?: Record<string, unknown> };

let orm: MikroORM;
let app: INestApplication | null = null;
let base = "";
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
  const em = orm.em.fork();
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await em.flush();
});
afterEach(async () => {
  await app?.close();
  app = null;
});

/** The chat route in a running Nest app, on a ChatService wired to this test's services. */
async function serve(steps: Parameters<typeof scriptedModel>[0], tune: (c: ChatService) => void = () => {}) {
  const s = services(orm);
  const { model, prompts } = scriptedModel(steps);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  tune(chat);
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => chat.onTakeover(e));
  const moduleRef = await Test.createTestingModule({ controllers: [ChatController], providers: [{ provide: ChatService, useValue: chat }] }).compile();
  app = moduleRef.createNestApplication();
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "localhost");
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  return { s, chat, prompts, conv };
}

/** One message as the guest app sends it; `stored` resolves at data-guest-stored, `done` with every chunk. */
function send(conv: string, text: string, signal?: AbortSignal) {
  let storedR!: () => void;
  const stored = new Promise<void>((r) => (storedR = r));
  const done = (async () => {
    const res = await fetch(`${base}/conversations/${conv}/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", parts: [{ type: "text", text }] }] }), signal });
    const chunks: Chunk[] = [];
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += value;
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        try {
          const c = JSON.parse(line.slice(6)) as Chunk;
          chunks.push(c);
          if (c.type === "data-guest-stored") storedR();
        } catch {
          // [DONE]
        }
      }
    }
    storedR();
    return { chunks, text: chunks.flatMap((c) => (c.type === "text-delta" ? [c.delta!] : [])).join(""), storedId: chunks.find((c) => c.type === "data-guest-stored")?.data?.messageId as string | undefined };
  })();
  return { stored, done };
}

function gate() {
  let open!: () => void;
  const p = new Promise<void>((r) => (open = r));
  return { p, open };
}
async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 500; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("never happened");
}
type Prompt = { role: string; content: unknown }[];
const said = (m: { content: unknown }) => JSON.stringify(m.content);

it("a first message starts at once; four that arrive during its reply are read together after it and answered once", async () => {
  const reply1 = gate();
  const settled = gate();
  const { s, prompts, conv } = await serve([{ text: "Hi Anna, how can I help?", gate: reply1.p }, { text: "Sorry the oven does not heat. With guests at 7, I've asked a technician." }], (c) => {
    c.settleWait = () => settled.p;
  });
  const first = send(conv.id, "hi");
  await until(() => prompts.length === 1); // its round read it and the model is answering: no settle for a lone first message
  const texts = ["the oven", "it doesnt heat", "light goes on but cold", "we have guests for dinner at 7"];
  const rest: ReturnType<typeof send>[] = [];
  for (const t of texts) {
    const one = send(conv.id, t);
    rest.push(one);
    await one.stored;
  }
  reply1.open();
  await until(async () => (await s.conversations.messages(conv.id, { includeInternal: false })).some((m) => m.role === "agent"));
  settled.open();
  const [a, ...others] = await Promise.all([first.done, ...rest.map((x) => x.done)]);
  expect(a!.text).toBe("Hi Anna, how can I help?");
  expect(prompts).toHaveLength(2);
  // The second round reads our first reply, then the four messages, and nothing after.
  const p = prompts[1] as Prompt;
  const ours = p.findLastIndex((m) => m.role === "assistant");
  expect(said(p[ours]!)).toContain("Hi Anna, how can I help?");
  expect(p.slice(ours + 1).map((m) => m.role)).toEqual(["user", "user", "user", "user"]);
  expect(p.slice(ours + 1).map(said).join(" ")).toSatisfy((x: string) => texts.every((t) => x.includes(t)));
  // One answer, on the second message's stream; the others name that round.
  expect(others[0]!.text).toContain("I've asked a technician");
  for (const r of others.slice(1)) {
    expect(r.text).toBe("");
    expect(r.chunks).toContainEqual({ type: "data-answered-with", data: { roundOf: others[0]!.storedId, ended: "answered" } });
  }
  const stored = await s.conversations.messages(conv.id, { includeInternal: false });
  // Stored as they arrived: the four came while our first reply was being written.
  expect(stored.map((m) => m.role)).toEqual(["guest", "guest", "guest", "guest", "guest", "agent", "agent"]);
});

it("a message stored while a reply runs is answered in the next round, after that reply: the history ends with the guest's message", async () => {
  const reply1 = gate();
  const { prompts, conv } = await serve([{ text: "Sorry about the boiler, here is what to try first.", gate: reply1.p }, { text: "Thanks, I'll tell the technician about the red light." }]);
  const first = send(conv.id, "No hot water");
  await until(() => prompts.length === 1);
  const second = send(conv.id, "there is a red light");
  await second.stored;
  reply1.open();
  const [a, b] = await Promise.all([first.done, second.done]);
  expect(prompts).toHaveLength(2);
  expect(JSON.stringify(prompts[0])).not.toContain("there is a red light");
  expect(a.text).toContain("here is what to try first");
  expect(b.text).toContain("red light");
  // Stored: guest A, guest E, our reply R1. The model reads A, R1, E: E last, R1 before it.
  const p = prompts[1] as Prompt;
  expect(p.at(-1)!.role).toBe("user");
  expect(said(p.at(-1)!)).toContain("there is a red light");
  expect(p.at(-2)!.role).toBe("assistant");
  expect(said(p.at(-2)!)).toContain("here is what to try first");
});

it("a take-over mid-reply: the reply stops and is not stored; the message waiting behind it is not answered by the concierge", async () => {
  const reply1 = gate();
  const { s, prompts, conv } = await serve([{ text: "Sorry about that. Let me look at what to try first.", gate: reply1.p }]);
  const first = send(conv.id, "No hot water");
  await until(() => prompts.length === 1);
  const second = send(conv.id, "hello?");
  await second.stored;
  await s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
  const [a, b] = await Promise.all([first.done, second.done]);
  expect(a.chunks.some((c) => c.type === "data-handoff")).toBe(true);
  expect(b.chunks.some((c) => c.type === "data-handoff")).toBe(true);
  expect((await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role === "agent")).toHaveLength(0);
  expect(prompts).toHaveLength(1);
});

it("a timeout: the guest gets the fixed line and the team gets a note; the next message gets its own round", async () => {
  const never = gate();
  const { s, conv } = await serve([{ text: "This answer never comes.", gate: never.p }, { text: "Here again." }], (c) => {
    c.turnTimeoutMs = 50;
  });
  const first = await send(conv.id, "There's no hot water").done;
  expect(first.text).not.toContain("never comes");
  const all = await s.conversations.messages(conv.id, { includeInternal: true });
  expect(all.find((m) => m.internal && m.role === "system")?.text).toBe("Fixie could not answer: no answer within 0 s");
  const reply = all.find((m) => m.role === "agent" && !m.internal)!;
  expect(first.text).toBe(reply.text);
  expect(reply.text).toBe("Sorry, I can't answer right now. A colleague will reply here. In an emergency, call 112.");
  const second = await send(conv.id, "ok thanks").done;
  expect(second.chunks.some((c) => c.type === "data-answered-with")).toBe(false);
  expect(second.text).toBeTruthy();
});

it("a model error: the guest gets the fixed line, the team gets a note and a colleague is called in", async () => {
  const { s, conv } = await serve([{ fail: "overloaded" }]);
  const r = await send(conv.id, "There's no hot water").done;
  expect(JSON.stringify(r.chunks)).not.toContain("overloaded");
  const all = await s.conversations.messages(conv.id, { includeInternal: true });
  expect(all.map((m) => [m.role, m.internal])).toEqual([["guest", false], ["system", true], ["agent", true], ["agent", false]]);
  expect(all[2]!.text).toBe("Fixie added Lena Meyer: Fixie could not answer (the model failed).");
  expect(r.text).toBe(all[3]!.text);
});

it("a guest app that goes away mid-reply: its message is stored and the reply is stored for when it comes back", async () => {
  const reply1 = gate();
  const { s, prompts, conv } = await serve([{ text: "Sorry about the boiler.", gate: reply1.p }]);
  const away = new AbortController();
  const first = send(conv.id, "No hot water", away.signal);
  await first.stored;
  await until(() => prompts.length === 1);
  away.abort();
  await first.done.catch(() => undefined);
  reply1.open();
  await until(async () => (await s.conversations.messages(conv.id, { includeInternal: false })).some((m) => m.role === "agent"));
  expect((await s.conversations.messages(conv.id, { includeInternal: false })).map((m) => `${m.role}:${m.text}`)).toEqual(["guest:No hot water", "agent:Sorry about the boiler."]);
});

/** A prompt's conversation as plain lines: the guest's words, our replies' words (system notes left out). */
const lines = (p: unknown) =>
  (p as { role: string; content: { type: string; text?: string }[] | string }[])
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => (Array.isArray(m.content) ? m.content.flatMap((c) => (c.type === "text" && c.text ? [c.text.split("\n")[0]!] : [])).join(" ") : m.content));

it("every later round reads each guest message right before the reply that read it: [hi, R1, 2–5, R2, 6], also after a restart", async () => {
  const r1 = gate();
  const r2 = gate();
  const settled = gate();
  const { s, prompts, conv } = await serve([{ text: "R1", gate: r1.p }, { text: "R2", gate: r2.p }, { text: "R3" }, { text: "R4" }], (c) => {
    c.settleWait = () => settled.p;
  });
  settled.open();
  const hi = send(conv.id, "hi");
  await until(() => prompts.length === 1);
  const four: ReturnType<typeof send>[] = [];
  for (const t of ["two", "three", "four", "five"]) {
    const f = send(conv.id, t);
    four.push(f);
    await f.stored; // one after another, as the guest app's outbox sends them
  }
  r1.open();
  await until(() => prompts.length === 2);
  const six = send(conv.id, "six");
  await six.stored;
  r2.open();
  await Promise.all([hi.done, ...four.map((f) => f.done), six.done]);
  expect(prompts).toHaveLength(3);
  expect(lines(prompts[1])).toEqual(["hi", "R1", "two", "three", "four", "five"]);
  expect(lines(prompts[2])).toEqual(["hi", "R1", "two", "three", "four", "five", "R2", "six"]);
  // A restart: a fresh ChatService on the same database reads the same history.
  const { model, prompts: after } = scriptedModel([{ text: "R4" }]);
  const fresh = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  const reader = fresh.turn(conv.id, "seven").getReader();
  while (!(await reader.read()).done);
  expect(lines(after[0])).toEqual(["hi", "R1", "two", "three", "four", "five", "R2", "six", "R3", "seven"]);
});

it("[A, R1, E, R2, F]: a message stored during a reply stands after that reply in every later round", async () => {
  const r1 = gate();
  const { prompts, conv } = await serve([{ text: "R1", gate: r1.p }, { text: "R2" }, { text: "R3" }]);
  const a = send(conv.id, "A");
  await until(() => prompts.length === 1);
  const e = send(conv.id, "E");
  await e.stored;
  r1.open();
  await Promise.all([a.done, e.done]);
  await send(conv.id, "F").done;
  expect(lines(prompts[1])).toEqual(["A", "R1", "E"]);
  expect(lines(prompts[2])).toEqual(["A", "R1", "E", "R2", "F"]);
});

/** "hi" answered by R1; A stored while R1 runs; a colleague takes over before A's round, which stores no reply. */
async function takeOverAfterR1() {
  const r1 = gate();
  const settled = gate();
  const served = await serve([{ text: "R1", gate: r1.p }, { text: "R2" }], (c) => {
    c.settleWait = () => settled.p;
  });
  const { s, prompts, conv } = served;
  const hi = send(conv.id, "hi");
  await until(() => prompts.length === 1);
  const a = send(conv.id, "A");
  await a.stored; // stored before R1
  r1.open();
  await until(async () => (await s.conversations.messages(conv.id, { includeInternal: false })).some((m) => m.role === "agent"));
  // R1 is stored (after A); A's round waits to settle. Lena takes over: A's round reads A and stores no reply.
  await s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
  settled.open();
  const [, ra] = await Promise.all([hi.done, a.done]);
  expect(ra.chunks.some((c) => c.type === "data-handoff")).toBe(true);
  return served;
}

it("a round that stored no reply leaves its messages where it read them: [hi, R1, A, B]", async () => {
  const { s, prompts, conv } = await takeOverAfterR1();
  await s.conversations.setMode(conv.id, { mode: "agent", assigneeId: null }, lena);
  await send(conv.id, "B").done;
  expect(lines(prompts.at(-1))).toEqual(["hi", "R1", "A", "B"]);
});

it("with a colleague's message after the take-over: [hi, R1, A, C, B]", async () => {
  const { s, prompts, conv } = await takeOverAfterR1();
  await s.conversations.post(conv.id, { role: "staff", text: "C", audience: "everyone" }, lena);
  await s.conversations.setMode(conv.id, { mode: "agent", assigneeId: null }, lena);
  await send(conv.id, "B").done;
  // A colleague's message reaches the model marked as theirs (toModelMessages).
  expect(lines(prompts.at(-1))).toEqual(["hi", "R1", "A", "(A colleague replied) C", "B"]);
});

it("a round that throws tells the messages it read 'no answer', not 'answered'", async () => {
  const g = gate();
  const { chat, conv } = await serve([{ text: "R1" }]);
  // The round of the first message reads both and throws inside the turn.
  (chat as unknown as { run: () => Promise<void> }).run = async () => {
    await g.p;
    throw new Error("broken");
  };
  const release = gate();
  void (chat as unknown as { serial: (k: string, w: () => Promise<void>) => Promise<void> }).serial(conv.id, () => release.p);
  const a = send(conv.id, "A");
  await a.stored;
  const b = send(conv.id, "B");
  await b.stored;
  release.open();
  g.open();
  const [, rb] = await Promise.all([a.done, b.done]);
  expect(rb.chunks.find((c) => c.type === "data-answered-with")?.data).toMatchObject({ ended: "no_answer" });
});

it("after a restart, a guest message the old process stored and never read is answered at start-up", async () => {
  const { s, prompts, conv } = await serve([{ text: "R1" }, { text: "Sorry, here is my answer to your second message." }]);
  await send(conv.id, "hi").done;
  // The old process stored this one and stopped before any round read it.
  await s.conversations.post(conv.id, { role: "guest", text: "are you there?", audience: "everyone" }, { type: "guest" });
  const { model, prompts: after } = scriptedModel([{ text: "Yes, I'm here." }]);
  const fresh = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  // A process started after the message was stored.
  (fresh as unknown as { startedAt: string }).startedAt = new Date(Date.now() + 1000).toISOString();
  expect(await fresh.catchUp()).toContain(conv.id);
  await until(async () => (await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role === "agent").length === 2);
  expect(prompts).toHaveLength(1);
  expect(lines(after[0])).toEqual(["hi", "R1", "are you there?"]);
});
