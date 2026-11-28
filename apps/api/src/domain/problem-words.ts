import type { EntityManager } from "@mikro-orm/postgresql";
import { playbooks } from "@stayfix/playbook";
import { CaseSchema, EventSchema } from "../entities/index.js";
import { DOCUMENT_REQUEST } from "./cases.service.js";

/**
 * Where the guest's words about the present problem start: when the conversation's last other
 * problem case ended before this one was opened (a paper or a danger case beside it does not count), or
 * the latest move of the stay, whichever is later; null when neither happened (the conversation's start).
 * A new case five minutes after the old one closed ("it's broken again") does not inherit the old words. A published skip, the escalation rules' `guest_says` and the
 * copilot read the guest's messages from here, so an F28 in a case closed days ago counts for nothing now.
 */
export async function problemSince(em: EntityManager, conversationId: string, openCaseId: string | null, movedAt?: Date | string | null): Promise<string | null> {
  const open = openCaseId ? await em.findOne(CaseSchema, openCaseId, { fields: ["createdAt"] }) : null;
  // A danger case that opens and closes beside the present one does not cut its words: "it
  // smells of gas, and the boiler shows F28" keeps the F28 for the hot water.
  const notProblems = [DOCUMENT_REQUEST, ...playbooks.filter((p) => p.danger).map((p) => p.id)];
  const others = await em.find(CaseSchema, { conversation: conversationId, playbookId: { $nin: notProblems }, ...(openCaseId ? { id: { $ne: openCaseId } } : {}) }, { fields: ["id"] });
  const before = open?.createdAt.toISOString() ?? null;
  let since: string | null = movedAt ? new Date(movedAt).toISOString() : null;
  if (others.length) {
    const over = (s: unknown) => s === "resolved" || s === "closed";
    const rows = await em.find(EventSchema, { caseId: { $in: others.map((c) => c.id) }, type: "case.status_changed" }, { fields: ["at", "payload"] });
    for (const r of rows) {
      const p = r.payload as { from?: string; to?: string };
      const at = r.at.toISOString();
      if (!over(p.from) && over(p.to) && (!before || at <= before) && (!since || at > since)) since = at;
    }
  }
  return since;
}
