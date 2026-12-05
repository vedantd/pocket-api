// Provider-neutral subset accepted by the initial synthetic import engine.
// Raw provider payloads must be validated and mapped before entering here.
// This contract deliberately does not represent unsupported policy periods,
// group identifiers, dependents, or lifecycle changes. Never drop those facts.
export type TherapyService = "PT" | "OT" | "ST";

export type VisitReviewReason =
  | "PATIENT_INVALID"
  | "COVERAGE_UNSUPPORTED"
  | "PAYER_UNMAPPED"
  | "APPOINTMENT_UNSUPPORTED"
  | "SERVICE_UNMAPPED"
  | "TIME_ZONE_INVALID";

export interface CanonicalVisit {
  kind: "READY";
  patient: {
    externalId: string;
    firstName: string;
    lastName: string;
    dateOfBirth: string;
  };
  policy: {
    externalId: string;
    payerId: string;
    payerName: string;
    memberId: string;
    relationship: "self";
    priority: 1 | 2 | 3;
  };
  appointment: {
    externalId: string;
    scheduledAt: string;
    timeZone: string;
    serviceType: TherapyService;
  };
}

export type NormalizedVisit =
  | { kind: "REVIEW"; reason: VisitReviewReason }
  | CanonicalVisit;
