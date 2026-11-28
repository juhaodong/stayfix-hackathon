/**
 * The Suggestions page's demo seed, and the catalogue-only workflows kept out of the
 * engine. The seed writes three suggestions beside the learner's two (staff tips only); "Make this
 * change" publishes the pre-written draft through the normal path.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { catalogueEntry, catalogueOnlyPlaybooks, codePlaybook, getPlaybook, playbookBySignals, resetLearnedPlaybooks } from "@stayfix/playbook";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PlaybookProposalSchema, PlaybookRevisionSchema } from "../src/learning/entities.js";
import { checkDraft, PlaybookLearner } from "../src/learning/learner.js";
import { PlaybooksService } from "../src/learning/playbooks.service.js";
import { seedBase } from "../src/seed/base.js";
import { seedSuggestions } from "../src/seed/suggestions.js";
import { createTestOrm, resetDb, services } from "./db.js";

let orm: MikroORM;
let pb: PlaybooksService;
const jonas = { type: "staff", staffId: "jonas", name: "Jonas Becker" } as const;

beforeAll(async () => {
  orm = await createTestOrm();
  await resetDb(orm);
  await seedBase(orm);
  await seedSuggestions(orm);
  const s = services(orm);
  pb = new PlaybooksService(orm.em, s.bus, new PlaybookLearner(orm.em, s.bus));
  await pb.reload();
});
afterAll(async () => {
  resetLearnedPlaybooks();
  await orm?.close();
});

describe("the Suggestions demo", () => {
  it("one pending, one made with its revision, one kept as it is; staff tips only", async () => {
    const rows = await orm.em.fork().find(PlaybookProposalSchema, { key: { $like: "seed:%" } }, { orderBy: { key: "asc" } });
    expect(rows.map((r) => [r.key, r.status, r.playbookId, r.playbookTitle])).toEqual([
      ["seed:locksmith", "dismissed", "locked_out", "Locked out"],
      ["seed:refund_amount", "pending", "other", "Refund request"],
      ["seed:router_photo", "published", "wifi_down", "Wi-Fi not working"],
    ]);
    for (const r of rows) {
      const code = getPlaybook(r.playbookId)!;
      expect({ ...r.draft, staffTips: [] }).toEqual({ ...(r.status === "published" ? r.draft : code), staffTips: [] });
    }
    const rev = await orm.em.fork().findOneOrFail(PlaybookRevisionSchema, { proposalId: rows[2]!.id });
    expect(rev.playbookId).toBe("wifi_down");
    expect(getPlaybook("wifi_down")!.staffTips.at(-1)).toMatch(/photo of the router lights/);
  });

  it("Make this change publishes the pre-written draft through the normal path", async () => {
    const refund = await orm.em.fork().findOneOrFail(PlaybookProposalSchema, { key: "seed:refund_amount" });
    const done = await pb.decide(refund.id, { decision: "publish" }, jonas);
    expect(done.status).toBe("published");
    expect(getPlaybook("other")!.staffTips.at(-1)).toMatch(/suggest an amount from the hours it lasted/);
  });

  it("the catalogue-only workflows are never classified and never listed as playbooks in force", async () => {
    const ids = new Set(catalogueOnlyPlaybooks.map((p) => p.id));
    expect((await pb.summaries()).some((s) => ids.has(s.id))).toBe(false);
    for (const text of ["I want a refund", "How do I get in?", "Can I stay two more nights?", "I need an invoice"]) expect(ids.has(playbookBySignals(text)?.id ?? "")).toBe(false);
  });
});

describe("publishing refuses what the engine must not run", () => {
  const draft = (p: object) => ({ playbookId: "x", playbookTitle: "X", headline: "", finding: "", summary: "", draft: p });

  it("a catalogue-only workflow, by its flag or its id", () => {
    const gettingIn = catalogueEntry("getting_in")!;
    expect(checkDraft(draft({ ...gettingIn, catalogueOnly: undefined }), undefined, [])).toMatchObject({ ok: false, problems: [expect.stringMatching(/catalogue-only workflow/)] });
    expect(checkDraft(draft({ ...codePlaybook("wifi_down")!, catalogueOnly: true }), undefined, [])).toMatchObject({ ok: false, problems: [expect.stringMatching(/cannot be published/)] });
  });

  it("a hand-over to a playbook that does not exist", () => {
    const wifi = codePlaybook("wifi_down")!;
    const r = checkDraft(draft({ ...wifi, ends: [...(wifi.ends ?? []), "goes_to"], goesTo: [{ when: { kind: "self_serve_failed" }, playbookId: "nowhere", why: "the router is gone" }] }), undefined, []);
    expect(r).toMatchObject({ ok: false, problems: ['wifi_down: goesTo "nowhere" is not a playbook'] });
  });

  it("a code playbook's ordinary change still passes", () => {
    const wifi = codePlaybook("wifi_down")!;
    expect(checkDraft(draft({ ...wifi, staffTips: [...wifi.staffTips, "Ask for a photo of the router lights."] }), undefined, [])).toMatchObject({ ok: true });
  });
});
