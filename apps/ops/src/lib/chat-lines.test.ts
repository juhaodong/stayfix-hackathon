import { describe, expect, it } from "vitest";
import { chatLines } from "./chat-lines";

const line = (id: string, audience: "everyone" | "team" | "private") => ({ id, audience });

describe("chatLines", () => {
  const room = [line("guest", "everyone"), line("note", "team"), line("mine", "private"), line("fixie-summary", "team"), line("reply", "everyone")];

  it("never shows a team message in a guest's chat timeline", () => {
    const shown = chatLines(room, true);
    expect(shown.some((m) => m.audience === "team")).toBe(false);
    expect(shown.map((m) => m.id)).toEqual(["guest", "mine", "reply"]);
  });

  it("keeps every line of the team's own group (no guest in it)", () => {
    expect(chatLines(room, false).map((m) => m.id)).toEqual(room.map((m) => m.id));
  });
});
