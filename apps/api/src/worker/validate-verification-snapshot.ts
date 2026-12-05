import type { VerificationSnapshotV1 } from "../verifications/verification-input";
import type { VerificationClaim } from "./claim-verification";

type RecordValue = Record<string, unknown>;

function record(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fields(value: RecordValue, names: string[]): boolean {
  return (
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name))
  );
}

function text(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    Array.from(value).length <= max
  );
}

function id(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

function revision(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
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
  const parsed = new Date(value + "T00:00:00.000Z");
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function person(value: unknown): boolean {
  return (
    record(value) &&
    text(value.firstName, 100) &&
    text(value.lastName, 100) &&
    date(value.dateOfBirth)
  );
}

// Never include snapshot values in validation errors or logs. A rejected
// snapshot must terminate before dispatch intent or external provider I/O.
export function validateVerificationSnapshot(
  claim: Pick<
    VerificationClaim,
    "organizationId" | "schemaVersion" | "snapshot"
  >,
): VerificationSnapshotV1 | null {
  const s = claim.snapshot;
  if (
    claim.schemaVersion !== 1 ||
    !record(s) ||
    !fields(s, [
      "clinic",
      "location",
      "patient",
      "policy",
      "appointment",
      "serviceDate",
      "serviceType",
      "kind",
    ])
  ) {
    return null;
  }
  const { clinic, location, patient, policy, appointment } = s;
  if (
    !record(clinic) ||
    !fields(clinic, ["id", "name", "npi"]) ||
    !id(clinic.id) ||
    clinic.id !== claim.organizationId ||
    !text(clinic.name, 120) ||
    typeof clinic.npi !== "string" ||
    !/^\d{10}$/.test(clinic.npi) ||
    !record(location) ||
    !fields(location, ["id", "name"]) ||
    !id(location.id) ||
    !text(location.name, 120) ||
    !record(patient) ||
    !fields(patient, [
      "id",
      "revision",
      "firstName",
      "lastName",
      "dateOfBirth",
    ]) ||
    !id(patient.id) ||
    !revision(patient.revision) ||
    !person(patient) ||
    !record(policy) ||
    !fields(policy, [
      "id",
      "payerId",
      "payerName",
      "memberId",
      "groupNumber",
      "relationship",
      "subscriber",
    ]) ||
    !id(policy.id) ||
    !text(policy.payerId, 80) ||
    !text(policy.payerName, 160) ||
    !text(policy.memberId, 100) ||
    !(policy.groupNumber === null || text(policy.groupNumber, 100)) ||
    !["self", "spouse", "child", "other"].some(
      (v) => v === policy.relationship,
    ) ||
    !record(policy.subscriber) ||
    !fields(policy.subscriber, ["firstName", "lastName", "dateOfBirth"]) ||
    !person(policy.subscriber) ||
    !(
      appointment === null ||
      (record(appointment) &&
        fields(appointment, ["id", "revision"]) &&
        id(appointment.id) &&
        revision(appointment.revision))
    ) ||
    !date(s.serviceDate) ||
    !(
      s.serviceType === null ||
      s.serviceType === "PT" ||
      s.serviceType === "OT" ||
      s.serviceType === "ST"
    ) ||
    !(s.kind === "COVERAGE" || s.kind === "BENEFITS") ||
    ((s.kind === "BENEFITS" || appointment !== null) && s.serviceType === null)
  ) {
    return null;
  }

  // Self coverage must not silently submit a different subscriber identity.
  if (
    policy.relationship === "self" &&
    (policy.subscriber.firstName !== patient.firstName ||
      policy.subscriber.lastName !== patient.lastName ||
      policy.subscriber.dateOfBirth !== patient.dateOfBirth)
  ) {
    return null;
  }

  return s as unknown as VerificationSnapshotV1;
}
