import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { retryingRead, type ReadResult } from "./retry";

/** the guest's snapshot keeps trying by itself; a 404 starts a new session instead. */
describe("the snapshot read", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a failed read tries again by itself on a backoff until it succeeds", async () => {
    const answers: ReadResult[] = ["failed", "failed", "failed", "ok"];
    const read = vi.fn(async () => answers.shift() ?? "ok");
    const on = { ok: vi.fn(), gone: vi.fn(), failed: vi.fn() };
    retryingRead(read, on).now();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000); // 2 s
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4000); // then 4 s
    expect(read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(8000); // then 8 s: it answers
    expect(read).toHaveBeenCalledTimes(4);
    expect(on.failed).toHaveBeenCalledTimes(3);
    expect(on.ok).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(4); // nothing more once it succeeded
  });

  it("a 404 stops trying and says the conversation is gone", async () => {
    const read = vi.fn(async (): Promise<ReadResult> => "gone");
    const on = { ok: vi.fn(), gone: vi.fn(), failed: vi.fn() };
    retryingRead(read, on).now();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(on.gone).toHaveBeenCalledTimes(1);
  });

  it("\"Try again\" tries at once and starts the backoff over; stopped, it does nothing", async () => {
    const read = vi.fn(async (): Promise<ReadResult> => "failed");
    const on = { ok: vi.fn(), gone: vi.fn(), failed: vi.fn() };
    const r = retryingRead(read, on);
    r.now();
    await vi.advanceTimersByTimeAsync(7000); // 0, 2 s, 6 s
    expect(read).toHaveBeenCalledTimes(3);
    r.now();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(2000);
    expect(read).toHaveBeenCalledTimes(5);
    r.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(5);
  });
});
