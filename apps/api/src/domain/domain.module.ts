import { StayTimesService } from "./stay-times.service.js";
import { ApartmentCommandsService } from "./apartment-commands.service.js";
import { FixieRulesService } from "./fixie-rules.service.js";
import { ApartmentDevicesService } from "./apartment-devices.service.js";
import { ApartmentFilesService } from "./apartment-files.service.js";
import { FloorPlansService } from "./floor-plans.service.js";
import { Global, Module } from "@nestjs/common";
import { CaseWorkflowService } from "./case-workflow.service.js";
import { CasesService } from "./cases.service.js";
import { ConversationsService } from "./conversations.service.js";
import { EventBus } from "./event-bus.js";
import { OwnersService } from "./owners.service.js";
import { RelocationService } from "./relocation.service.js";
import { StaffLocationService } from "./staff-location.service.js";
import { FieldReportService } from "./field-report.service.js";
import { SuggestionsService } from "./suggestions.service.js";
import { TicketsService } from "./tickets.service.js";
import { NewStayService } from "./new-stay.js";
import { VisitsService } from "./visits/visits.service.js";
import { CaseClosingService } from "./case-closing.service.js";
import { DevicesService } from "./devices.service.js";
import { RefundsService } from "./refunds.service.js";

/** Domain services. Every write goes through here and leaves a DomainEvent. */
@Global()
@Module({
  providers: [EventBus, TicketsService, CasesService, ConversationsService, CaseWorkflowService, SuggestionsService, OwnersService, RelocationService, StaffLocationService, ApartmentCommandsService, ApartmentFilesService, FloorPlansService, FieldReportService, VisitsService, NewStayService, StayTimesService, RefundsService, CaseClosingService, DevicesService, FixieRulesService, ApartmentDevicesService],
  exports: [EventBus, TicketsService, CasesService, ConversationsService, CaseWorkflowService, SuggestionsService, OwnersService, RelocationService, StaffLocationService, ApartmentCommandsService, ApartmentFilesService, FloorPlansService, FieldReportService, VisitsService, NewStayService, StayTimesService, RefundsService, CaseClosingService, DevicesService, FixieRulesService, ApartmentDevicesService],
})
export class DomainModule {}
