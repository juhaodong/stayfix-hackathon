/**
 * What each template needs, taken from the case's own record by the api. Plain values only (ISO
 * times, names, amounts in cents), so a template is a pure function and a test can pin it.
 */

/** Every paper has these. */
export interface PaperFacts {
  /** Who issues it: the manager of the apartment ("Arbio", "Isar Homes GmbH"). */
  issuer: string;
  /** The case's number on every paper: its main ticket's key ("SF-317"), else the booking code. */
  caseNumber: string;
  /** The apartment's time zone; every time on the paper is local to it. */
  timeZone: string;
  /** When the paper is written. */
  now: string;
  /** The how-manyth of its kind in the case: a new cost approval after a signed one is CA-2. Default 1. */
  serial?: number;
}

/**
 * Papers for anyone outside the team (owner, supplier, insurer, guests) name the problem by the
 * playbook's title, never by the case summary, and carry no guest or staff names.
 */

/** Where the problem is: one apartment, or a whole building. */
export interface PlaceFacts {
  unitCode: string | null;
  /** "Torstraße 101, 10115 Berlin" */
  address: string;
  floor: number | null;
  wholeBuilding: boolean;
}

export interface PhotoFacts {
  attachmentId: string | null;
  caption: string;
}

/** One line of what happened. */
export interface MomentFacts {
  at: string;
  text: string;
}

export interface CostLineFacts {
  label: string;
  cents: number;
}

export interface RepairOrderFacts extends PaperFacts {
  /** Taken by the team: the order is sent. Before that it is a draft. */
  sentAt: string | null;
  team: string;
  acceptedBy: string | null;
  /** The case in a few words: "No hot water". */
  problemTitle: string;
  place: PlaceFacts;
  /** What is wrong, for the technician. */
  problem: string;
  appliance: { model: string; location: string | null; lastServicedAt: string | null; servicedBy: string | null } | null;
  fixBy: string | null;
  guest: { name: string; guests: number } | null;
  /** How to get in when nobody is home. */
  access: string | null;
  approvalLimitEur: number;
  emergencyRule: string | null;
  /** What proof to leave when done. */
  whenDone: string | null;
}

export interface CostApprovalFacts extends PaperFacts {
  owner: { name: string; limitEur: number };
  problemTitle: string;
  place: PlaceFacts;
  /** What is wrong and what has to be done, as the team estimated it. */
  reason: string;
  costs: CostLineFacts[];
  totalCents: number;
  requestedAt: string;
  requestedBy: string | null;
  checkedBy: string | null;
  /** Bookings arriving in the apartments it affects within two days. */
  arrivals: { count: number; firstAt: string | null };
  /** Who is affected now, said first: "Guests are staying in 6 apartments of the building." */
  staying?: string | null;
  /** The work is on hold until the owner answers. */
  blocked: boolean;
  decision: { approved: boolean; at: string; note: string | null } | null;
}

export interface SupplierOrderFacts extends PaperFacts {
  supplier: { name: string; line: string } | null;
  problemTitle: string;
  place: PlaceFacts;
  work: string;
  when: string | null;
  onSite: string | null;
  costs: CostLineFacts[];
  maxCents: number;
  /** When the owner signed the cost approval; until then the order is held. */
  signedAt: string | null;
  /** When a person sent it; null while it waits. */
  sentAt: string | null;
  /** The cost approval it follows: "CA-2". */
  approvalNumber?: string;
}

export interface WarrantyClaimFacts extends PaperFacts {
  servicedBy: string;
  servicedAt: string;
  /** "boiler" */
  appliance: { name: string; model: string };
  place: PlaceFacts;
  reportedAt: string;
  /** What failed, as reported: "No hot water". */
  problem: string;
  /** What happened since the problem was reported. */
  timeline: MomentFacts[];
  costs: CostLineFacts[];
  totalCents: number | null;
  photos: PhotoFacts[];
  /** The person who sent it; null while it waits for an OK. */
  sentBy: string | null;
}

export interface InsuranceNoticeFacts extends PaperFacts {
  /** From the playbook ("Notice of water damage"); null when a person asked for it. */
  title: string | null;
  /** Why the playbook asks for one: "whenever water reaches the floor". */
  why: string | null;
  requestedBy: string | null;
  problemTitle: string;
  place: PlaceFacts;
  foundAt: string;
  /** "during the check-out clean"; else said from who reported it. */
  foundHow: string | null;
  foundBy: "guest" | "team";
  cause: string;
  damage: string | null;
  doneSoFar: string | null;
  photos: PhotoFacts[];
  /** Nobody is in the apartment until then (null: someone is staying, or nobody is booked). */
  emptyUntil: string | null;
  /** From the owner's terms; a notice without them cannot be sent. */
  insurer: { name: string; policyNumber: string } | null;
  sentBy: string | null;
}

export interface BuildingNoticeFacts extends PaperFacts {
  problemTitle: string;
  address: string;
  /** The paper's title when it is not the problem's ("A problem in the building"). */
  title?: string;
  /** Apartments in the building with a guest in house: each gets it in the app. */
  apartmentsTold: number;
  since: string;
  /** Null while it waits for a person's OK. */
  sentAt: string | null;
  expectedBack: string | null;
  /**
   * The playbook's own words for the other guests (a water leak): what happened, what they
   * should do, no arrival promise. Replaces the generic text and its "Expected back by".
   */
  lines?: string[];
}

export interface ApartmentChangeFacts extends PaperFacts {
  guest: { name: string; bookingCode: string; guests: number };
  fromUnitCode: string;
  to: { unitCode: string; address: string; floor: number; bedrooms: number };
  sameBuilding: boolean;
  /** Why: the case in a few words. */
  reason: string;
  checkIn: string;
  checkOut: string;
  movedAt: string;
  movedBy: string | null;
  acceptedAt: string | null;
}

export interface CompensationFacts extends PaperFacts {
  guest: { name: string; bookingCode: string };
  unitCode: string;
  problemTitle: string;
  /** What happened, said to the guest (the playbook's `paperStatement`); null: a neutral sentence. */
  statement?: string | null;
  from: string;
  fixedAt: string | null;
  nightCents: number | null;
  percent: number | null;
  /** Set by a person; null until then. */
  amountCents: number | null;
  setBy: string | null;
  sent: boolean;
}

export interface StayConfirmationFacts extends Omit<PaperFacts, "caseNumber"> {
  guest: { name: string; guests: number };
  bookingCode: string;
  purpose: "leisure" | "business";
  unit: { code: string; city: string; address: string };
  checkIn: string;
  checkOut: string;
  channel: string;
  /** "guest", or the person who asked for it. */
  askedBy: string;
  /** The person who sent it. */
  signedBy: { name: string; at: string } | null;
  /** The apartment before a move, and when the guest left it; null when they never moved. */
  earlier?: { address: string; unitCode: string; until: string } | null;
}

export interface LandlordConfirmationFacts extends Omit<PaperFacts, "caseNumber"> {
  guest: { name: string; guests: number };
  bookingCode: string;
  unit: { code: string; city: string; address: string };
  checkIn: string;
  ownerName: string;
  managerName: string;
  /** The person who signed and sent it for the manager. */
  signedBy: { name: string; at: string } | null;
}

export interface IncidentReportFacts extends PaperFacts {
  to: { name: string; line: string; isOwner: boolean };
  problemTitle: string;
  /**
   * What was reported, in one sentence, when no playbook names the problem: from the case's
   * record, guests' names masked. Absent for a playbook's case (its title says it).
   */
  reported?: string;
  place: PlaceFacts;
  openedAt: string;
  /** Null while the case is open: the report is planned. */
  closedAt: string | null;
  /** When the work was done; null when it was not fixed. */
  fixedAt: string | null;
  /** Moved: never where to, the other apartment is often another owner's. */
  outcome: { kind: "guest_confirmed" } | { kind: "moved" } | { kind: "closed" };
  timeline: MomentFacts[];
  /**
   * What was spent on work that was done and is this owner's to pay: one line per job ("Boiler
   * repair, approved by you"), summed. What they declined is said as declined.
   */
  cost: { lines: CostLineFacts[]; declinedCents: number } | null;
  limitEur: number;
  /** What is being done about it: follow-up work, a warranty claim. */
  followUps: string[];
}

export interface CaseFileFacts extends PaperFacts {
  problemTitle: string;
  place: PlaceFacts;
  guest: { name: string; bookingCode: string } | null;
  closedAt: string | null;
  counts: { timeline: number; guestMessages: number; teamNotes: number };
  guestConfirmed: boolean;
  /** Titles of the case's other documents. */
  documents: string[];
  photos: PhotoFacts[];
  fixedBy: { name: string; at: string } | null;
  confirmedByGuest: { name: string; at: string; quote: string | null } | null;
}
