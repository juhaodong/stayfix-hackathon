import { createHash } from "node:crypto";
import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { ApartmentFileSchema, AttachmentSchema, FileChunkSchema, UnitSchema, type ApartmentFile } from "../entities/index.js";
import { allSecrets, currentSecrets } from "./access-codes.js";
import { type FilesFor, badgeOf, fixieMayUseByDefault, kindFromName, pageCountOf, pagesOf, passageForGuest, scrubCodes, searchQueryOf, subtitleOf } from "./apartment-files.js";
import { EventBus, makeEvent } from "./event-bus.js";
import { newId } from "./ids.js";

/** The media types an apartment file may have: what the Files tab can show and Fixie can read. */
const ALLOWED = /^(application\/pdf|image\/(png|jpeg|webp)|text\/plain|text\/markdown)$/;

/**
 * An apartment's files: the only writer of `apartment_file` and `file_chunk`. The bytes go
 * into the generic `attachment` (owner `apartment_file`); a PDF's pages are read once, door codes taken
 * out, and stored as chunks for Postgres full-text search. A replaced file keeps its old version (its row
 * points at the new one). Every change emits `unit.changed` with `change: "file"`.
 */
@Injectable()
export class ApartmentFilesService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
  ) {}

  private async unitByCode(em: EntityManager, code: string) {
    const u = await em.findOne(UnitSchema, code.startsWith("u_") ? { id: code } : { code: code.toUpperCase() });
    if (!u) throw new NotFoundException(`No apartment ${code}`);
    return u;
  }

  /** A current file (not removed, not replaced), locked for a change. */
  private async current(em: EntityManager, fileId: string): Promise<ApartmentFile> {
    const f = await em.findOne(ApartmentFileSchema, { id: fileId }, { lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!f || f.removedAt || f.replacedBy) throw new NotFoundException(`No file ${fileId}`);
    return f;
  }

  private decode(input: C.UploadApartmentFile): Buffer {
    const mediaType = input.mediaType.toLowerCase();
    if (!ALLOWED.test(mediaType)) throw new BadRequestException("Only PDF, PNG, JPEG, WebP and plain text files can be added.");
    const data = Buffer.from(input.data, "base64");
    if (!data.length) throw new BadRequestException("The file is empty.");
    if (data.length > C.MAX_APARTMENT_FILE_BYTES) throw new BadRequestException("The file is larger than 10 MB.");
    if (mediaType === "application/pdf" && data.subarray(0, 5).toString("latin1") !== "%PDF-") throw new BadRequestException("This is not a PDF.");
    return data;
  }

  /** Reads the file's pages and stores them, door codes taken out. Returns the page count (a PDF's). */
  private async index(em: EntityManager, file: { id: string; mediaType: string }, data: Buffer): Promise<number | null> {
    let pages: { page: number | null; text: string }[] = [];
    let count: number | null = null;
    try {
      pages = await pagesOf(data, file.mediaType);
      count = await pageCountOf(data, file.mediaType);
    } catch {
      throw new BadRequestException("This file could not be read.");
    }
    const secrets = await allSecrets(em);
    for (const p of pages) {
      const text = scrubCodes(p.text, secrets);
      if (text) em.create(FileChunkSchema, { id: newId("chk"), file: file.id, page: p.page, text });
    }
    return count;
  }

  /** `POST /apartments/:code/files`: a new file. Its kind is guessed from the name when not given. */
  async upload(code: string, input: C.UploadApartmentFile, actor: C.Actor): Promise<{ id: string }> {
    const data = this.decode(input);
    return this.bus.run(async ({ em, emit }) => {
      const u = await this.unitByCode(em, code);
      const kind = input.kind ?? kindFromName(input.name);
      const id = await this.write(em, {
        unitId: u.id,
        kind,
        title: input.title ?? titleFromName(input.name),
        applianceKind: input.applianceKind ?? null,
        mediaType: input.mediaType.toLowerCase(),
        version: 1,
        lineage: null,
        fixieMayUse: fixieMayUseByDefault(kind),
        data,
        actor,
      });
      emit(makeEvent("unit.changed", actor, { unitId: u.id, change: "file", fileId: id }));
      return { id };
    });
  }

  /** `PUT /files/:id`: a new version of a file. The old one stays, pointing at the new; the switch carries over. */
  async replace(fileId: string, input: C.UploadApartmentFile, actor: C.Actor): Promise<{ id: string }> {
    const data = this.decode(input);
    return this.bus.run(async ({ em, emit }) => {
      const old = await this.current(em, fileId);
      const kind = input.kind ?? (old.kind as C.ApartmentFileKind);
      const id = await this.write(em, {
        unitId: old.unit.id,
        kind,
        title: input.title ?? old.title,
        applianceKind: input.applianceKind === undefined ? (old.applianceKind ?? null) : input.applianceKind,
        mediaType: input.mediaType.toLowerCase(),
        version: old.version + 1,
        lineage: old.lineage,
        fixieMayUse: kind === "contract" ? false : old.kind === kind ? old.fixieMayUse : fixieMayUseByDefault(kind),
        data,
        actor,
      });
      old.replacedBy = id;
      emit(makeEvent("unit.changed", actor, { unitId: old.unit.id, change: "file", fileId: id }));
      return { id };
    });
  }

  private async write(
    em: EntityManager,
    f: { unitId: string; kind: C.ApartmentFileKind; title: string; applianceKind: C.ApplianceKind | null; mediaType: string; version: number; lineage: string | null; fixieMayUse: boolean; data: Buffer; actor: C.Actor },
  ): Promise<string> {
    const id = newId("file");
    const attachmentId = newId("att");
    em.create(AttachmentSchema, { id: attachmentId, ownerKind: "apartment_file", ownerId: id, sha256: createHash("sha256").update(f.data).digest("hex"), mediaType: f.mediaType, size: f.data.length, data: f.data });
    const row = em.create(ApartmentFileSchema, {
      id,
      unit: f.unitId,
      kind: f.kind,
      title: f.title,
      subtitle: "",
      applianceKind: f.applianceKind,
      attachmentId,
      mediaType: f.mediaType,
      pages: null,
      version: f.version,
      lineage: f.lineage ?? id,
      replacedBy: null,
      fixieMayUse: f.kind === "contract" ? false : f.fixieMayUse,
      uploadedBy: f.actor,
      createdAt: new Date(),
      removedAt: null,
    });
    row.pages = await this.index(em, row, f.data);
    row.subtitle = subtitleOf({ pages: row.pages, applianceKind: f.applianceKind, mediaType: f.mediaType });
    return id;
  }

  /** `PATCH /files/:id`: the "Fixie may use" switch, or what the file is. A contract is never for Fixie (422). */
  async patch(fileId: string, input: C.PatchApartmentFile, actor: C.Actor): Promise<void> {
    await this.bus.run(async ({ em, emit }) => {
      const f = await this.current(em, fileId);
      const kind = input.kind ?? (f.kind as C.ApartmentFileKind);
      if (kind === "contract" && input.fixieMayUse) throw new UnprocessableEntityException("Fixie never uses a contract: it is not for guests.");
      if (input.title !== undefined) f.title = input.title;
      if (input.applianceKind !== undefined) f.applianceKind = input.applianceKind;
      f.kind = kind;
      if (input.fixieMayUse !== undefined) f.fixieMayUse = input.fixieMayUse;
      if (kind === "contract") f.fixieMayUse = false;
      f.subtitle = subtitleOf({ pages: f.pages ?? null, applianceKind: f.applianceKind ?? null, mediaType: f.mediaType });
      emit(makeEvent("unit.changed", actor, { unitId: f.unit.id, change: "file", fileId }));
    });
  }

  /** `DELETE /files/:id`: the file goes from the tab and from Fixie's search; its bytes stay for messages that cited it. */
  async remove(fileId: string, actor: C.Actor): Promise<void> {
    await this.bus.run(async ({ em, emit }) => {
      const f = await this.current(em, fileId);
      f.removedAt = new Date();
      await em.nativeDelete(FileChunkSchema, { file: f.id });
      emit(makeEvent("unit.changed", actor, { unitId: f.unit.id, change: "file", fileId }));
    });
  }

  /** `GET /files/:id/content`: the bytes (any version: a citation may point at an older one). */
  async content(fileId: string): Promise<{ data: Buffer; mediaType: string; title: string }> {
    const f = await this.em.fork().findOne(ApartmentFileSchema, { id: fileId });
    if (!f) throw new NotFoundException(`No file ${fileId}`);
    const a = await this.em.fork().findOne(AttachmentSchema, { id: f.attachmentId, ownerKind: "apartment_file" }, { populate: ["data"] });
    if (!a?.data) throw new NotFoundException(`No file ${fileId}`);
    return { data: Buffer.from(a.data as Uint8Array), mediaType: a.mediaType, title: f.title };
  }

  /**
   * Fixie's search in an apartment's files (`look_up_apartment_file`): the three best pages for the
   * question, ranked by Postgres full-text search. `guestSafe` (the concierge): only files a person
   * switched on for Fixie; a contract never, either way. A page that holds one of the apartment's
   * current codes is never returned (they were taken out when stored; a code changed since is checked here).
   */
  async search(unitId: string, question: string, opts: { guestSafe: boolean; limit?: number; only?: FilesFor }): Promise<C.FileHit[]> {
    const q = searchQueryOf(question);
    if (!q) return [];
    const only = opts.only;
    // About the case's subject only: the manuals of its appliance, and files about no appliance of the kinds that fit.
    if (only && !only.appliances.length && !only.kinds.length) return [];
    const subject = only
      ? `and (${[only.kinds.length ? `(f.appliance_kind is null and f.kind in (${only.kinds.map(() => "?").join(", ")}))` : null, only.appliances.length ? `f.appliance_kind in (${only.appliances.map(() => "?").join(", ")})` : null].filter(Boolean).join(" or ")})`
      : "";
    const em = this.em.fork();
    const rows: { file_id: string; title: string; page: number | null; text: string }[] = await em.getConnection().execute(
      `select c.file_id, f.title, c.page, c.text
         from file_chunk c join apartment_file f on f.id = c.file_id
        where f.unit_id = ? and f.removed_at is null and f.replaced_by is null and f.kind <> 'contract'
          ${opts.guestSafe ? "and f.fixie_may_use" : ""}
          ${subject}
          and to_tsvector('simple', c.text) @@ to_tsquery('simple', ?)
        order by ts_rank(to_tsvector('simple', c.text), to_tsquery('simple', ?)) desc, c.page asc nulls last
        limit ?`,
      [unitId, ...(only?.kinds ?? []), ...(only?.appliances ?? []), q, q, opts.limit ?? 3],
    );
    const secrets = Object.values((await currentSecrets(em, [unitId])).get(unitId) ?? {}).filter((s): s is string => !!s);
    return rows.flatMap((r) => {
      const text = scrubCodes(r.text, secrets);
      // The passage's words only, for whoever reads it: never the file's title or a page mark. The title and page stay in the hit's own fields, for the team.
      const words = text ? passageForGuest(text, r.title) : "";
      return words ? [{ fileId: r.file_id, fileTitle: r.title, page: r.page, text: excerpt(words, question) }] : [];
    });
  }
}

/** "vaillant_ecotec_plus_manual.pdf" → "Vaillant ecotec plus manual". */
export function titleFromName(name: string): string {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return (base.charAt(0).toUpperCase() + base.slice(1)).slice(0, 120) || "Untitled file";
}

/** At most ~600 characters of a page, around the first word of the question it holds. */
function excerpt(text: string, question: string, max = 600): string {
  if (text.length <= max) return text;
  const words = (question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).map((w) => text.toLowerCase().indexOf(w)).filter((i) => i >= 0);
  const at = words.length ? Math.max(0, Math.min(...words) - 150) : 0;
  return `${at ? "… " : ""}${text.slice(at, at + max).trim()}${at + max < text.length ? " …" : ""}`;
}
