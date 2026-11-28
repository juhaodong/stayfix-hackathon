import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { withReading } from "./commands";

/** The checked commands send the case's basedOn the panel read; the others never do. */
describe("withReading", () => {
  const qc = new QueryClient();
  qc.setQueryData(["case", "c1"], { basedOn: 41 });

  it("adds the reading to closing and to moving the guest", () => {
    expect(withReading(qc, { kind: "case_status", caseId: "c1", body: { to: "resolved" } })).toMatchObject({ body: { to: "resolved", basedOn: 41 } });
    expect(withReading(qc, { kind: "relocate", caseId: "c1", body: { unitId: "u2" } })).toMatchObject({ body: { unitId: "u2", basedOn: 41 } });
  });

  it("leaves reopening, other commands and an unread case alone", () => {
    const reopen = { kind: "case_status" as const, caseId: "c1", body: { to: "in_progress" as const } };
    expect(withReading(qc, reopen)).toBe(reopen);
    const other = { kind: "relocate" as const, caseId: "c9", body: { unitId: "u2" } };
    expect(withReading(qc, other)).toBe(other);
  });
});
