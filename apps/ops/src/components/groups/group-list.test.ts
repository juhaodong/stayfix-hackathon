import { describe, expect, it } from "vitest";

import { sectioned, sectionOf, type GroupRow } from "./group-list";

const ME = "lena";
const row = (over: Partial<GroupRow>): GroupRow => ({ key: "k", open: { caseId: "k" }, title: "No heating", place: "Loft 31", guest: "Anna Z", at: "2026-11-28T10:00:00.000Z", line: "", ...over });
const person = (id: string | null, name = "Someone") => ({ state: "person" as const, person: { id, name }, job: null });

describe("the Cases list's sections", () => {
  it("a case nobody holds is open and needs someone, whatever list it came from", () => {
    expect(sectionOf(row({ handler: { state: "needs_someone", person: null, job: null } }), ME)).toBe("open");
    expect(sectionOf(row({ need: "waiting" }), ME)).toBe("open");
  });

  it("a handler wins over the board's need: held by me is mine, by Fixie is Fixie's, by a colleague is the team's", () => {
    expect(sectionOf(row({ need: "waiting", handler: person(ME) }), ME)).toBe("yours");
    expect(sectionOf(row({ need: "waiting", handler: { state: "fixie", person: null, job: null } }), ME)).toBe("fixie");
    expect(sectionOf(row({ need: "waiting", handler: person("jonas") }), ME)).toBe("team");
    expect(sectionOf(row({ handler: person(null, "Haustechnik Kowalczyk") }), ME)).toBe("team");
  });

  it("closed and Fixie-only chats go to their folded sections, before any handler", () => {
    expect(sectionOf(row({ muted: true, handler: { state: "needs_someone", person: null, job: null } }), ME)).toBe("closed");
    expect(sectionOf(row({ chat: true, need: "waiting" }), ME)).toBe("answered");
  });

  it("sections come in the list's order and empty ones are left out", () => {
    const rows = [row({ key: "a", handler: person("jonas") }), row({ key: "b", need: "waiting" }), row({ key: "c", handler: person(ME) })];
    expect(sectioned(rows, ME).map((g) => [g.section.id, g.rows.map((r) => r.key)])).toEqual([
      ["yours", ["c"]],
      ["open", ["b"]],
      ["team", ["a"]],
    ]);
  });
});
