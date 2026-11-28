import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { currentMoneyHolds, holdMoney, MONEY_HOLD_MS, MONEY_SENDING_MS, resetMoneyHolds, retryMoney, undoMoney } from "./money-hold";

const hold = (run: () => Promise<unknown>, key = "doc_1") => holdMoney({ key, label: "€60 goes to Mei", sendingLabel: "Sending €60 to Mei…", failedLabel: "€60 to Mei was not sent", run });

describe("a held refund or move", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    resetMoneyHolds();
    vi.useRealTimers();
  });

  it("the timer sends it once, when its 10 seconds end", async () => {
    const run = vi.fn(async () => {});
    hold(run);
    hold(run); // held again while held: nothing new
    await vi.advanceTimersByTimeAsync(MONEY_HOLD_MS - 1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("leaving sends nothing early: no component owns it, and the page going away sends nothing", async () => {
    const run = vi.fn(async () => {});
    hold(run);
    // Nothing listens to the page's pagehide.
    globalThis.dispatchEvent?.(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(MONEY_HOLD_MS / 2);
    expect(run).not.toHaveBeenCalled();
  });

  it("Undo sends nothing, ever", async () => {
    const run = vi.fn(async () => {});
    hold(run);
    undoMoney("doc_1");
    await vi.advanceTimersByTimeAsync(MONEY_HOLD_MS * 3);
    expect(run).not.toHaveBeenCalled();
  });

  it("a failure after the time is kept, with what was not done", async () => {
    hold(async () => Promise.reject(new Error("The record changed since this was written. Read it again.")));
    await vi.advanceTimersByTimeAsync(MONEY_HOLD_MS);
    expect(currentMoneyHolds()).toEqual([expect.objectContaining({ key: "doc_1", state: "failed", error: "The record changed since this was written. Read it again." })]);
  });

  it("a hold that slept sends nothing: the timer fires long after its time", async () => {
    const run = vi.fn(async () => {});
    hold(run);
    // The computer slept: the clock jumps an hour, then the timer fires.
    vi.setSystemTime(Date.now() + 3_600_000);
    await vi.advanceTimersByTimeAsync(MONEY_HOLD_MS);
    expect(run).not.toHaveBeenCalled();
    expect(currentMoneyHolds()).toEqual([expect.objectContaining({ state: "failed", stale: true })]);
    // "Send it again": held anew, then sent once.
    retryMoney("doc_1");
    await vi.advanceTimersByTimeAsync(MONEY_HOLD_MS);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("“Sending…” with no answer ends in the failure line after 30 seconds", async () => {
    hold(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(MONEY_HOLD_MS + MONEY_SENDING_MS);
    expect(currentMoneyHolds()).toEqual([expect.objectContaining({ state: "failed" })]);
  });
});
