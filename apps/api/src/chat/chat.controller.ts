import { Body, Controller, Param, Post, Res } from "@nestjs/common";
import { pipeUIMessageStreamToResponse } from "ai";
import type { Response } from "express";
import { z } from "zod";
import { isPhotoType, type Photo } from "../domain/conversations.service.js";
import { parse } from "../http/zod.js";
import { ChatService } from "./chat.service.js";
import { Access } from "../http/access.js";

/** The AI SDK useChat request; we only read the newest guest text (history lives in our DB). */
const ChatRequest = z.object({
  messages: z
    .array(
      z.object({
        role: z.string(),
        /** A tapped quick reply's id; the text part is what the guest saw. */
        metadata: z.object({ chip: z.string().optional(), /** A visit's quick reply: "slot:1", "entry:key", "none". */ reply: z.string().max(32).optional() }).loose().optional(),
        parts: z.array(z.object({ type: z.string(), text: z.string().max(4000).optional(), mediaType: z.string().optional(), url: z.string().optional() }).loose()),
      }).loose(),
    )
    .min(1),
}).loose();

const MAX_PHOTOS = 3;

@Controller("conversations")
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Post(":id/chat")
  @Access.owns("conversation")
  @Access.guestOf("the guest's own conversation, by its id; a conversation without a guest is refused")
  async turn(@Param("id") id: string, @Body() body: unknown, @Res() res: Response) {
    const { messages } = parse(ChatRequest, body);
    if (await this.chat.isTeamConversation(id)) {
      res.status(404).json({ message: "This conversation has no guest: it belongs to a team case" });
      return;
    }
    const last = [...messages].reverse().find((m) => m.role === "user");
    const text = last?.parts.flatMap((p) => (p.type === "text" && p.text ? [p.text] : [])).join("\n").trim() ?? "";
    // Photos come as file parts with data URLs (useChat's `files`).
    const photos: Photo[] = [];
    for (const p of last?.parts ?? []) {
      if (p.type !== "file" || !p.url) continue;
      const m = /^data:([^;,]+);base64,(.+)$/.exec(p.url);
      if (!m || !isPhotoType(m[1]!)) {
        res.status(400).json({ message: "Only photos (JPEG, PNG, WebP, GIF, HEIC) can be sent" });
        return;
      }
      photos.push({ mediaType: m[1]!, data: Buffer.from(m[2]!, "base64") });
    }
    if (!text && !photos.length) {
      res.status(400).json({ message: "No guest text or photo in the request" });
      return;
    }
    if (photos.length > MAX_PHOTOS) {
      res.status(400).json({ message: `At most ${MAX_PHOTOS} photos per message` });
      return;
    }
    // The AI SDK already sends x-accel-buffering: no; no-transform keeps a proxy or tunnel from
    // compressing or buffering the stream (Nest's @Sse streams send both already).
    pipeUIMessageStreamToResponse({ response: res, headers: { "cache-control": "no-cache, no-transform" }, stream: this.chat.turn(id, text, photos, last?.metadata?.chip, undefined, last?.metadata?.reply) });
  }
}
