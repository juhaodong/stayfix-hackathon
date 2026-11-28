import { Body, Controller, Post, Res } from "@nestjs/common";
import type { Actor } from "@stayfix/contracts";
import { pipeUIMessageStreamToResponse, type UIMessage } from "ai";
import type { Response } from "express";
import { z } from "zod";
import { CurrentActor } from "../http/actor.js";
import { parse } from "../http/zod.js";
import { AssistantService } from "./assistant.service.js";
import { Access } from "../http/access.js";

const AssistantRequest = z
  .object({
    messages: z.array(z.object({ role: z.string(), parts: z.array(z.object({ type: z.string() }).loose()) }).loose()).min(1),
    page: z
      .object({ path: z.string(), ticketKey: z.string().optional(), conversationId: z.string().optional(), apartmentCode: z.string().optional(), playbookId: z.string().max(80).optional(), playbookStep: z.string().max(80).optional() })
      .optional(),
    /** The caller's board query: Fixie reads and links only what that board can show. */
    board: z.object({ manager: z.string().optional(), team: z.enum(["guest_comms", "cleaning", "maintenance", "local_ops"]).optional() }).loose().optional(),
  })
  .loose();

/** Ask Fixie from the ops console's side panel (AI SDK useChat request; streamed reply). */
@Controller("assistant")
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post("chat")
  @Access.handler("the page on screen and every tool answer only about the caller's manager")
  chat(@Body() body: unknown, @CurrentActor() actor: Actor, @Res() res: Response) {
    const { messages, page, board } = parse(AssistantRequest, body);
    pipeUIMessageStreamToResponse({
      response: res,
      headers: { "cache-control": "no-cache, no-transform" },
      stream: this.assistant.chat(messages as unknown as UIMessage[], page, actor, { ...(board?.manager ? { manager: board.manager } : {}), ...(board?.team ? { team: board.team } : {}) }),
    });
  }
}
