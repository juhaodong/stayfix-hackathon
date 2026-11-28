import { Module } from "@nestjs/common";
import { ApartmentsService } from "./apartments.service.js";
import { ApartmentViewService } from "./apartment-view/service.js";
import { ApartmentFilesReadService } from "./apartment-files.service.js";
import { JobViewService } from "./job-view.js";
import { DocumentsService } from "../documents/documents.service.js";
import { CASE_DOCUMENTS, CaseViewService, noDocuments } from "./case-view/service.js";
import { RoomFactsService } from "./room-facts.service.js";
import { OwnerPortalService } from "./owner-portal.service.js";
import { FloorPlanViewService } from "./floor-plan.service.js";
import { TeamsService } from "./teams.service.js";
import { AssistantFactsService } from "./assistant-facts.service.js";
import { KnowledgeService } from "./knowledge.service.js";
import { PeopleService } from "./people.service.js";
import { CompanyNames } from "./company-names.js";

/** Read models (queries only), shared by the http layer, the agents and the copilot. */
@Module({
  providers: [
    JobViewService,
    RoomFactsService,
    OwnerPortalService,
    FloorPlanViewService,
    ApartmentsService,
    ApartmentViewService,
    ApartmentFilesReadService,
    CaseViewService,
    TeamsService,
    AssistantFactsService,
    PeopleService,
    CompanyNames,
    KnowledgeService,
    // Documents of a case: DocumentsService (global, from DocumentsModule); none where it isn't loaded.
    { provide: CASE_DOCUMENTS, useFactory: (d?: DocumentsService) => d ?? noDocuments, inject: [{ token: DocumentsService, optional: true }] },
  ],
  exports: [FloorPlanViewService, JobViewService, RoomFactsService, OwnerPortalService, ApartmentsService, ApartmentViewService, ApartmentFilesReadService, CaseViewService, TeamsService, AssistantFactsService, PeopleService, KnowledgeService],
})
export class ReadModule {}
