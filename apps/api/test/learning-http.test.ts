import type { MikroORM } from "@mikro-orm/postgresql";
import { MikroOrmModule } from "@mikro-orm/nestjs";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitter2, EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { PlaybookCatalogue, PlaybookDetail, PlaybookProposal } from "@stayfix/contracts";
import { resetLearnedPlaybooks, type Playbook } from "@stayfix/playbook";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { DomainModule } from "../src/domain/domain.module.js";
import { DEMO_RESET } from "../src/domain/event-bus.js";
import { ReservationSchema } from "../src/entities/index.js";
import { BoardController } from "../src/http/board.controller.js";
import { AccessModule } from "../src/http/access.js";
import { PlaybookRevisionSchema } from "../src/learning/entities.js";
import { LearningModule } from "../src/learning/learning.module.js";
import { PlaybooksService } from "../src/learning/playbooks.service.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedLearning } from "../src/seed/learning.js";
import { createTestOrm, resetDb, legacyReservation } from "./db.js";
import { HTTP_GLOBALS } from "../src/app.module.js";

/** The learning routes in a running Nest app, as in AppModule. */
let orm: MikroORM;
let app: INestApplication;
let base: string;
const staff = { "content-type": "application/json", "x-staff-id": "lena", "x-staff-name": "Lena Meyer" };
const get = async (path: string) => {
  // The playbooks are the team's: a colleague asks.
  const r = await fetch(`${base}${path}`, { headers: staff });
  return { status: r.status, body: await r.json() };
};

beforeAll(async () => {
  orm = await createTestOrm();
  await resetDb(orm);
  class TestApp {}
  Module({
    imports: [
      MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }),
      EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }),
      AccessModule,
      DomainModule,
      ReadModule,
      LearningModule,
    ],
    controllers: [BoardController],
    providers: [...HTTP_GLOBALS],
  })(TestApp);
  const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
  app = moduleRef.createNestApplication();
  await app.listen(0);
  base = await app.getUrl();
  base = base.replace("[::1]", "localhost");
});
afterAll(async () => {
  await app?.close();
  await orm?.close();
  resetLearnedPlaybooks();
});

describe("learning over http", () => {
  it("a reset reloads the registry and looks once: the proposals are there without POST /playbooks/learn", async () => {
    // What POST /demo/reset does: wipe, seed (here: the learning seed on a past stay), then DEMO_RESET.
    await orm.schema.clear({ truncate: true });
    await resetDb(orm);
    const em = orm.em.fork();
    em.create(ReservationSchema, legacyReservation({
      id: "r_past",
      code: "R-PAST",
      unit: "u2",
      guest: { name: "Mila Jovanovic", email: "mila@example.com", language: "en" },
      checkIn: new Date(Date.now() - 9 * 86_400_000),
      checkOut: new Date(Date.now() - 4 * 86_400_000),
      guests: 2,
      channel: "direct",
      status: "checked_out",
      purpose: "leisure",
    }));
    await em.flush();
    await seedLearning(orm);
    app.get(EventEmitter2).emit(DEMO_RESET);

    const list = await get("/playbooks/proposals");
    expect(list.status).toBe(200);
    const proposals = z.array(PlaybookProposal).parse(list.body);
    expect(proposals.map((p) => p.playbookId).sort()).toEqual(["hob_wont_turn_on", "no_hot_water"]);

    const one = await get(`/playbooks/proposals/${proposals[0]!.id}`);
    expect(PlaybookProposal.parse(one.body).id).toBe(proposals[0]!.id);
  });

  it("routes: list, detail, 404 (no playbook is called stats)", async () => {
    expect((await get("/playbooks/stats")).status).toBe(404);
    // The catalogue by group: the design's 18 rows, every playbook in force among them.
    const catalogue = PlaybookCatalogue.parse((await get("/playbooks")).body);
    expect(catalogue.rows.length).toBeGreaterThanOrEqual(18);
    expect(catalogue.rows.some((r) => r.names.some((n) => n.id === "no_hot_water"))).toBe(true);
    const detail = PlaybookDetail.parse((await get("/playbooks/no_hot_water")).body);
    expect(detail.chapters.map((c) => c.chapter)).toContain("Documents Fixie writes");
    expect(detail.proposals).toHaveLength(1);
    expect((await get("/playbooks/nope")).status).toBe(404);
  });

  it("only a person decides; publishing over http", async () => {
    const [p] = z.array(PlaybookProposal).parse((await get("/playbooks/proposals?status=pending")).body).filter((x) => x.kind === "change");
    const url = `${base}/playbooks/proposals/${p!.id}/decide`;
    const anonymous = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "publish" }) });
    expect(anonymous.status).toBe(401);
    const done = await fetch(url, { method: "POST", headers: staff, body: JSON.stringify({ decision: "publish" }) });
    expect(done.status).toBe(200);
    expect(PlaybookDetail.parse((await get("/playbooks/no_hot_water")).body).revision).toMatchObject({ proposalId: p!.id });
    const learn = await fetch(`${base}/playbooks/learn`, { method: "POST", headers: staff });
    expect(await learn.json()).toEqual({ proposals: [] });
  });
});

describe("history and taking changes back", () => {
  const post = (path: string, headers: Record<string, string> = staff, body?: unknown) => fetch(`${base}${path}`, { method: "POST", headers, body: body ? JSON.stringify(body) : undefined });
  const detail = async (id: string) => PlaybookDetail.parse((await get(`/playbooks/${id}`)).body);
  const pending = async () => z.array(PlaybookProposal).parse((await get("/playbooks/proposals?status=pending")).body);
  const GUEST = "Mila Jovanovic";

  // Each test on its own: wiped, seeded, Fixie's proposals found again (as a demo reset does).
  beforeEach(async () => {
    await orm.schema.clear({ truncate: true });
    await resetDb(orm);
    const em = orm.em.fork();
    em.create(ReservationSchema, legacyReservation({
      id: "r_past",
      code: "R-PAST",
      unit: "u2",
      guest: { name: GUEST, email: "mila@example.com", language: "en" },
      checkIn: new Date(Date.now() - 9 * 86_400_000),
      checkOut: new Date(Date.now() - 4 * 86_400_000),
      guests: 2,
      channel: "direct",
      status: "checked_out",
      purpose: "leisure",
    }));
    await em.flush();
    await seedLearning(orm);
    app.get(EventEmitter2).emit(DEMO_RESET);
    expect((await pending()).length).toBe(2);
  });
  const publishChange = async () => {
    const change = (await pending()).find((x) => x.kind === "change")!;
    expect((await post(`/playbooks/proposals/${change.id}/decide`, staff, { decision: "publish" })).status).toBe(200);
    return change;
  };

  it("a playbook lists its versions, newest first, with who, when and what changed", async () => {
    const change = await publishChange();
    const d = await detail(change.playbookId);
    const [changed, code] = d.history!;
    expect(d.history).toHaveLength(2);
    expect(changed).toMatchObject({ id: d.revision!.id, current: true, sameAsInUse: true, publishedBy: { type: "staff", name: "Lena Meyer" }, restoredFrom: null, summary: change.summary });
    expect(code).toMatchObject({ id: "code", current: false, sameAsInUse: false, publishedAt: null, publishedBy: null });
  });

  it("going back publishes the earlier state as a new version by the person; nothing is deleted; what is in use cannot be gone back to", async () => {
    const change = await publishChange();
    const before = await detail(change.playbookId);
    const changedId = before.revision!.id;
    expect((await post(`/playbooks/${change.playbookId}/versions/code/restore`, { "content-type": "application/json" })).status).toBe(401);
    expect((await post(`/playbooks/${change.playbookId}/versions/${changedId}/restore`)).status).toBe(409);

    const back = await post(`/playbooks/${change.playbookId}/versions/code/restore`, { ...staff, "x-staff-id": "jonas", "x-staff-name": "Jonas Becker" });
    expect(back.status).toBe(200);
    const d = PlaybookDetail.parse(await back.json());
    expect(d.history).toHaveLength(3);
    expect(d.history![0]).toMatchObject({ current: true, restoredFrom: { id: "code", publishedAt: null }, publishedBy: { name: "Jonas Becker" } });
    expect(d.history!.find((v) => v.id === changedId)).toMatchObject({ current: false, sameAsInUse: false });
    // The version in code reads like the one in use now: not offered, and refused when asked.
    expect(d.history!.at(-1)).toMatchObject({ id: "code", current: false, sameAsInUse: true });
    expect((await post(`/playbooks/${change.playbookId}/versions/code/restore`)).status).toBe(409);
    const { codePlaybook } = await import("@stayfix/playbook");
    expect(d.playbook).toEqual(codePlaybook(change.playbookId));

    const again = PlaybookDetail.parse(await (await post(`/playbooks/${change.playbookId}/versions/${changedId}/restore`)).json());
    expect(again.history).toHaveLength(4);
    expect(again.history![0]).toMatchObject({ current: true, restoredFrom: { id: changedId } });
    expect(again.chapters).toEqual(before.chapters);
    expect((await post(`/playbooks/${change.playbookId}/versions/pbr_nope/restore`)).status).toBe(404);
  });

  it("going back to a version that was itself a going back checks the guests of the cases it was first learned from", async () => {
    const change = await publishChange();
    const original = (await detail(change.playbookId)).revision!.id;
    await post(`/playbooks/${change.playbookId}/versions/code/restore`); // back
    const forward = PlaybookDetail.parse(await (await post(`/playbooks/${change.playbookId}/versions/${original}/restore`)).json()).history![0]!.id; // forward again
    await post(`/playbooks/${change.playbookId}/versions/code/restore`); // and back: "forward" is not in use now
    // That re-published version carries a guest's name (as if written so): it must not be published again.
    const em = orm.em.fork();
    const row = await em.findOneOrFail(PlaybookRevisionSchema, forward);
    row.playbook = { ...row.playbook, staffTips: [...row.playbook.staffTips, `Call ${GUEST} first.`] };
    await em.flush();
    const refused = await post(`/playbooks/${change.playbookId}/versions/${forward}/restore`);
    expect(refused.status).toBe(422);
    expect(JSON.stringify(await refused.json())).toContain("contains");
  });

  it("a guest line that names a guest: refused when published, with the sentence; one stored before the check is not used and says why", async () => {
    const change = (await pending()).find((x) => x.kind === "change")!;
    const named = (pb: Playbook): Playbook => ({ ...pb, guestComms: { ...pb.guestComms, etaSet: "{guest.name}, they'll be with you around {eta}." } });
    const refused = await post(`/playbooks/proposals/${change.id}/decide`, staff, { decision: "publish", draft: named(change.draft as Playbook) });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(await refused.json())).toContain("guestComms.etaSet: {guest.name} cannot be in a guest line");
    await publishChange();
    const inForce = (await detail(change.playbookId)).revision!;
    // Published before this check existed: in the database, newer than the one in force.
    const em = orm.em.fork();
    const row = await em.findOneOrFail(PlaybookRevisionSchema, inForce.id);
    em.create(PlaybookRevisionSchema, { id: "pbr_named", playbookId: change.playbookId, playbook: named(row.playbook), publishedAt: new Date(row.publishedAt.getTime() + 1000), publishedBy: { type: "staff", staffId: "jonas", name: "Jonas Becker" }, proposalId: null });
    await em.flush();
    await app.get(PlaybooksService).reload();
    const d = await detail(change.playbookId);
    expect(d.revision!.id).toBe(inForce.id);
    expect(d.history![0]).toMatchObject({ id: "pbr_named", current: false, notUsed: expect.stringContaining("guestComms.etaSet: {guest.name} cannot be in a guest line") });
    expect(d.history![1]).toMatchObject({ id: inForce.id, current: true });
    expect(d.history![1]!.notUsed).toBeUndefined();
    const back = await post(`/playbooks/${change.playbookId}/versions/pbr_named/restore`);
    expect(back.status).toBe(422);
    expect(JSON.stringify(await back.json())).toContain("{guest.name} cannot be in a guest line");
  });

  it("a proposal a person threw away can be brought back; Fixie's withdrawals and replaced ones cannot", async () => {
    const [hob] = (await pending()).filter((x) => x.kind === "new");
    expect((await post(`/playbooks/proposals/${hob!.id}/decide`, staff, { decision: "dismiss" })).status).toBe(200);
    expect((await post(`/playbooks/proposals/${hob!.id}/decide`, { "content-type": "application/json" }, { decision: "bring_back" })).status).toBe(401);
    const back = await post(`/playbooks/proposals/${hob!.id}/decide`, staff, { decision: "bring_back" });
    expect(back.status).toBe(200);
    expect(PlaybookProposal.parse(await back.json())).toMatchObject({ status: "pending", decidedBy: null, decidedAt: null });
    expect((await post(`/playbooks/proposals/${hob!.id}/decide`, staff, { decision: "bring_back" })).status).toBe(409);

    // A change dismissed, then a newer version of that playbook published: replaced, not brought back.
    const change = (await pending()).find((x) => x.kind === "change")!;
    expect((await post(`/playbooks/proposals/${change.id}/decide`, staff, { decision: "dismiss" })).status).toBe(200);
    expect(PlaybookProposal.parse((await get(`/playbooks/proposals/${change.id}`)).body).replaced).toBeUndefined();
    const em = orm.em.fork();
    const { codePlaybook } = await import("@stayfix/playbook");
    const code = codePlaybook(change.playbookId)!;
    em.create(PlaybookRevisionSchema, { id: "pbr_newer", playbookId: change.playbookId, playbook: { ...code, staffTips: [...code.staffTips, "Check the pressure first."] }, publishedAt: new Date(), publishedBy: { type: "staff", staffId: "jonas", name: "Jonas Becker" }, proposalId: null, restoredFrom: null });
    await em.flush();
    expect(PlaybookProposal.parse((await get(`/playbooks/proposals/${change.id}`)).body).replaced).toBe(true);
    const refused = await post(`/playbooks/proposals/${change.id}/decide`, staff, { decision: "bring_back" });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.message).toBe("A newer change replaced this one.");
  });
});
