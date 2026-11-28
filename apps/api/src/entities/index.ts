import { DocumentSchema } from "../documents/document.entity.js";
import { PersonSchema, StaffLocationSchema, TeamMemberSchema, TeamSchema } from "./people.js";
import {
  AccessCodeSchema,
  AccessLogSchema,
  ApartmentFileSchema,
  BuildingManagementSchema,
  BuildingSchema,
  CitySchema,
  FileChunkSchema,
  FloorPlanSchema,
  LockAccessCodeSchema,
  PlanMarkerSchema,
  PropertySchema,
  SmartLockSchema,
  UnitBlockSchema,
  UnitSchema,
} from "./places.js";
import { KnowledgeEntrySchema, KnowledgeRevisionSchema } from "./knowledge.js";
import { EmailSchema } from "./mail.js";
import { ManagerSchema, OwnerSchema, ReservationChargeSchema, ReservationSchema } from "./stays.js";
import { AppointmentSchema, CaseSchema, DecisionSchema, SuggestionSchema, TicketSchema } from "./cases.js";
import { AttachmentSchema, ConversationMemberSchema, ConversationSchema, MessageSchema, TranslationSchema } from "./rooms.js";
import { EventSchema } from "./platform.js";
import { PlaybookProposalSchema, PlaybookRevisionSchema } from "../learning/entities.js";
import { SeedStateSchema } from "../seed/seed-state.js";

// One file per aggregate: people, places, stays, cases, rooms, knowledge, mail, platform.
export * from "./people.js";
export * from "./places.js";
export * from "./stays.js";
export * from "./cases.js";
export * from "./rooms.js";
export * from "./knowledge.js";
export * from "./mail.js";
export * from "./platform.js";

export const entities = [
  AppointmentSchema,
  CitySchema,
  PropertySchema,
  BuildingManagementSchema,
  BuildingSchema,
  SmartLockSchema,
  LockAccessCodeSchema,
  KnowledgeEntrySchema,
  KnowledgeRevisionSchema,
  EmailSchema,
  OwnerSchema,
  ManagerSchema,
  UnitSchema,
  FloorPlanSchema,
  PlanMarkerSchema,
  ReservationSchema,
  PersonSchema,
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
