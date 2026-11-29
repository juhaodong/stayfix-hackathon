import { Global, Module } from "@nestjs/common";
import { AgentsModule } from "../agents/agents.module.js";
import { GuestDelivery } from "./guest-delivery.js";
import { TranslationReaction } from "./translation.reaction.js";
import { TranslationWarmer } from "./translation-warmer.js";
import { TranslationService } from "./translation.service.js";

/** The guest's language end to end. */
@Global()
@Module({
  imports: [AgentsModule],
  providers: [TranslationService, GuestDelivery, TranslationReaction, TranslationWarmer],
  exports: [TranslationService, GuestDelivery, TranslationReaction],
})
export class TranslateModule {}
