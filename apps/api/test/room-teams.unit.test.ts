import { ORGANISATION_ID, teamJoinsRooms } from "@stayfix/contracts";
import { expect, it } from "vitest";

it("a room takes its apartments' managers' teams and the platform's guest communication, no other partner's", () => {
  expect(teamJoinsRooms({ kind: "property_management", managerId: "m_isar" }, ["m_isar"])).toBe(true);
  expect(teamJoinsRooms({ kind: "guest_communication", managerId: ORGANISATION_ID }, ["m_isar"])).toBe(true);
  expect(teamJoinsRooms({ kind: "guest_communication", managerId: "m_isar" }, [ORGANISATION_ID])).toBe(false);
  expect(teamJoinsRooms({ kind: "property_management", managerId: ORGANISATION_ID }, ["m_isar"])).toBe(false);
});
