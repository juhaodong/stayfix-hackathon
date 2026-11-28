// @vitest-environment happy-dom
/**
 * a held refund or move is the console's, not the component's. The real RefundPreview and the
 * real "Move the guest" dialog are mounted, the action is held, the component goes away (the panel is
 * left, the dialog is closed): nothing is sent early, and the console's timer sends once at 10 seconds.
 */
import type { Document } from "@stayfix/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.fn(async (..._args: unknown[]) => ({}));
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  send: (...args: unknown[]) => sent(...args),
  api: async () => [],
}));
vi.mock("@/lib/panel", () => ({ usePanel: () => ({ setTab: () => {}, openDoc: () => {} }) }));

import { MONEY_HOLD_MS, resetMoneyHolds } from "@/lib/money-hold";
import { relocationQuery, messagesQuery } from "@/lib/queries";
import { FixDialogs } from "./case/fix-dialogs";
import { RefundPreview } from "./docs/refund";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
const mount = (el: ReactNode, qc = new QueryClient()) => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(QueryClientProvider, { client: qc }, el)));
  return qc;
};
const unmount = () => act(() => root?.unmount());
const button = (label: RegExp) => [...document.querySelectorAll("button")].find((b) => label.test(b.textContent ?? "")) as HTMLButtonElement;

const doc = {
  id: "doc_1",
  title: "Refund for Mei",
  body: { to: { name: "Mei Rossi", line: "" } },
  decide: { you: true, limitCents: 10_000, alreadyCents: 0, lead: false, leads: ["Jonas Becker"] },
} as unknown as Document;

describe("leaving does not send a held refund or move", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sent.mockClear();
  });
  afterEach(() => {
    resetMoneyHolds();
    root = null;
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("the refund preview: held, the panel is left, sent once when its 10 seconds end", async () => {
    mount(createElement(RefundPreview, { doc, cents: 6_000, onBack: () => {}, onProblem: () => {} }));
    act(() => button(/^Send €60 to Mei$/).click());
    unmount();
    await act(async () => vi.advanceTimersByTimeAsync(MONEY_HOLD_MS - 100));
    expect(sent).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]!.slice(0, 2)).toEqual(["POST", "/documents/doc_1/send"]);
  });

  it("the move dialog: held, the dialog is closed, sent once when its 10 seconds end", async () => {
    const qc = new QueryClient();
    qc.setQueryData(relocationQuery("case_1").queryKey, [{ unitId: "u_204", code: "BER-KRZ-204", name: "Kreuzberg 204", address: "Oranienstraße 31", bedrooms: 3, maxGuests: 6, sameBuilding: false, openIssues: 0 }]);
    qc.setQueryData(messagesQuery("conv_1").queryKey, []);
    let closed = false;
    mount(createElement(FixDialogs, { open: { kind: "move", caseId: "case_1", guestName: "Mei Rossi", conversationId: "conv_1" }, onClose: () => (closed = true) }), qc);
    const radio = document.querySelector('input[type="radio"]') as HTMLInputElement;
    act(() => radio.click());
    act(() => button(/^Move Mei now$/).click());
    expect(closed).toBe(true);
    unmount();
    await act(async () => vi.advanceTimersByTimeAsync(MONEY_HOLD_MS - 100));
    expect(sent).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]!.slice(0, 2)).toEqual(["POST", "/cases/case_1/move-guest"]);
  });
});
