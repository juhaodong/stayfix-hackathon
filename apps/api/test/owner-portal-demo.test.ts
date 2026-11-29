/** The owner portal a judge opens: the picker's list, and a repair waiting for an owner's OK in every demo world. */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MessageSchema } from "../src/entities/index.js";
import { externalEvent } from "../src/http/access.js";
import { JobViewService } from "../src/read/job-view.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo, STORY_SKIPS } from "../src/seed/demo.js";
import { readPack } from "../src/seed/pack.js";
import { restoreReplays } from "../src/seed/replays.js";
import { seedStory } from "../src/seed/story.js";
import { createTestOrm, services } from "./db.js";

const MEHMET = "2fcb089de60880a30459fbe0";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

let portal: OwnerPortalService;
beforeEach(async () => {
  await seedBase(orm);
  const s = services(orm);
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: async () => {} });
  portal = new OwnerPortalService(orm.em);
});

const waitingFor = async (ownerId: string) => (await portal.overview(ownerId)).awaitingApproval;

describe("a repair waits for an owner's OK", () => {
  it("in the snapshot world: the washing machine's repair at Kanalblick Loft, €380 above Mehmet's €300 limit, named by its apartment", async () => {
    const [ask] = await waitingFor(MEHMET);
    expect(ask).toMatchObject({ title: "Repair the washing machine when the part arrives", unitName: "Kanalblick Loft", unitCode: "LST-7305", approval: { status: "pending", amountEur: 380, limitEur: 300 } });
  });

  it("in the story world with the demo's situations added", async () => {
    await seedStory(orm, services(orm).conversations);
    await restoreReplays(orm, { timezone: readPack().meta.timezone, skip: STORY_SKIPS });
    expect(await waitingFor(MEHMET)).toHaveLength(1);
  });
});

describe("the owner's note on a decision", () => {
  it("reaches the job's assignee (a comment the field app reads), never a chat message", async () => {
    const s = services(orm);
    const [ask] = await waitingFor(MEHMET);
    const mark = s.published.length;
    await s.owners.decide(ask!.id, MEHMET, { approved: true, note: "Fine, please keep the receipt." }, { type: "owner", ownerId: MEHMET, name: "Mehmet Aksoy" });
    const shared = s.published.slice(mark).filter((e) => e.type === "ticket.comment" && !e.internal);
    expect(shared).toMatchObject([{ text: "The owner's note: “Fine, please keep the receipt.”" }]);
    const detail = await new JobViewService(orm.em, s.conversations).detail(ask!.key);
    expect(detail.timeline.filter(externalEvent).some((e) => e.type === "ticket.comment" && e.text.includes("keep the receipt"))).toBe(true);
    expect(await orm.em.fork().count(MessageSchema, { text: { $like: "%keep the receipt%" } })).toBe(0);
  });

  it("without a note, nothing is shared", async () => {
    const s = services(orm);
    const [ask] = await waitingFor(MEHMET);
    const mark = s.published.length;
    await s.owners.decide(ask!.id, MEHMET, { approved: false }, { type: "owner", ownerId: MEHMET, name: "Mehmet Aksoy" });
    expect(s.published.slice(mark).filter((e) => e.type === "ticket.comment" && !e.internal)).toHaveLength(0);
  });
});

describe("the picker's list", () => {
  it("each owner with their apartments' names and how many repairs wait for them; no email, no limit", async () => {
    const list = await portal.owners();
    const mehmet = list.find((o) => o.id === MEHMET)!;
    expect(mehmet).toEqual({ id: MEHMET, name: "Mehmet Aksoy", apartments: expect.arrayContaining(["Kanalblick Loft"]), waiting: 1 });
    expect(list.filter((o) => o.id !== MEHMET).every((o) => o.waiting === 0 && o.apartments.length > 0)).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/@|approvalLimit/);
  });
});
