import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRefetchBatch } from "./refetch-batch";

const READ_MS = 1_200;
const KEYS = ["board-cases", "jobs", "case"];

/** A client whose reads take READ_MS, each key watched by one observer; it counts reads started and cancelled, and when each started. */
function harness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const started: Record<string, number[]> = {};
  const cancelled: Record<string, number> = {};
  const observers = KEYS.map((key) => {
    started[key] = [];
    cancelled[key] = 0;
    const o = new QueryObserver(client, {
      queryKey: [key],
      queryFn: ({ signal }) =>
        new Promise((resolve, reject) => {
          started[key]!.push(Date.now());
          const t = setTimeout(() => resolve(Date.now()), READ_MS);
          signal.addEventListener("abort", () => {
            clearTimeout(t);
            cancelled[key]!++;
            reject(new Error("aborted"));
          });
        }),
    });
    return o.subscribe(() => {});
  });
  return { client, started, cancelled, stop: () => observers.forEach((u) => u()) };
}

beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => vi.useRealTimers());

describe("refetch batch", () => {
  it("reads each key at most twice for an action whose events come over two seconds, cancels nothing, and ends on a read after the last event", async () => {
    const h = harness();
    await vi.advanceTimersByTimeAsync(READ_MS + 10);
    for (const key of KEYS) h.started[key] = [];
    const t0 = Date.now();
    const batch = createRefetchBatch(h.client);
    const offsets = [0, 120, 450, 900, 1_400, 1_900];
    for (const [i, at] of offsets.entries()) {
      await vi.advanceTimersByTimeAsync(at - (offsets[i - 1] ?? 0));
      batch.add(KEYS);
    }
    await vi.advanceTimersByTimeAsync(6_000);
    for (const key of KEYS) {
      expect(h.started[key]!.length).toBeLessThanOrEqual(2);
      expect(h.cancelled[key]).toBe(0);
      expect(h.started[key]!.at(-1)!).toBeGreaterThan(t0 + 1_900);
    }
    batch.stop();
    h.stop();
  });

  it("one event is read once, after the quiet time", async () => {
    const h = harness();
    await vi.advanceTimersByTimeAsync(READ_MS + 10);
    for (const key of KEYS) h.started[key] = [];
    const batch = createRefetchBatch(h.client);
    batch.add(["board-cases"]);
    await vi.advanceTimersByTimeAsync(599);
    expect(h.started["board-cases"]).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.started["board-cases"]!.length).toBe(1);
    expect(h.started.jobs).toEqual([]);
    batch.stop();
    h.stop();
  });
});
