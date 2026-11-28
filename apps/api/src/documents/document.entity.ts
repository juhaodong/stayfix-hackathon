import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { Actor, DocumentAudience, DocumentBody, DocumentKind, DocumentStatus } from "@stayfix/contracts";
import { CaseSchema, DecisionSchema } from "../entities/cases.js";
import { UnitSchema } from "../entities/places.js";
import { ReservationSchema } from "../entities/stays.js";

/**
 * A paper Fixie wrote for a case (console v2). At most one live (not final) document per case and
 * kind: writing it again updates the row; after a final one (sent, signed, accepted, filed,
 * declined) the next is a new row with the next serial. Writing one emits no domain event on the
 * bus; DocumentsService publishes `document.changed` afterwards for the console.
 */
export const DocumentSchema = defineEntity({
  name: "Document",
  tableName: "document",
  uniques: [
    // CA-1, CA-2 …: a final paper is never rewritten, the next one gets the next serial.
    { name: "document_case_kind_serial_unique", expression: "create unique index document_case_kind_serial_unique on document (case_id, kind, serial) where case_id is not null" },
  ],
  indexes: [{ name: "document_unit_index", properties: ["unit"] }],
  properties: {
    id: p.string().primary(),
    case: () => p.manyToOne(CaseSchema).nullable(),
    unit: () => p.manyToOne(UnitSchema).nullable(),
    reservation: () => p.manyToOne(ReservationSchema).nullable(),
    kind: p.string().$type<DocumentKind>(),
    /** The how-manyth of its kind in the case. */
    serial: p.integer().default(1),
    /** What it is about (a ticket, an owner's approval request, the case): a new one after a final one is the next serial. */
    ref: p.string(),
    status: p.string().$type<DocumentStatus>(),
    audience: p.string().$type<DocumentAudience>(),
    title: p.string(),
    line: p.text(),
    body: p.json<DocumentBody>(),
    createdBy: p.json<Actor>(),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()).onUpdate(() => new Date()),
    sentAt: p.datetime().nullable(),
    signedAt: p.datetime().nullable(),
    decidedBy: p.json<Actor>().nullable(),
    decidedAt: p.datetime().nullable(),
    remindedAt: p.datetime().nullable(),
    /** When it became sendable: entered needs_ok (or a draft a person sends). */
    waitingSince: p.datetime().nullable(),
    /** A compensation's amount, set by the person who sent it. */
    amountCents: p.integer().nullable(),
    /** A building notice: how many apartments it reached. */
    delivered: p.integer().nullable(),
    /** Whom the paper waits for: the leads while a refund waits for one, the sender when it did not reach the guest. */
    waitingFor: p.json<{ id: string; name: string }[]>().nullable(),
    /**
     * A refund above the manager's limit: the ask to a lead and its answer live in a decision
     *: who asked, when, why, the facts, and the lead who approved or declined with their note.
     */
    decision: () => p.manyToOne(DecisionSchema).nullable().eager().strategy("select-in"),
    /** A paper for the guest that could not be delivered to their chat: kept as state, not as words in the line. */
    undelivered: p.integer().nullable(),
  },
});
export type DocumentRow = InferEntity<typeof DocumentSchema>;
