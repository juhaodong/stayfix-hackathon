import { DocumentSchema } from "../documents/document.entity.js";
import { StaffLocationSchema, StaffSchema, TeamMemberSchema, TeamSchema } from "./people.js";
import { AccessCodeSchema, AccessLogSchema, ApartmentFileSchema, BuildingSchema, CitySchema, FileChunkSchema, FloorPlanSchema, PlanMarkerSchema, UnitBlockSchema, UnitSchema } from "./places.js";
import { ManagerSchema, OwnerSchema, ReservationChargeSchema, ReservationSchema } from "./stays.js";
import { CaseSchema, DecisionSchema, SuggestionSchema, TicketSchema } from "./cases.js";
import { AttachmentSchema, ConversationMemberSchema, ConversationSchema, MessageSchema, TranslationSchema } from "./rooms.js";
import { EventSchema } from "./platform.js";
import { PlaybookProposalSchema, PlaybookRevisionSchema } from "../learning/entities.js";
import { SeedStateSchema } from "../seed/seed-state.js";

// One file per aggregate: people, places, stays, cases, rooms, platform.
export * from "./people.js";
export * from "./places.js";
export * from "./stays.js";
export * from "./cases.js";
export * from "./rooms.js";
export * from "./platform.js";

export const entities = [
  CitySchema,
  BuildingSchema,
  OwnerSchema,
  ManagerSchema,
  UnitSchema,
  FloorPlanSchema,
  PlanMarkerSchema,
  ReservationSchema,
  StaffSchema,
  TeamSchema,
  TeamMemberSchema,
  ConversationSchema,
  ConversationMemberSchema,
  MessageSchema,
  CaseSchema,
  TicketSchema,
  EventSchema,
  SuggestionSchema,
  AttachmentSchema,
  PlaybookRevisionSchema,
  PlaybookProposalSchema,
  DocumentSchema,
  SeedStateSchema,
  TranslationSchema,
  StaffLocationSchema,
  DecisionSchema,
  ReservationChargeSchema,
  AccessCodeSchema,
  AccessLogSchema,
  UnitBlockSchema,
  ApartmentFileSchema,
  FileChunkSchema,
];
