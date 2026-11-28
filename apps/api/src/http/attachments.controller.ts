import { Controller, Get, NotFoundException, Param, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { ConversationsService } from "../domain/conversations.service.js";
import { Access, staffIdOf } from "./access.js";

/**
 * Photos guests sent. Mock storage, no auth at the hackathon: ids are unguessable, and
 * images are served with nosniff so nothing else can run from here.
 */
@Controller("attachments")
export class AttachmentsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get(":id")
  @Access.owns("attachment")
  @Access.external("a photo said in the case of a job given to them, not a private one")
  @Access.guest("a photo of a message to everyone: the guest's own, and the owner portal's <img> (no headers); a team note's photo only for a colleague")
  async get(@Param("id") id: string, @Req() req: Request, @Res() res: Response) {
    const photo = await this.conversations.photo(id);
    // Without a colleague's id only what was said to everyone: a team note's or a private message's photo reads as missing.
    if (photo.audience !== "everyone" && !staffIdOf(req)) throw new NotFoundException(`No attachment ${id}`);
    res
      .status(200)
      .set({
        "content-type": photo.mediaType,
        "content-length": String(photo.data.length),
        "cache-control": "private, max-age=86400, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'",
      })
      .send(photo.data);
  }
}
