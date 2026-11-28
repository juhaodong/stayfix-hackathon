import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { KnowledgeLink } from "@stayfix/contracts";
import { PersonSchema } from "./people.js";

/** Knowledge: entries the team wrote (`knowledge.json`), each with its revisions, linked to a unit, property or city. */

export const KnowledgeEntrySchema = defineEntity({
  name: "KnowledgeEntry",
  properties: {
    /** The pack's `resourceId` (`kne-…`). */
    id: p.string().primary(),
    status: p.string(),
    /** The automatic replies and the concierge may use it with guests. */
    aiEligible: p.boolean(),
    links: p.json<KnowledgeLink[]>(),
    /** Every place id it is linked to, for lookups by place. */
    placeIds: p.array().$type<string[]>(),
    latestRevision: p.integer(),
  },
});
export type KnowledgeEntry = InferEntity<typeof KnowledgeEntrySchema>;

export const KnowledgeRevisionSchema = defineEntity({
  name: "KnowledgeRevision",
  uniques: [{ name: "knowledge_revision_entry_revision_unique", properties: ["entry", "revision"] }],
  indexes: [
    {
      name: "knowledge_revision_tsv_index",
      expression: `create index "knowledge_revision_tsv_index" on "knowledge_revision" using gin (to_tsvector('simple', "title" || ' ' || "body_markdown"))`,
    },
  ],
  properties: {
    id: p.string().primary(),
    entry: () => p.manyToOne(KnowledgeEntrySchema).deleteRule("cascade"),
    revision: p.integer(),
    title: p.string(),
    summary: p.text().nullable(),
    tags: p.json<string[]>().default([]),
    bodyMarkdown: p.text(),
    createdAt: p.datetime(),
    createdBy: () => p.manyToOne(PersonSchema).nullable(),
  },
});
export type KnowledgeRevision = InferEntity<typeof KnowledgeRevisionSchema>;
