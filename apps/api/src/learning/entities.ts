import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { Actor, PlaybookProposal as PlaybookProposalDto } from "@stayfix/contracts";
import type { Playbook } from "@stayfix/playbook";
import type { Basis } from "./drafts.js";

/**
 * A published version of a playbook. The newest revision per playbook id is the one in
 * force, on top of the playbook in code; the api loads them into the registry at start and after
 * each publish. Append-only: a later publish writes a new row.
 */
export const PlaybookRevisionSchema = defineEntity({
  name: "PlaybookRevision",
  properties: {
    id: p.string().primary(),
    playbookId: p.string().index(),
    playbook: p.json<Playbook>(),
    publishedAt: p.datetime(),
    publishedBy: p.json<Actor>(),
    /** The proposal it was published from. */
    proposalId: p.string().nullable(),
    /** Going back: the version it publishes again ("code", or a revision id). */
    restoredFrom: p.string().nullable(),
  },
});
export type PlaybookRevision = InferEntity<typeof PlaybookRevisionSchema>;

/** What Fixie proposes from closed cases: a new playbook or a change to one. A person decides. */
export const PlaybookProposalSchema = defineEntity({
  name: "PlaybookProposal",
  properties: {
    id: p.string().primary(),
    /** What was found ("new:hob", "change:no_hot_water:f28"): one learning run doesn't propose it twice. */
    key: p.string().index(),
    kind: p.string().$type<PlaybookProposalDto["kind"]>(),
    playbookId: p.string().index(),
    playbookTitle: p.string(),
    headline: p.text(),
    finding: p.text(),
    summary: p.text(),
    caseIds: p.json<string[]>(),
    draft: p.json<Playbook>(),
    changes: p.json<PlaybookProposalDto["changes"]>(),
    /** What the finder found (numbers and case ids, never guest text): the draft is written again from it when the playbook changed. */
    basis: p.json<Basis>(),
    /** The revision the draft was written against (null: the version in code). */
    baseRevisionId: p.string().nullable(),
    status: p.string().$type<PlaybookProposalDto["status"]>().index(),
    createdBy: p.json<Actor>(),
    createdAt: p.datetime().onCreate(() => new Date()),
    decidedBy: p.json<Actor>().nullable(),
    decidedAt: p.datetime().nullable(),
    /** A person's draft (`edit`) written with Fixie; null: by hand, or not a draft. */
    writtenWith: p.string().$type<"fixie">().nullable(),
  },
});
export type PlaybookProposal = InferEntity<typeof PlaybookProposalSchema>;
