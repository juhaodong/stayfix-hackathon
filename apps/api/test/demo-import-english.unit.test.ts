import { describe, expect, it } from "vitest";
import { englishOfImported } from "../src/seed/demo.controller.js";

const orm = (find: () => Promise<{ id: string }[]>) => ({ em: { fork: () => ({ find }) } }) as never;

describe("English for imported lines, after the import's answer", () => {
  it("a failing database read does not reject", async () => {
    const translation = { onMessage: async () => undefined };
    await expect(englishOfImported(orm(() => Promise.reject(new Error("connection closed"))), translation, ["S14"])).resolves.toBeUndefined();
  });

  it("a failing translation does not reject and the other lines are still translated", async () => {
    const asked: string[] = [];
    const translation = {
      onMessage: async (id: string) => {
        asked.push(id);
        if (id === "msg-a") throw new Error("provider down");
      },
    };
    await expect(englishOfImported(orm(async () => [{ id: "msg-a" }, { id: "msg-b" }]), translation, ["S14"])).resolves.toBeUndefined();
    expect(asked).toEqual(["msg-a", "msg-b"]);
  });
});
