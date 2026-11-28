// One line per event in the console's room. Run: pnpm --filter @stayfix/ops test
import assert from "node:assert/strict";
import { test } from "vitest";
import { pairUpdates } from "./pair-updates";

const at = (s: number) => new Date(Date.UTC(2026, 10, 27, 11, 0, s)).toISOString();
const msg = (id: string, s: number, over: Record<string, unknown>) => ({ id, conversationId: "c", role: "agent", text: id, internal: false, author: null, attachments: [], createdAt: at(s), ...over }) as never;
const update = (id: string, s: number, cause?: string) => msg(id, s, { kind: "update", text: "The technician expects to arrive around 12:05.", ...(cause ? { cause } : {}) });
const teamLine = (id: string, s: number, cause?: string) => msg(id, s, { internal: true, author: { id: "fixie", name: "Fixie" }, text: "Debug Tech expects to be there at 12:05 for “No hot water at U1”.", ...(cause ? { cause } : {}) });

test("an update and the team's line of the same event are one line, with what the guest was told under it", () => {
  const { told, hidden } = pairUpdates([teamLine("t1", 0, "ev1"), update("u1", 1, "ev1")]);
  assert.equal(told.get("t1")?.id, "u1");
  assert.deepEqual([...hidden], ["u1"]);
});

test("two jobs changing in the same second: each update goes with its own event's line, not the nearest", () => {
  const { told } = pairUpdates([teamLine("t1", 0, "evA"), teamLine("t2", 0, "evB"), update("uB", 0, "evB"), update("uA", 0, "evA")]);
  assert.equal(told.get("t1")?.id, "uA");
  assert.equal(told.get("t2")?.id, "uB");
});

test("the concierge's note next to an update is never paired; an update with no line of its event shows on its own", () => {
  const note = msg("n1", 0, { internal: true, author: { id: "fixie", name: "Fixie" }, text: "No hot water; phone at 9%." });
  const { told, hidden } = pairUpdates([note, update("u1", 0, "ev1"), teamLine("t9", 0, "ev9")]);
  assert.equal(told.size, 0);
  assert.equal(hidden.size, 0);
});

test("one click, two lines and two updates of the same cause: paired in order", () => {
  const { told } = pairUpdates([teamLine("t1", 0, "c1"), teamLine("t2", 0, "c1"), update("u1", 0, "c1"), update("u2", 0, "c1")]);
  assert.equal(told.get("t1")?.id, "u1");
  assert.equal(told.get("t2")?.id, "u2");
});

test("an update without a cause goes under a line that quotes a job of the case", () => {
  const { told, hidden } = pairUpdates([teamLine("t0", 0), update("u0", 1)], ["No hot water at U1"]);
  assert.equal(told.get("t0")?.id, "u0");
  assert.deepEqual([...hidden], ["u0"]);
});

test("an update without a cause is never paired under a line whose quoted words are not a job of the case", () => {
  // Fixie's own note quotes the guest: curly quotation marks, but not a job's title.
  const quoting = msg("q1", 0, { internal: true, author: { id: "fixie", name: "Fixie" }, text: "The guest wrote “the shower is cold again”." });
  const { told, hidden } = pairUpdates([quoting, update("u0", 1)], ["No hot water at U1"]);
  assert.equal(told.size, 0);
  assert.equal(hidden.size, 0);
  // Without the case's jobs (a guest who is only chatting), never.
  assert.equal(pairUpdates([teamLine("t0", 0), update("u0", 1)]).told.size, 0);
});

test("an update without a cause is not paired with a job's line written long before it", () => {
  assert.equal(pairUpdates([teamLine("t0", 0), update("u0", 30)], ["No hot water at U1"]).told.size, 0);
});

test("a guest's or a colleague's message is never paired, even with a cause", () => {
  const { told } = pairUpdates([msg("g1", 1, { role: "guest", cause: "ev1" }), msg("s1", 2, { role: "staff", internal: true, author: { id: "jonas", name: "Jonas" }, cause: "ev1" }), update("u1", 2, "ev1")]);
  assert.equal(told.size, 0);
});

test("an older update without a cause never hangs under the concierge's own note", () => {
  const note = msg("n1", 0, { internal: true, author: { id: "fixie", name: "Fixie" }, text: "No hot water; phone at 9%." });
  const { told, hidden } = pairUpdates([note, update("u0", 1)], ["No hot water at U1"]);
  assert.equal(told.size, 0);
  assert.equal(hidden.size, 0);
});
