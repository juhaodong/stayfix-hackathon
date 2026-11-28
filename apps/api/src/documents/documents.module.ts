import { Global, Module } from "@nestjs/common";
import { DocumentsController } from "./documents.controller.js";
import { DocumentsService } from "./documents.service.js";

/**
 * Documents Fixie writes for a case (console v2). Global so the owner portal, the apartment view
 * and the concierge's tools can reach DocumentsService without importing this module.
 */
@Global()
@Module({
  providers: [DocumentsService],
  controllers: [DocumentsController],
  exports: [DocumentsService],
})
export class DocumentsModule {}
