import { z } from "zod";
import { ApplianceKind } from "./property.js";

/**
 * An apartment's files as Fixie's knowledge: manuals, house rules,
 * check-in instructions, a floor plan, photos, the management contract. The bytes are in the generic
 * `attachment`; a replaced file keeps its old version. Fixie reads only what "Fixie may use"
 * allows, page by page; a contract never. Team only: guests get only what Fixie says, the owner none of it.
 */

export const ApartmentFileKind = z.enum(["manual", "house_rules", "check_in", "floor_plan", "photos", "contract", "other"]);
export type ApartmentFileKind = z.infer<typeof ApartmentFileKind>;

/** The type column's words (the design's "Appliance manual", "House rules", …). */
export const APARTMENT_FILE_KIND_LABEL: Record<ApartmentFileKind, string> = {
  manual: "Appliance manual",
  house_rules: "House rules",
  check_in: "Check-in",
  floor_plan: "Floor plan",
  photos: "Photos",
  contract: "Contract",
  other: "Other",
};

/** One file's row in the Files tab (its current version). */
export const ApartmentFile = z.object({
  id: z.string(),
  title: z.string(),
  /** "48 pages · boiler", "English and German": the second line under the title. */
  subtitle: z.string(),
  kind: ApartmentFileKind,
  applianceKind: ApplianceKind.nullable(),
  mediaType: z.string(),
  /** "PDF", "PNG", "JPG": the file's little badge. */
  badge: z.string(),
  pages: z.number().int().nullable(),
  /** Fixie may quote it to guests. Null: it never may (a contract), the switch is disabled. */
  fixieMayUse: z.boolean().nullable(),
  /** The line under the switch: "Cited 6 times this month", "No codes: they come from the stay", "Never: not for guests". */
  note: z.string().nullable(),
  version: z.number().int(),
  updatedAt: z.iso.datetime(),
  /** Times Fixie quoted it in the last 30 days. */
  citedThisMonth: z.number().int(),
});
export type ApartmentFile = z.infer<typeof ApartmentFile>;

/**
 * `GET /apartments/:code/files`: the Files tab. `lastCitation`: Fixie's latest answer that quoted one of
 * these files, for "How Fixie uses a file" (team only), else null.
 */
export const ApartmentFilesView = z.object({
  files: z.array(ApartmentFile),
  lastCitation: z
    .object({
      /** "BER-KRZ-101 · C-148" */
      group: z.string(),
      caseId: z.string(),
      at: z.iso.datetime(),
      text: z.string(),
      fileId: z.string(),
      fileTitle: z.string(),
      page: z.number().int().nullable(),
    })
    .nullable(),
});
export type ApartmentFilesView = z.infer<typeof ApartmentFilesView>;

/** The most a file may weigh (bytes in Postgres, the mock storage): 10 MB. */
export const MAX_APARTMENT_FILE_BYTES = 10 * 1024 * 1024;

/** `POST /apartments/:code/files`, `PUT /files/:id` (a new version): the file as base64, its name and what it is. */
export const UploadApartmentFile = z.object({
  name: z.string().trim().min(1).max(200),
  mediaType: z.string().min(1).max(100),
  /** The bytes, base64 (at most 10 MB once decoded). */
  data: z.string().min(1),
  title: z.string().trim().min(1).max(120).optional(),
  kind: ApartmentFileKind.optional(),
  applianceKind: ApplianceKind.nullable().optional(),
});
export type UploadApartmentFile = z.infer<typeof UploadApartmentFile>;

/** `PATCH /files/:id`: the switch, or what the file is. */
export const PatchApartmentFile = z
  .object({
    fixieMayUse: z.boolean().optional(),
    title: z.string().trim().min(1).max(120).optional(),
    kind: ApartmentFileKind.optional(),
    applianceKind: ApplianceKind.nullable().optional(),
  })
  .refine((x) => Object.keys(x).length > 0, "Say what to change");
export type PatchApartmentFile = z.infer<typeof PatchApartmentFile>;

/** One passage of a file Fixie may quote (the `look_up_apartment_file` tool's answer). */
export const FileHit = z.object({ fileId: z.string(), fileTitle: z.string(), page: z.number().int().nullable(), text: z.string() });
export type FileHit = z.infer<typeof FileHit>;

/** `GET /cases/:id/manuals`: an apartment file in the case's Documents tab, the case's appliance first, then the other manuals and guides. Team only. */
export const CaseManual = z.object({
  fileId: z.string(),
  title: z.string(),
  kind: ApartmentFileKind,
  applianceKind: ApplianceKind.nullable(),
  pages: z.number().int().nullable(),
  mediaType: z.string(),
  /** About the appliance the case is about. */
  forThisCase: z.boolean(),
});
export type CaseManual = z.infer<typeof CaseManual>;
