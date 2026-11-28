import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Res } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import type { Response } from "express";
import { ApartmentFilesService } from "../domain/apartment-files.service.js";
import { ApartmentFilesReadService } from "../read/apartment-files.service.js";
import { Access } from "./access.js";
import { CurrentActor } from "./actor.js";
import { parse } from "./zod.js";

/**
 * An apartment's files: the Files tab, add, a new version, the
 * "Fixie may use" switch, remove, and the bytes. Team only; a partner's person reaches only their
 * manager's apartments' files (404 like a missing one).
 */
@Controller()
export class FilesController {
  constructor(
    private readonly files: ApartmentFilesService,
    private readonly read: ApartmentFilesReadService,
  ) {}

  @Get("apartments/:code/files")
  @Access.owns("unit", "code")
  list(@Param("code") code: string): Promise<C.ApartmentFilesView> {
    return this.read.view(code);
  }

  /** The case's apartment's manuals and guides for its Documents tab, the case's appliance first. */
  @Get("cases/:id/manuals")
  @Access.owns("case")
  manuals(@Param("id") id: string): Promise<C.CaseManual[]> {
    return this.read.manualsOfCase(id);
  }

  @Post("apartments/:code/files")
  @Access.owns("unit", "code")
  upload(@Param("code") code: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<{ id: string }> {
    return this.files.upload(code, parse(C.UploadApartmentFile, body), actor);
  }

  /** A new version: the answer is the new version's id (the old one stays for what cited it). */
  @Put("files/:id")
  @Access.owns("file")
  replace(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<{ id: string }> {
    return this.files.replace(id, parse(C.UploadApartmentFile, body), actor);
  }

  @Patch("files/:id")
  @Access.owns("file")
  @HttpCode(204)
  async patch(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<void> {
    await this.files.patch(id, parse(C.PatchApartmentFile, body), actor);
  }

  @Delete("files/:id")
  @Access.owns("file")
  @HttpCode(204)
  async remove(@Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<void> {
    await this.files.remove(id, actor);
  }

  /** The bytes, inline (a PDF opens in the browser's viewer at `#page=12`). `?staff=` for an `<iframe>`, which sends no headers. */
  @Get("files/:id/content")
  @Access.owns("file")
  async content(@Param("id") id: string, @Res() res: Response) {
    const f = await this.files.content(id);
    const name = `${f.title.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim() || "file"}${f.mediaType === "application/pdf" ? ".pdf" : ""}`;
    res
      .status(200)
      .set({
        "content-type": f.mediaType,
        "content-length": String(f.data.length),
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
        "cache-control": "private, max-age=86400, immutable",
        "x-content-type-options": "nosniff",
        // Nothing served here may run. A PDF goes to the browser's own viewer, which a CSP sandbox would block.
        ...(f.mediaType === "application/pdf" ? {} : { "content-security-policy": "default-src 'none'" }),
      })
      .send(f.data);
  }
}
