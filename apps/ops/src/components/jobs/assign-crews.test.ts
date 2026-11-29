import { ORGANISATION_ID, type Team } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

import { crewsFor } from "./assign-crews";

const team = (id: string, kind: Team["kind"], managerId: string): Team => ({ id, kind, name: id, city: null, managerId, people: [{ id: `${id}-p`, name: `${id} person` }] });
const TEAMS = [team("gc-platform", "guest_communication", ORGANISATION_ID), team("gc-isar", "guest_communication", "m_isar"), team("gc-other", "guest_communication", "m_other"), team("pm-berlin", "property_management", ORGANISATION_ID)];

describe("crewsFor", () => {
  it("a job: its own team", () => {
    expect(crewsFor(TEAMS, { team: "guest_communication", teamId: "gc-isar" }).map((t) => t.id)).toEqual(["gc-isar"]);
  });
  it("a platform case's guest: only the platform's guest communication, never a partner's", () => {
    expect(crewsFor(TEAMS, { team: "guest_communication", managerId: ORGANISATION_ID }).map((t) => t.id)).toEqual(["gc-platform"]);
  });
  it("a partner's case: its own guest communication and the platform's, not another partner's", () => {
    expect(crewsFor(TEAMS, { team: "guest_communication", managerId: "m_isar" }).map((t) => t.id)).toEqual(["gc-platform", "gc-isar"]);
  });
});
