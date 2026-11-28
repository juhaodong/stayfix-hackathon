import type { DocumentBody } from "@stayfix/contracts";
import * as Paper from "@stayfix/ui/compound/paper";

import { API_URL, ME } from "@/lib/api";

/** The shared A4 sheet (`@stayfix/ui/compound/paper`), with the console's photos. */
// An <img> sends no headers: `staff` says who looks, so a photo is scoped like everything else.
const photoUrl = (id: string) => `${API_URL}/attachments/${id}?staff=${encodeURIComponent(ME.id)}`;

export const DocumentPaper = ({ body }: { body: DocumentBody }) => <Paper.DocumentPaper body={body} photoUrl={photoUrl} />;
export const ScaledPaper = ({ body }: { body: DocumentBody }) => <Paper.ScaledPaper body={body} photoUrl={photoUrl} />;
export const usePrintPaper = (body: DocumentBody | undefined) => Paper.usePrintPaper(body, photoUrl);
