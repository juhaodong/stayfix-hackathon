import type { DocumentBody, DocumentKind } from "@stayfix/contracts";
import type * as F from "./facts.js";
import * as T from "./templates.js";

export type * from "./facts.js";
export * from "./format.js";
export { placeLine, placeName } from "./templates.js";
export {
  apartmentChange,
  buildingNotice,
  caseFile,
  compensation,
  costApproval,
  incidentReport,
  insuranceNotice,
  landlordConfirmation,
  repairOrder,
  stayConfirmation,
  supplierOrder,
  warrantyClaim,
} from "./templates.js";

/** The facts each kind of document is written from. */
export interface FactsByKind {
  repair_order: F.RepairOrderFacts;
  supplier_order: F.SupplierOrderFacts;
  warranty_claim: F.WarrantyClaimFacts;
  case_file: F.CaseFileFacts;
  cost_approval: F.CostApprovalFacts;
  incident_report: F.IncidentReportFacts;
  insurance_notice: F.InsuranceNoticeFacts;
  compensation: F.CompensationFacts;
  building_notice: F.BuildingNoticeFacts;
  apartment_change: F.ApartmentChangeFacts;
  stay_confirmation: F.StayConfirmationFacts;
  landlord_confirmation: F.LandlordConfirmationFacts;
}

export type DocumentInput = { [K in DocumentKind]: { kind: K; facts: FactsByKind[K] } }[DocumentKind];

const TEMPLATES: { [K in DocumentKind]: (facts: FactsByKind[K]) => DocumentBody } = {
  repair_order: T.repairOrder,
  supplier_order: T.supplierOrder,
  warranty_claim: T.warrantyClaim,
  case_file: T.caseFile,
  cost_approval: T.costApproval,
  incident_report: T.incidentReport,
  insurance_notice: T.insuranceNotice,
  compensation: T.compensation,
  building_notice: T.buildingNotice,
  apartment_change: T.apartmentChange,
  stay_confirmation: T.stayConfirmation,
  landlord_confirmation: T.landlordConfirmation,
};

/** Write one document from its facts. Pure: the same facts always give the same paper. */
export function writeDocument(input: DocumentInput): DocumentBody {
  return (TEMPLATES[input.kind] as (facts: unknown) => DocumentBody)(input.facts);
}
