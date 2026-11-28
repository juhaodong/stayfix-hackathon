import type { OwnerOverview, OwnerTicketView } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

import { COULD_NOT_CONFIRM, judge, REQUEST_CHANGED } from "./decision";

/** a decision with no definite answer is settled only by what the overview shows about this very request. */
describe("the owner's decision when its answer is lost", () => {
  const request = { ticketId: "t1", ownerId: "o1", requestedAt: "2026-11-27T09:00:00.000Z" };
  const ticket = (approval: Partial<NonNullable<OwnerTicketView["approval"]>> | null) =>
    ({ id: "t1", approval: approval && { ownerId: "o1", status: "pending", amountEur: 850, reason: "", requestedAt: request.requestedAt, decidedAt: null, note: null, ...approval } }) as OwnerTicketView;
  const overview = (waiting: OwnerTicketView[], recent: OwnerTicketView[] = []) => ({ awaitingApproval: waiting, recent }) as unknown as OwnerOverview;

  it("this owner's decision on this very request: said as the card's result, from what the overview shows", () => {
    expect(judge(request, overview([], [ticket({ status: "approved" })]))).toEqual({ decided: "You approved €850." });
    expect(judge(request, overview([], [ticket({ status: "declined" })]))).toEqual({ decided: "You declined €850." });
  });
  it("asked again, withdrawn, another owner's or gone: the request changed, nothing was decided", () => {
    expect(judge(request, overview([ticket({ requestedAt: "2026-11-27T10:00:00.000Z", amountEur: 900 })]))).toEqual({ changed: REQUEST_CHANGED });
    expect(judge(request, overview([], [ticket(null)]))).toEqual({ changed: REQUEST_CHANGED });
    expect(judge(request, overview([], [ticket({ ownerId: "o2", status: "approved" })]))).toEqual({ changed: REQUEST_CHANGED });
    expect(judge(request, overview([]))).toEqual({ changed: REQUEST_CHANGED });
  });
  it("still waiting, or the overview unreadable: we could not confirm it, and the card stays", () => {
    expect(judge(request, overview([ticket({})]))).toEqual({ unsure: COULD_NOT_CONFIRM });
    expect(judge(request, null)).toEqual({ unsure: COULD_NOT_CONFIRM });
  });
  it("the words are the dictionary's", () => {
    expect([COULD_NOT_CONFIRM, REQUEST_CHANGED]).toEqual(["We could not confirm your decision. Try again.", "This request changed while we were trying. Nothing was decided."]);
  });
});
