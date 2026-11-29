import { DomainEvent } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

import { INVALIDATES, queriesFor } from "./invalidation";

/**
 * What the console refetched for an event before the table: the table must say the same.
 * Whatever refetched the apartments list also refetches one apartment's page ("apartment"), and an
 * apartment's own change (`unit.changed`) refetches both.
 */
function before(type: string): string[] {
  const always = ["board-cases", "jobs", "case"];
  // A lock's or its door's report, what Fixie may do there and a device Fixie set are an apartment's own change too.
  if (type === "unit.changed" || type === "unit.fixie_changed" || type === "device.set" || type.startsWith("lock.") || type.startsWith("door.")) return [...always, "apartments", "apartment"];
  const withPage = (keys: string[]) => (keys.includes("apartments") ? [...keys, "apartment"] : keys);
  return withPage(legacy(type, always));
}
function legacy(type: string, always: string[]): string[] {
  if (type.startsWith("message.") || type.startsWith("conversation.") || type.startsWith("call.")) return [...always, "messages", "teams", "apartments"];
  // The owner's ask and answer on a cost are decision events.
  if (type.startsWith("ticket.") || type.startsWith("decision.") || type.startsWith("appointment.")) return [...always, "teams", "apartments", "relocation"];
  if (type.startsWith("case.") || type.startsWith("reservation.")) return [...always, "messages", "teams", "apartments", "relocation"];
  if (type.startsWith("playbook.")) return [...always, "playbooks"];
  return always;
}

describe("what an event refetches", () => {
  const types = DomainEvent.options.map((o) => o.shape.type.value);
  it("has a row for every event type and nothing else", () => {
    expect(Object.keys(INVALIDATES).sort()).toEqual([...types].sort());
  });
  it("refetches what it did before the table, for every event type", () => {
    for (const t of types) expect([t, [...queriesFor(t)].sort()]).toEqual([t, before(t).sort()]);
  });
  it("an unknown type refreshes the board, the jobs and the case", () => {
    expect(queriesFor("something.new")).toEqual(["board-cases", "jobs", "case"]);
  });
});
