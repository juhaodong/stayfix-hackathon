import type { MikroORM } from "@mikro-orm/postgresql";
import { codePlaybook, diffPlaybooks, type Playbook } from "@stayfix/playbook";
import { newId } from "../domain/ids.js";
import { PlaybookProposalSchema, PlaybookRevisionSchema } from "../learning/entities.js";
import { FIXIE } from "../learning/learner.js";
import { CAST } from "./cast.js";

/**
 * The Suggestions page's demo (demo-only): suggestions written in advance, beside the two the
 * learner finds in the seeded history (the Hob playbook, F28). No finder, no model: "Make this change"
 * publishes the draft below through the normal publish path; "Keep it as it is" dismisses it.
 *  - pending: suggest an amount when the stay had a repair (on the catch-all, which runs refunds today);
 *  - made: ask for a photo of the router lights (Wi-Fi), published two days ago (a staff tip only);
 *  - kept as it is: call a locksmith after 23:00 (Locked out), dismissed yesterday.
 * Only staff tips change, so the guest's flows stay the same.
 */
export async function seedSuggestions(orm: MikroORM, now = new Date()): Promise<void> {
  const em = orm.em.fork();
  const day = 86_400_000;
  const withTip = (p: Playbook, tip: string): Playbook => ({ ...p, staffTips: [...p.staffTips, tip].slice(-10) });
  const other = codePlaybook("other")!;
  const wifi = codePlaybook("wifi_down")!;
  const locked = codePlaybook("locked_out")!;
  const rows: { key: string; playbook: Playbook; draft: Playbook; title: string; headline: string; finding: string; summary: string; cases: number; status: "pending" | "published" | "dismissed"; at: number }[] = [
    {
      key: "seed:refund_amount",
      playbook: other,
      draft: withTip(other, "When the stay had a repair case, suggest an amount from the hours it lasted: people chose that amount in 8 of 9 cases."),
      title: "Refund request",
      headline: "9 refunds after a repair this month",
      finding: "In 8 of 9 cases people refunded part of one night for the hours the repair took.",
      summary: "Suggest an amount from the repair case's hours",
      cases: 9,
      status: "pending",
      at: now.getTime() - day,
    },
    {
      key: "seed:router_photo",
      playbook: wifi,
      draft: withTip(wifi, "Ask the guest for a photo of the router lights before anyone goes: it tells a dead line from a dead router."),
      title: wifi.title,
      headline: "7 Wi-Fi cases needed a second look this month",
      finding: "In 7 cases a photo of the router lights showed the line was down, not the router.",
      summary: "Ask for a photo of the router lights",
      cases: 7,
      status: "published",
      at: now.getTime() - 2 * day,
    },
    {
      key: "seed:locksmith",
      playbook: locked,
      draft: withTip(locked, "After 23:00 call a locksmith instead of waiting for the local team."),
      // The catalogue's name for it (CATALOGUE_ROWS), as the Suggestions page lists it.
      title: "Locked out",
      headline: "4 lockouts after 23:00 this month",
      finding: "In 4 cases after 23:00 the local team took over an hour to come.",
      summary: "Call a locksmith after 23:00",
      cases: 4,
      status: "dismissed",
      at: now.getTime() - day,
    },
  ];
  for (const r of rows) {
    const id = newId("pbp");
    const at = new Date(r.at);
    em.create(PlaybookProposalSchema, {
      id,
      key: r.key,
      kind: "change",
      playbookId: r.playbook.id,
      playbookTitle: r.title,
      headline: r.headline,
      finding: r.finding,
      summary: r.summary,
      caseIds: [],
      draft: r.draft,
      changes: diffPlaybooks(r.playbook, r.draft),
      // Written in advance, not found: kept so the proposal reads like the learner's ones.
      basis: { kind: "change", pattern: { playbookId: r.playbook.id, fact: r.summary, isCode: false, caseIds: [], failed: [], minutesLost: null } },
      baseRevisionId: null,
      status: r.status,
      createdBy: FIXIE,
      createdAt: at,
      decidedBy: r.status === "pending" ? null : CAST.jonas,
      decidedAt: r.status === "pending" ? null : new Date(r.at + 3_600_000),
    });
    if (r.status === "published")
      em.create(PlaybookRevisionSchema, { id: newId("pbr"), playbookId: r.playbook.id, playbook: r.draft, publishedAt: new Date(r.at + 3_600_000), publishedBy: CAST.jonas, proposalId: id, restoredFrom: null });
  }
  await em.flush();
}
