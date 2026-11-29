import { Body, ConflictException, Controller, Param, Post, Res, UnprocessableEntityException } from "@nestjs/common";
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
  /** Only while Fixie answers: a colleague who took the chat gets nothing (409). The simulator sends it. */
  whileFixieAnswers: z.boolean().optional(),
}).loose();

const MAX_PHOTOS = 3;
const TURNS_PER_WINDOW = 30;
const TURN_WINDOW_MS = 60_000;

@Controller("conversations")
export class ChatController {
  private readonly turns = new Map<string, number[]>();

  constructor(private readonly chat: ChatService) {}

  private countTurn(conversationId: string): void {
    const now = Date.now();
    for (const [id, at] of this.turns) if (at.at(-1)! <= now - TURN_WINDOW_MS) this.turns.delete(id);
    const recent = (this.turns.get(conversationId) ?? []).filter((at) => at > now - TURN_WINDOW_MS);
    if (recent.length >= TURNS_PER_WINDOW) throw new UnprocessableEntityException("Too many messages in a minute: wait a moment and send it again");
    this.turns.set(conversationId, [...recent, now]);
  }

  @Post(":id/chat")
  @Access.owns("conversation")
  @Access.guestOf("the guest's own conversation, by its id; a conversation without a guest is refused")
  async turn(@Param("id") id: string, @Body() body: unknown, @Res() res: Response) {
    const { messages, whileFixieAnswers } = parse(ChatRequest, body);
    this.countTurn(id);
    if (await this.chat.isTeamConversation(id)) {
      res.status(404).json({ message: "This conversation has no guest: it belongs to a team case" });
      return;
    }
    if (whileFixieAnswers && !(await this.chat.fixieAnswers(id))) throw new ConflictException("A colleague is answering this chat now");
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
