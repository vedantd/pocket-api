import type { VerificationSnapshotV1 } from "../verifications/verification-input";
import type { CoverageProviderResult } from "./coverage-provider";

export const STEDI_ELIGIBILITY_URL =
  "https://healthcare.us.stedi.com/2026-06-01/eligibility-check";

export function buildStediCoverageRequest(snapshot: VerificationSnapshotV1) {
  // Until member identity semantics are explicit, do not guess whether a
  // dependent has a unique member ID or shares the subscriber's identifier.
  if (snapshot.kind !== "COVERAGE" || snapshot.policy.relationship !== "self") {
    return null;
  }
  const subscriber = snapshot.policy.subscriber;
  return {
    payerId: snapshot.policy.payerId,
    provider: { npi: snapshot.clinic.npi },
    subscriber: {
      memberId: snapshot.policy.memberId,
      dateOfBirth: subscriber.dateOfBirth,
      name: {
        person: {
          firstName: subscriber.firstName,
          lastName: subscriber.lastName,
        },
      },
    },
    encounter: {
      services: [{ system: "STC", value: "30" }],
      dates: { service: { start: snapshot.serviceDate } },
    },
  };
}

type Obj = Record<string, unknown>;
function obj(value: unknown): Obj | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Obj)
    : null;
}

function date(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "1900-01-01" ||
    value > "9998-12-31"
  ) {
    return false;
  }
  const parsed = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function cleanName(value: unknown): string | null {
  return typeof value === "string" ? value.trim().toUpperCase() : null;
}

// Conservative first slice: only explicit general-plan status, matching
// subscriber/payer and echoed service date. No inference from cost sharing,
// no dependent mapping, and no storage of raw response or free-form messages.
export type StediDiagnostic =
  | "ABORTED"
  | "REQUEST_REJECTED"
  | "HTTP_3XX"
  | "HTTP_4XX"
  | "HTTP_429"
  | "HTTP_5XX"
  | "HTTP_OTHER"
  | "BODY_MISSING"
  | "CONTENT_TYPE_UNSUPPORTED"
  | "BODY_TOO_LARGE"
  | "TRANSPORT_OR_PARSE_FAILURE"
  | "RESPONSE_SHAPE"
  | "REFERENCE_INVALID"
  | "PAYER_MISMATCH"
  | "DEPENDENT_PRESENT"
  | "PROVIDER_ERRORS_OR_WARNINGS"
  | "SUBSCRIBER_MISSING"
  | "IDENTITY_MISMATCH"
  | "SERVICE_DATE_MISSING"
  | "SERVICE_DATE_MISMATCH"
  | "PLAN_CARDINALITY"
  | "STATUSES_MISSING"
  | "GENERAL_STATUS_CARDINALITY"
  | "STATUS_UNSUPPORTED"
  | "DATE_RANGE_INVALID";

export type StediDiagnosticSink = (reason: StediDiagnostic) => void;

export function normalizeStediCoverage(
  raw: unknown,
  snapshot: VerificationSnapshotV1,
  diagnostic?: StediDiagnosticSink,
): CoverageProviderResult {
  const uncertain = (reason: StediDiagnostic): CoverageProviderResult => {
    diagnostic?.(reason);
    return { kind: "UNCERTAIN" };
  };
  const response = obj(raw);
  if (!buildStediCoverageRequest(snapshot) || !response) {
    return uncertain("RESPONSE_SHAPE");
  }
  if (
    typeof response.id !== "string" ||
    !/^ec_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      response.id,
    )
  ) {
    return uncertain("REFERENCE_INVALID");
  }
  if (response.payerId !== snapshot.policy.payerId) {
    return uncertain("PAYER_MISMATCH");
  }
  if (response.dependent != null) return uncertain("DEPENDENT_PRESENT");
  if (
    (response.errors !== undefined &&
      (!Array.isArray(response.errors) || response.errors.length !== 0)) ||
    (response.warnings !== undefined &&
      (!Array.isArray(response.warnings) || response.warnings.length !== 0))
  ) {
    return uncertain("PROVIDER_ERRORS_OR_WARNINGS");
  }
  const subscriber = obj(response.subscriber);
  const person = obj(obj(subscriber?.name)?.person);
  const dates = obj(subscriber?.dates);
  const service = obj(dates?.service);
  if (!subscriber) return uncertain("SUBSCRIBER_MISSING");
  if (
    subscriber.memberId !== snapshot.policy.memberId ||
    subscriber.dateOfBirth !== snapshot.patient.dateOfBirth ||
    cleanName(person?.firstName) !== cleanName(snapshot.patient.firstName) ||
    cleanName(person?.lastName) !== cleanName(snapshot.patient.lastName)
  ) {
    return uncertain("IDENTITY_MISMATCH");
  }
  if (!service) return uncertain("SERVICE_DATE_MISSING");
  if (
    service.start !== snapshot.serviceDate ||
    (service.end !== undefined && service.end !== snapshot.serviceDate)
  ) {
    return uncertain("SERVICE_DATE_MISMATCH");
  }
  if (!Array.isArray(response.plans) || response.plans.length !== 1) {
    return uncertain("PLAN_CARDINALITY");
  }
  const benefits = obj(obj(response.plans[0])?.benefits);
  if (!Array.isArray(benefits?.statuses)) return uncertain("STATUSES_MISSING");
  const statuses = benefits.statuses.map(obj).filter((entry) => {
    const svc = obj(entry?.service);
    return svc?.system === "STC" && svc.value === "30";
  });
  if (statuses.length !== 1) return uncertain("GENERAL_STATUS_CARDINALITY");
  const entry = statuses[0];
  if (!entry) return uncertain("GENERAL_STATUS_CARDINALITY");
  const coverage =
    entry.status === "ACTIVE_COVERAGE"
      ? "ACTIVE"
      : entry.status === "INACTIVE"
        ? "INACTIVE"
        : null;
  if (!coverage) return uncertain("STATUS_UNSUPPORTED");

  // If several date scopes apply, do not assert a range that contradicts
  // any of them. Dates outside the requested day need manual interpretation.
  let effectiveDate: string | null = null;
  let terminationDate: string | null = null;
  const entryDates = obj(entry.dates);
  if (entry.dates !== undefined && !entryDates)
    return uncertain("DATE_RANGE_INVALID");
  for (const rawRange of [
    dates?.plan,
    dates?.eligibility,
    dates?.policy,
    entryDates?.benefit,
  ]) {
    if (rawRange === undefined) continue;
    const range = obj(rawRange);
    if (!range) return uncertain("DATE_RANGE_INVALID");
    if (range.start !== undefined) {
      if (!date(range.start) || range.start > snapshot.serviceDate) {
        return uncertain("DATE_RANGE_INVALID");
      }
      if (effectiveDate === null || range.start > effectiveDate) {
        effectiveDate = range.start;
      }
    }
    if (range.end !== undefined) {
      if (!date(range.end) || range.end < snapshot.serviceDate) {
        return uncertain("DATE_RANGE_INVALID");
      }
      if (terminationDate === null || range.end < terminationDate) {
        terminationDate = range.end;
      }
    }
  }
  return {
    kind: "EVIDENCE",
    evidence: {
      coverage,
      provider: "STEDI",
      providerReference: response.id,
      effectiveDate,
      terminationDate,
    },
  };
}
