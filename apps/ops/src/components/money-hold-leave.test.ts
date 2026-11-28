// @vitest-environment happy-dom
/**
 * a held refund or move is the console's, not the component's. The real refund callout and the
 * real "Move the guest" dialog are mounted, the action is held, the component goes away (the panel is
 * left, the dialog is closed): nothing is sent early, and the console's timer sends once at 10 seconds.
 */
import type { Decision, FixCallout, PanelCase } from "@stayfix/contracts";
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
vi.mock("@/lib/panel", () => ({ usePanel: () => ({ setTab: () => {} }) }));

import { MONEY_HOLD_MS, resetMoneyHolds } from "@/lib/money-hold";
import { relocationQuery, messagesQuery } from "@/lib/queries";
import { FixDialogs } from "./case/fix-dialogs";
import { RefundCallout } from "./case/refund-callout";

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

const refund = { id: "dec_1", title: "Refund for Mei", status: "open", decider: "team", askedBy: { type: "agent", agentId: "concierge" }, waitingFor: [], amountCents: 6_000, alreadyCents: 0, limitCents: 10_000, reason: "No hot water for a night." } as unknown as Decision;
const callout = { kind: "refund_request", title: "Mei asks for a refund", body: "", guestName: "Mei Rossi", decisionId: "dec_1" } as unknown as Extract<FixCallout, { kind: "refund_request" }>;
const panelCase = { card: { caseId: "case_1" }, conversationId: "conv_1", refunds: [refund] } as unknown as PanelCase;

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

  it("the refund callout: approved and held, the panel is left, sent once when its 10 seconds end", async () => {
    mount(createElement(RefundCallout, { c: callout, d: panelCase, primary: true, box: (children: ReactNode) => children }));
    act(() => button(/^Approve €60\.00$/).click());
    unmount();
    await act(async () => vi.advanceTimersByTimeAsync(MONEY_HOLD_MS - 100));
    expect(sent).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]!.slice(0, 2)).toEqual(["POST", "/decisions/dec_1/decide"]);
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
