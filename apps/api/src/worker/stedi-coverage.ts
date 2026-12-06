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
// subscriber/payer and explicit date evidence. No inference from cost sharing,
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
  | "PROVIDER_ISSUE_SHAPE_INVALID"
  | "PROVIDER_ISSUE_LIMIT"
  | "PROVIDER_ERROR_SERVICE_DATE"
  | "PROVIDER_ERROR_SUBSCRIBER"
  | "PROVIDER_ERROR_ACCESS"
  | "PROVIDER_ERROR_CONNECTIVITY"
  | "PROVIDER_ERROR_TRANSACTION_REJECTED"
  | "PROVIDER_ERROR_OTHER"
  | "PROVIDER_ERROR_MIXED"
  | "PROVIDER_WARNING_MEMBER_ID"
  | "PROVIDER_WARNING_UNSUPPORTED_FIELD"
  | "PROVIDER_WARNING_PLACEHOLDER"
  | "PROVIDER_WARNING_OTHER"
  | "PROVIDER_WARNING_MIXED"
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

// Only documented code values are translated to local fixed categories.
// Never emit the provider's code, description, location or follow-up string.
function errorCategory(value: unknown): StediDiagnostic {
  switch (obj(value)?.code) {
    case "57":
      return "PROVIDER_ERROR_SERVICE_DATE";
    case "58":
    case "71":
    case "72":
    case "73":
    case "74":
    case "75":
      return "PROVIDER_ERROR_SUBSCRIBER";
    case "41":
    case "43":
      return "PROVIDER_ERROR_ACCESS";
    case "42":
    case "79":
    case "80":
      return "PROVIDER_ERROR_CONNECTIVITY";
    case "999":
      return "PROVIDER_ERROR_TRANSACTION_REJECTED";
    default:
      return "PROVIDER_ERROR_OTHER";
  }
}

function warningCategory(value: unknown): StediDiagnostic {
  switch (obj(value)?.code) {
    case "request::270::member_id_required":
      return "PROVIDER_WARNING_MEMBER_ID";
    case "request::unsupported_field_names":
      return "PROVIDER_WARNING_UNSUPPORTED_FIELD";
    case "response::271::placeholder_prefix":
      return "PROVIDER_WARNING_PLACEHOLDER";
    default:
      return "PROVIDER_WARNING_OTHER";
  }
}

function providerIssue(response: Obj): StediDiagnostic | null {
  const { errors, warnings } = response;
  if (
    (errors !== undefined && !Array.isArray(errors)) ||
    (warnings !== undefined && !Array.isArray(warnings))
  ) {
    return "PROVIDER_ISSUE_SHAPE_INVALID";
  }
  if ((errors?.length ?? 0) > 32 || (warnings?.length ?? 0) > 32) {
    return "PROVIDER_ISSUE_LIMIT";
  }
  if (errors?.length) {
    const categories = new Set(errors.map(errorCategory));
    return categories.size === 1
      ? (categories.values().next().value ?? "PROVIDER_ERROR_OTHER")
      : "PROVIDER_ERROR_MIXED";
  }
  if (warnings?.length) {
    const categories = new Set(warnings.map(warningCategory));
    return categories.size === 1
      ? (categories.values().next().value ?? "PROVIDER_WARNING_OTHER")
      : "PROVIDER_WARNING_MIXED";
  }
  return null;
}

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
  const issue = providerIssue(response);
  if (issue) return uncertain(issue);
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
  if (!date(snapshot.serviceDate)) return uncertain("SERVICE_DATE_MISMATCH");
  if (
    dates?.service !== undefined &&
    (!service ||
      service.start !== snapshot.serviceDate ||
      (service.end !== undefined && service.end !== snapshot.serviceDate))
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
  let boundedPeriod = false;
  const entryDates = obj(entry.dates);
  if (entry.dates !== undefined && !entryDates)
    return uncertain("DATE_RANGE_INVALID");
  for (const rawRange of [
    dates?.plan,
    dates?.eligibility,
    dates?.policy,
    entryDates?.benefit,
    // Unlike the subscriber service-date echo, this is a documented
    // coverage interval on the selected status, not a request date.
    entryDates?.service,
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
    // Do not synthesize a complete period from unrelated one-sided ranges.
    if (date(range.start) && date(range.end)) boundedPeriod = true;
  }
  // Stedi documents active coverage from the service-specific status and
  // eligibility period. Without an echo, require a complete explicit period
  // containing this day and ACTIVE status; missing/contradictory evidence
  // and unconfirmed inactive statuses remain uncertain.
  if (!service && (coverage !== "ACTIVE" || !boundedPeriod)) {
    return uncertain("SERVICE_DATE_MISSING");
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
