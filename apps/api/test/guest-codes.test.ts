/**
 * "What is the door code?" and "the Wi-Fi password?" are questions, answered by the
 * stay's rule on the rules concierge, and open no case: the code from check-in day, the Wi-Fi password
 * while staying, neither after check-out. "The code doesn't work" is still the locked-out problem.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { scriptedTurn } from "@stayfix/agents";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { CaseSchema, ReservationSchema } from "../src/entities/index.js";
import { createTestOrm, resetDb, services, legacyReservation } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const day = 86_400_000;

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
  const stay = (id: string, from: number, to: number, status: string) =>
    em.create(ReservationSchema, legacyReservation({ id, code: id.toUpperCase(), unit: "u2", guest: { name: `Guest ${id}`, email: `${id}@example.com`, language: "en" }, checkIn: new Date(Date.now() + from * day), checkOut: new Date(Date.now() + to * day), guests: 1, channel: "direct", status, purpose: "leisure" }) as never);
  stay("r_soon", 2, 5, "upcoming");
  stay("r_gone", -9, -4, "checked_out");
  await em.flush();
});

async function guest(reservationId: string) {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  const conv = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
  const scope = { conversationId: conv.id, reservationId };
  const say = async (text: string) => {
    await s.conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    const turn = await scriptedTurn(agents.deps.concierge, scope, text, await s.conversations.messages(conv.id, { includeInternal: false }));
    await s.conversations.post(conv.id, { role: "agent", text: turn.reply, audience: "everyone" }, agent);
    return turn.reply;
  };
  const cases = () => orm.em.fork().count(CaseSchema, { conversation: conv.id });
  return { say, cases };
}

it("before the stay: the rule, no code, no password, no case", async () => {
  const g = await guest("r_soon");
  const code = await g.say("What is the door code?");
  expect(code).toMatch(/^You'll get the door code here on your arrival day, \w+day \d+ \w+, Guest\.$/);
  const wifi = await g.say("And the wifi password?");
  expect(wifi).toMatch(/^You'll get the Wi-Fi password when your stay starts on/);
  expect(code + wifi).not.toMatch(/123456|stuck outside|Smart locks/);
  expect(await g.cases()).toBe(0);
});

it("after the stay: neither, said kindly, and no case", async () => {
  const g = await guest("r_gone");
  const reply = await g.say("Can you tell me the door code?");
  expect(reply).toMatch(/^Your stay ended on .+, so I can't give you the door code any more\./);
  expect(await g.say("what's the wifi password")).toMatch(/can't give you the Wi-Fi password any more/);
  expect(await g.cases()).toBe(0);
});

it("during the stay: the code and the Wi-Fi password, still no case", async () => {
  const g = await guest("r1");
  expect(await g.say("What's the door code again?")).toBe("The door code is 123456. Type the code.");
  expect(await g.say("What is the Wi-Fi password?")).toBe("The network is “test” and the password is test.");
  expect(await g.cases()).toBe(0);
});

it("“the door code doesn't work” is still locked out", async () => {
  const g = await guest("r1");
  expect(await g.say("The door code doesn't work, I'm standing outside")).toMatch(/stuck outside/);
  expect(await orm.em.fork().findOne(CaseSchema, { reservation: "r1" })).toMatchObject({ playbookId: "locked_out" });
});

it("a bare “code” or “PIN” is not the door's: an error code, a bike room's, a safe's", async () => {
  for (const text of ["What does error code F.22 mean?", "What's the bike room code?", "What is the safe PIN?"]) {
    await resetDb(orm);
    const g = await guest("r1");
    expect(await g.say(text), text).not.toMatch(/door code is|123456/);
  }
});

it("the boiler's error code opens its case", async () => {
  const g = await guest("r1");
  await g.say("The boiler shows error code F.22, what does that mean?");
  expect(await orm.em.fork().findOne(CaseSchema, { reservation: "r1" })).toMatchObject({ playbookId: "no_hot_water" });
});

it("“I'm not sure what the door code is?” is a question, not a lockout", async () => {
  const g = await guest("r1");
  expect(await g.say("I'm not sure what the door code is?")).toBe("The door code is 123456. Type the code.");
  expect(await g.cases()).toBe(0);
});

it("names the arrival day in the apartment's zone", async () => {
  const em = orm.em.fork();
  // u2 is in Berlin: 23:30 UTC on Monday is already Tuesday there.
  const r = await em.findOneOrFail(ReservationSchema, "r_soon");
  r.checkInAt = new Date("2027-03-01T23:30:00Z");
  await em.flush();
  const g = await guest("r_soon");
  expect(await g.say("What is the door code?")).toContain("Tuesday 2 March");
});

it("a bare “code” is the door's when nothing says otherwise: “What's the code?”, “code?”, “Wie ist der Code?”", async () => {
  for (const text of ["What's the code?", "code?", "Wie ist der Code?"]) {
    await resetDb(orm);
    const g = await guest("r1");
    expect(await g.say(text), text).toBe("The door code is 123456. Type the code.");
    expect(await g.cases(), text).toBe(0);
  }
});

it("a bare “code?” before the stay gets the rule, and no case", async () => {
  const g = await guest("r_soon");
  expect(await g.say("What's the code?")).toMatch(/^You'll get the door code here on your arrival day/);
  expect(await g.cases()).toBe(0);
});

it("“What's the code? It's not opening” is a problem, not a question: no code as an answer, a case opens", async () => {
  const g = await guest("r1");
  expect(await g.say("What's the code? It's not opening")).not.toMatch(/door code is|123456/);
  // A problem case, a colleague takes it ("not opening" is not one of locked out's signals: the playbook's to add).
  expect(await orm.em.fork().count(CaseSchema, { reservation: "r1" })).toBe(1);
});

it("a safe box's or a post box's code is not the door's; a key box's is", async () => {
  for (const text of ["What's the safe box code?", "post box code?"]) {
    await resetDb(orm);
    const g = await guest("r1");
    expect(await g.say(text), text).not.toMatch(/door code is|123456/);
  }
  await resetDb(orm);
  const g = await guest("r1");
  expect(await g.say("What's the key box code?")).toBe("The door code is 123456. Type the code.");
});
