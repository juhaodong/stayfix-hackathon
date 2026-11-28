/**
 * A person's draft as the console reads it (the playbook's open draft, never in the
 * suggestions' list), and editing a playbook with Fixie: its numbers from the record, a change written
 * into the asker's draft through the same checks, never published, only for a lead of Arbio; without a
 * model the playbook's page still answers with the fixed numbers.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { getPlaybook } from "@stayfix/playbook";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { AssistantModule } from "../src/assistant/assistant.module.js";
import { DocumentsModule } from "../src/documents/documents.module.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { AccessModule } from "../src/http/access.js";
import { LearningModule } from "../src/learning/learning.module.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { ManagerSchema } from "../src/entities/index.js";
import { seedBase } from "../src/seed/base.js";
import { CAST } from "../src/seed/cast.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, services } from "./db.js";

const LENA = { "x-staff-id": CAST.lena.staffId, "x-staff-name": CAST.lena.name };
const JONAS = { "x-staff-id": CAST.jonas.staffId, "x-staff-name": CAST.jonas.name };
const jonas = { channel: "console" as const, staffId: CAST.jonas.staffId, name: CAST.jonas.name, playbook: { id: "wifi_down" } };
const PARTNER = "m_partner";

let orm: MikroORM;
let app: INestApplication;
let base: string;
let agents: AgentsService;

const call = async (method: string, path: string, who: Record<string, string>, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...who }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    // A stream or plain text.
  }
  return { status: r.status, body: json as Record<string, any>, text };
};

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  // A partner manager on the platform, whose lead leads only the partner's team.
  const em = orm.em.fork();
  em.create(ManagerSchema, { id: PARTNER, name: "Partner Homes", kind: "third_party" });
  await createTeam(em, { manager: PARTNER, id: "t_partner_pm", kind: "property_management", name: "Partner Maintenance", city: "Berlin", people: [{ id: "katrin", name: "Katrin Huber" }], leadId: "katrin" });
  await em.flush();
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, DocumentsModule, LearningModule, AssistantModule],
    providers: [...HTTP_GLOBALS],
  })(TestApp);
  const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  agents = app.get(AgentsService);
});
afterAll(async () => {
  await app?.close();
  await orm?.close();
});

describe("a person's draft as the console reads it", () => {
  it("is the playbook's open draft, with who opened it, and never one of the suggestions", async () => {
    const opened = await call("POST", "/playbooks/no_heating/drafts", JONAS, {});
    expect(opened.status).toBe(200);
    expect(opened.body.author).toMatchObject({ type: "staff", staffId: CAST.jonas.staffId });
    const detail = await call("GET", "/playbooks/no_heating", LENA);
    expect(detail.body.draft).toMatchObject({ id: opened.body.id, kind: "edit", writtenWith: null });
    expect(detail.body.proposals.some((p: { id: string }) => p.id === opened.body.id)).toBe(false);
    const list = await call("GET", "/playbooks/proposals", LENA);
    expect(list.body.some((p: { kind: string }) => p.kind === "edit")).toBe(false);
    await call("DELETE", `/playbooks/drafts/${opened.body.id}`, JONAS);
    expect((await call("GET", "/playbooks/no_heating", LENA)).body.draft).toBeNull();
  });
});

describe("a suggestion and an open draft of the same playbook", () => {
  it("Make this change waits until the draft is finished or discarded: 409, said once, the draft untouched", async () => {
    const pending = ((await call("GET", "/playbooks/proposals?status=pending", LENA)).body as { id: string; kind: string; playbookId: string }[]).find((p) => p.kind === "change");
    expect(pending).toBeTruthy();
    const draft = await call("POST", `/playbooks/${pending!.playbookId}/drafts`, JONAS, {});
    const refused = await call("POST", `/playbooks/proposals/${pending!.id}/decide`, JONAS, { decision: "publish" });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe("Finish or discard the open draft first.");
    expect((await call("GET", `/playbooks/proposals/${pending!.id}`, LENA)).body.status).toBe("pending");
    expect((await call("GET", `/playbooks/${pending!.playbookId}`, LENA)).body.draft.id).toBe(draft.body.id);
    // Keeping it as it is stays possible; once the draft is gone the change can be made.
    await call("DELETE", `/playbooks/drafts/${draft.body.id}`, JONAS);
    expect((await call("POST", `/playbooks/proposals/${pending!.id}/decide`, JONAS, { decision: "publish" })).status).not.toBe(409);
  });
});

describe("editing a playbook with Fixie", () => {
  it("playbook_stats: the page's playbook, its cases of the last 30 days and their keys, from the record", async () => {
    const s = await agents.deps.ops.playbookStats!("no_hot_water", jonas);
    if ("ok" in s) throw new Error(s.reason);
    expect(s).toMatchObject({ playbook: "no_hot_water", title: "No hot water" });
    expect(s.casesLast30Days).toBe(s.sources.length);
    for (const c of s.sources) expect(c.key).toMatch(/^C-\d+$/);
    expect(s.flow).toHaveProperty("total");
  });

  it("draft_playbook_change: into the lead's draft, written with Fixie, checked like a person's edit, never published", async () => {
    const before = structuredClone(getPlaybook("wifi_down"));
    const tip = "Ask for a photo of the router lights before anyone goes.";
    const ok = await agents.deps.ops.draftPlaybookChange!("wifi_down", { patch: { staffTips: [...before!.staffTips, tip] }, why: "Ask for a photo first" }, jonas);
    expect(ok).toMatchObject({ ok: true });
    const draft = (await call("GET", "/playbooks/wifi_down", LENA)).body.draft;
    expect(draft).toMatchObject({ writtenWith: "fixie", summary: "Ask for a photo first" });
    expect(draft.draft.staffTips).toContain(tip);
    // A second change lands in the same draft.
    const again = await agents.deps.ops.draftPlaybookChange!("wifi_down", { patch: { guestComms: { escalated: "Thanks for trying. A colleague checks the connection." } }, why: "Shorter" }, jonas);
    expect("draftId" in again && again.draftId).toBe(draft.id);
    // A team's name for the guest: refused with the problem, the draft as it was.
    const bad = await agents.deps.ops.draftPlaybookChange!("wifi_down", { patch: { guestComms: { escalated: "Guest Communication will call you." } }, why: "Name the team" }, jonas);
    expect(bad.ok).toBe(false);
    expect("problems" in bad && bad.problems.join(" ")).toMatch(/roles, never team names/);
    // Never published: the playbook in force is unchanged.
    expect(getPlaybook("wifi_down")).toEqual(before);
    await call("DELETE", `/playbooks/drafts/${draft.id}`, JONAS);
  });

  it("only a lead of Arbio: a colleague who leads nothing, or a partner's person, gets the reason, not a draft", async () => {
    const lena = await agents.deps.ops.draftPlaybookChange!("wifi_down", { patch: { staffTips: ["x"] }, why: "x" }, { channel: "console", staffId: CAST.lena.staffId, name: CAST.lena.name, playbook: { id: "wifi_down" } });
    expect(lena).toMatchObject({ ok: false });
    const katrin = await agents.deps.ops.draftPlaybookChange!("wifi_down", { patch: { staffTips: ["x"] }, why: "x" }, { channel: "console", staffId: "katrin", name: "Katrin Huber", managers: [PARTNER], playbook: { id: "wifi_down" } });
    expect(katrin).toMatchObject({ ok: false });
    expect((await call("GET", "/playbooks/wifi_down", LENA)).body.draft).toBeNull();
  });

  it("Fixie writes only into a draft the asker opened: another lead's open draft stays theirs", async () => {
    const jonasDraft = await call("POST", "/playbooks/lost_key/drafts", JONAS, {});
    const katharina = await agents.deps.ops.draftPlaybookChange!("lost_key", { patch: { staffTips: ["Katharina's tip"] }, why: "A tip" }, { channel: "console", staffId: CAST.katharina.staffId, name: CAST.katharina.name, playbook: { id: "lost_key" } });
    expect(katharina).toEqual({ ok: false, problems: ["Jonas is editing this playbook right now. Ask them, or wait until they publish or discard it."] });
    const after = (await call("GET", "/playbooks/lost_key", LENA)).body.draft;
    expect(after.draft.staffTips).not.toContain("Katharina's tip");
    expect(after.writtenWith).toBeNull();
    // Jonas's own Fixie writes in it.
    expect(await agents.deps.ops.draftPlaybookChange!("lost_key", { patch: { staffTips: ["Jonas's tip"] }, why: "A tip" }, { ...jonas, playbook: { id: "lost_key" } })).toMatchObject({ ok: true, draftId: jonasDraft.body.id });
    await call("DELETE", `/playbooks/drafts/${jonasDraft.body.id}`, JONAS);
  });

  it("without the learning module the tools answer that playbooks are not available, never throw", async () => {
    class Bare {}
    Module({ imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, AssistantModule] })(Bare);
    const bare = await (await Test.createTestingModule({ imports: [Bare] }).compile()).init();
    const a = bare.get(AgentsService);
    expect(await a.deps.ops.draftPlaybookChange!("wifi_down", { patch: {}, why: "x" }, jonas)).toEqual({ ok: false, reason: "Playbooks are not available here." });
    expect(await a.deps.ops.playbookStats!("wifi_down", jonas)).toEqual({ ok: false, reason: "Playbooks are not available here." });
    await bare.close();
  });

  it("without a model, Ask Fixie on a playbook's page answers with the fixed numbers", async () => {
    expect(agents.hasModel).toBe(false);
    const r = await call("POST", "/assistant/chat", JONAS, { messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "How is it going?" }] }], page: { path: "/playbooks/no_hot_water", playbookId: "no_hot_water" } });
    expect(r.status).toBe(200);
    expect(r.text).toMatch(/No hot water: used in \d+ cases? in the last 30 days\./);
  });
});
