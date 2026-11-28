import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { actionFailed, api, ApiError, retryWhileUnreachable } from "./api";
import { failureShown, isUnreachable, markReached, markStreamDown, markStreamUp, onBack, outcomeUnknown, readReach, refetchOnBack, retryDelay, SAY_AFTER_MS, serverDown } from "./reach";

/** a failure that is ours is said in plain words and retried; a refusal is neither. */
describe("what a failure is", () => {
  it("the whole server is down only when nothing answers or a proxy says so; our own 500 is one request", () => {
    expect([0, 502, 503, 504].map((status) => serverDown(new ApiError(status, "x")))).toEqual([true, true, true, true]);
    expect(serverDown(new ApiError(500, "x"))).toBe(false);
    expect(isUnreachable(new ApiError(500, "x"))).toBe(true);
    expect(isUnreachable(new ApiError(404, "x"))).toBe(false);
    expect(isUnreachable(new ApiError(409, "x"))).toBe(false);
    expect([0, 502, 504, 500, 503].map((status) => outcomeUnknown(new ApiError(status, "x")))).toEqual([true, true, true, false, false]);
  });

  it("a screen's read tries again while it fails on our side, never on a 404", () => {
    expect(retryWhileUnreachable(25, new ApiError(500, "x"))).toBe(true);
    expect(retryWhileUnreachable(0, new ApiError(404, "No case"))).toBe(false);
    expect([0, 1, 2, 3, 4, 10].map(retryDelay)).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
  });

  it("an action says \"was not\" only for the api's refusal, with its reason; every other failure is \"could not confirm\"", () => {
    const what = { not: "The job was not added.", unsure: "We could not confirm that the job was added." };
    const unsure = "We could not confirm that the job was added. Try again.";
    // A commit that answered 500 may have happened: no failure of ours says it did not.
    for (const status of [0, 500, 502, 503, 504]) expect(actionFailed(new ApiError(status, "x"), what)).toBe(unsure);
    expect(actionFailed(new SyntaxError("Unexpected token < in JSON"), what)).toBe(unsure);
    expect(actionFailed(new ApiError(409, "This proposal is already published."), what)).toBe("The job was not added. This proposal is already published.");
    expect(actionFailed(new ApiError(0, "x"))).toBe("We could not confirm that it went through. Try again.");
  });

  it("a failure is said after two failed tries or five seconds, not on one failed poll", () => {
    expect(failureShown(1, 1000, 1000 + SAY_AFTER_MS - 1)).toBe(false);
    expect(failureShown(2, 1000, 1001)).toBe(true);
    expect(failureShown(1, 1000, 1000 + SAY_AFTER_MS)).toBe(true);
  });
});

describe("one read keeps failing while the others answer", () => {
  const calls = new Map<string, number>();
  beforeEach(() => {
    vi.useFakeTimers();
    calls.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        calls.set(path, (calls.get(path) ?? 0) + 1);
        if (path.endsWith("case_mei")) return new Response(JSON.stringify({ statusCode: 500, message: "Internal server error" }), { status: 500 });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("only the failing read tries again, on its own backoff; nothing else is fetched again", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retryDelay } } });
    const off = onBack(() => void refetchOnBack(qc));
    const watch = (path: string) => new QueryObserver(qc, { queryKey: [path], queryFn: ({ signal }) => api(path, { signal }), retry: retryWhileUnreachable }).subscribe(() => {});
    const subs = ["/cases", "/cases/case_anna", "/cases/case_mei"].map(watch);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls.get("/cases")).toBe(1);
    expect(calls.get("/cases/case_anna")).toBe(1);
    // 0 s, 2 s, 6 s, 14 s (then 30 s later): its own backoff, never a storm.
    expect(calls.get("/cases/case_mei")).toBe(4);
    subs.forEach((u) => u());
    off();
  });

  it("when the server comes back, only what failed or is stale is fetched again, nothing in flight is restarted", async () => {
    // Played: up, down, up.
    let down = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        calls.set(path, (calls.get(path) ?? 0) + 1);
        if (down) return new Response("Bad gateway", { status: 503 });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retryDelay } } });
    const off = onBack(() => void refetchOnBack(qc));
    const watch = (path: string, retry: false | typeof retryWhileUnreachable) =>
      new QueryObserver(qc, { queryKey: [path], queryFn: ({ signal }) => api(path, { signal }), retry }).subscribe(() => {});
    const ok = watch("/cases", retryWhileUnreachable);
    await vi.advanceTimersByTimeAsync(100);
    expect(calls.get("/cases")).toBe(1);

    down = true;
    const bad = watch("/cases/case_mei", false);
    const probe = watch("/cases/case_anna", retryWhileUnreachable);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(readReach().down).toBe(true);
    expect(calls.get("/cases/case_mei")).toBe(1);

    down = false;
    // The probe's next try (at 6 s) answers: the server is back.
    await vi.advanceTimersByTimeAsync(4_000);
    expect(readReach().down).toBe(false);
    // What failed is read again once; what was fresh is not; nothing is fetched twice.
    expect(calls.get("/cases/case_mei")).toBe(2);
    expect(calls.get("/cases")).toBe(1);
    expect(calls.get("/cases/case_anna")).toBe(3);
    [ok, bad, probe].forEach((u) => u());
    off();
  });
});

describe("the console's one line", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("the stream down: said after five seconds, with when the screens were last current (not when the data last changed); gone when it is back", async () => {
    vi.setSystemTime(new Date("2026-11-27T09:00:00Z"));
    markReached(); // the last answer was at 09:00; the stream kept everything current after that
    vi.setSystemTime(new Date("2026-11-27T11:41:00Z"));
    markStreamDown();
    await vi.advanceTimersByTimeAsync(SAY_AFTER_MS - 100);
    expect(readReach().streamDown).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(readReach()).toMatchObject({ streamDown: true, currentAt: Date.parse("2026-11-27T11:41:00Z") });
    markStreamUp();
    expect(readReach().streamDown).toBe(false);
  });
});
