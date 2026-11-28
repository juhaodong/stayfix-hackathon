/**
 * Talk to the concierge from the terminal, against the local database.
 *   pnpm --filter @stayfix/api build && node dist/try-agent.js BER-MIT-101 "There's no hot water"
 * Without ANTHROPIC_API_KEY it only checks the wiring (which tools the agent has).
 */
import { staysNow } from "./domain/stays.js";
import "reflect-metadata";
import { EntityManager } from "@mikro-orm/postgresql";
import { NestFactory } from "@nestjs/core";
import { conversationContext } from "@stayfix/agents";
import { AgentsService } from "./agents/agents.service.js";
import { AppModule } from "./app.module.js";
import { ConversationsService } from "./domain/conversations.service.js";
import { ReservationSchema } from "./entities/index.js";

const [unitCode = "BER-MIT-101", ...words] = process.argv.slice(2);
const text = words.join(" ") || "Hi, there's no hot water in the shower.";

const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] });
try {
  const agents = app.get(AgentsService);
  const concierge = agents.mastra.getAgent("concierge");
  console.log("concierge tools:", Object.keys(await concierge.listTools()).join(", "));

  if (!process.env.ANTHROPIC_API_KEY) {
    console.log("ANTHROPIC_API_KEY not set — wiring check only.");
  } else {
    const em = app.get(EntityManager).fork();
    const r = (await em.find(ReservationSchema, { unit: { idReference: unitCode } })).find((x) => staysNow(x, new Date()));
    if (!r) throw new Error(`Nobody stays in ${unitCode} now`);
    const conv = await app.get(ConversationsService).findOrStart({ reservationId: r.id, channel: "app_chat" });
    await app.get(ConversationsService).post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    const out = await concierge.generate([{ role: "user", content: text }], {
      requestContext: conversationContext({ conversationId: conv.id, reservationId: r.id }),
    });
    for (const step of out.steps ?? []) {
      for (const call of step.toolCalls ?? []) console.log("→ tool", call.payload?.toolName ?? call);
    }
    console.log("\nconcierge:", out.text);
  }
} finally {
  await app.close();
}
