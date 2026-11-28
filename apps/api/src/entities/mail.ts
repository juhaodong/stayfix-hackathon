import { defineEntity, p, type InferEntity } from "@mikro-orm/core";

/** Mail: the shared ops mailbox (`emails.json`). Not linked by id: a mail names addresses, flats and people in plain text. */

export const EmailSchema = defineEntity({
  name: "Email",
  properties: {
    id: p.string().primary(),
    receivedAt: p.datetime().index(),
    fromName: p.string(),
    fromEmail: p.string(),
    to: p.json<string[]>(),
    cc: p.json<string[]>(),
    subject: p.string(),
    body: p.text(),
    /** File names only. */
    attachments: p.json<string[]>(),
    read: p.boolean(),
    mailbox: p.string(),
  },
});
export type Email = InferEntity<typeof EmailSchema>;
