import { NotFoundException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { GuestController } from "../src/http/guest.controller.js";

const conversations = { get: async (id: string) => ({ id, reservationId: "rsv-000000000001" }) };
const controller = () => new GuestController({} as never, conversations as never, {} as never, {} as never);

describe("the desktop's QR code", () => {
  it("is a one-time code for the guest's own stay: used once, then gone", async () => {
    const c = controller();
    const { code, expiresAt } = await c.handoff("cnv-000000000001");
    expect(code).toMatch(/^[A-Z2-7]{10}$/);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(c.redeem({ code })).toEqual({ reservationId: "rsv-000000000001" });
    expect(() => c.redeem({ code })).toThrow(NotFoundException);
  });

  it("keeps the code on screen and the one before it per conversation, no more", async () => {
    const c = controller();
    const first = await c.handoff("cnv-000000000001");
    const second = await c.handoff("cnv-000000000001");
    const third = await c.handoff("cnv-000000000001");
    expect(() => c.redeem({ code: first.code })).toThrow(NotFoundException);
    expect(c.redeem({ code: second.code })).toEqual({ reservationId: "rsv-000000000001" });
    expect(c.redeem({ code: third.code })).toEqual({ reservationId: "rsv-000000000001" });
  });

  it("a code nobody made, or one past its ten minutes, opens nothing", async () => {
    const c = controller();
    expect(() => c.redeem({ code: "AAAAAAAAAA" })).toThrow(NotFoundException);
    const { code } = await c.handoff("cnv-000000000001");
    const now = Date.now;
    Date.now = () => now() + 11 * 60_000;
    try {
      expect(() => c.redeem({ code })).toThrow(NotFoundException);
    } finally {
      Date.now = now;
    }
  });
});
