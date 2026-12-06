import {
  STEDI_CIGNA_SANDBOX_FIXTURE,
  matchesStediSyntheticCoverage,
} from "../../../verifications/stedi-synthetic-fixture";
import type {
  NormalizedVisit,
  TherapyService,
} from "../../domain/canonical-visit";
import { canonicalSourceRevision } from "../../domain/source-revision";
import type {
  HealthieAppointmentRecord,
  HealthiePatientRecord,
  HealthiePolicyRecord,
} from "./healthie.client";

export interface HealthieVisitMapping {
  externalPlanId: string;
  sourcePayerId: string;
  payerId: string;
  payerName: string;
  externalAppointmentTypeId: string;
  serviceType: TherapyService;
  timeZone: string;
}

// The current canonical import engine accepts only booked visits with
// self-subscriber policies without group numbers or effective periods.
// This mapper does not widen the import contract or discard such fields.
export function normalizeHealthieVisit(
  patient: HealthiePatientRecord,
  policies: readonly HealthiePolicyRecord[],
  appointment: HealthieAppointmentRecord,
  mapping: HealthieVisitMapping,
  now: Date,
  allowStediSandbox = false,
): NormalizedVisit {
  const id = (value: string) => /^[A-Za-z0-9.-]{1,64}$/.test(value);
  const text = (value: string, max: number) =>
    value.length > 0 && value.length <= max && value === value.trim();
  if (
    !patient.active ||
    !id(patient.externalId) ||
    !text(patient.firstName, 100) ||
    !text(patient.lastName, 100)
  ) {
    return { kind: "REVIEW", reason: "PATIENT_INVALID" };
  }
  const instant = Date.parse(appointment.scheduledAt);
  // Only the attested, exact synthetic historical visit may bypass the
  // future-appointment rule. No exception for arbitrary retrospective imports.
  const historicalFixture =
    allowStediSandbox &&
    mapping.payerId === STEDI_CIGNA_SANDBOX_FIXTURE.payerId &&
    mapping.externalPlanId === "528" &&
    mapping.sourcePayerId === "62308" &&
    mapping.timeZone === "America/New_York" &&
    patient.externalId === "6919459" &&
    appointment.externalId === "4319313" &&
    appointment.externalTypeId === "802549" &&
    instant === Date.parse("2024-06-17T16:00:00Z") &&
    policies.some(
      (policy) =>
        policy.externalId === "458640" &&
        policy.sourcePriority === "primary" &&
        policy.externalPlanId === "528" &&
        policy.sourcePayerId === "62308" &&
        matchesStediSyntheticCoverage(
          patient,
          {
            payerId: mapping.payerId,
            memberId: policy.memberId ?? "",
            relationship: policy.sourceRelationship?.toLowerCase() ?? "",
          },
          STEDI_CIGNA_SANDBOX_FIXTURE.serviceDate,
        ),
    );
  if (
    !id(appointment.externalId) ||
    appointment.externalPatientId !== patient.externalId ||
    canonicalSourceRevision(appointment.scheduledAt) === null ||
    !Number.isFinite(instant) ||
    !Number.isFinite(now.getTime()) ||
    (instant <= now.getTime() && !historicalFixture) ||
    (appointment.sourceStatus !== null &&
      !(historicalFixture && appointment.sourceStatus === "Scheduled")) ||
    appointment.providerConfirmed !== true ||
    appointment.clientConfirmed === false
  ) {
    return { kind: "REVIEW", reason: "APPOINTMENT_UNSUPPORTED" };
  }
  if (
    appointment.externalTypeId !== mapping.externalAppointmentTypeId ||
    !["PT", "OT", "ST"].includes(mapping.serviceType)
  ) {
    return { kind: "REVIEW", reason: "SERVICE_UNMAPPED" };
  }
  try {
    if (
      !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+)$/.test(mapping.timeZone) ||
      mapping.timeZone.length > 80
    ) {
      return { kind: "REVIEW", reason: "TIME_ZONE_INVALID" };
    }
    new Intl.DateTimeFormat("en-US", { timeZone: mapping.timeZone });
  } catch {
    return { kind: "REVIEW", reason: "TIME_ZONE_INVALID" };
  }

  // Do not fall back to secondary coverage when primary is ambiguous.
  // Even a foreign inactive policy indicates a broken adapter boundary.
  if (
    policies.some((policy) => policy.externalPatientId !== patient.externalId)
  ) {
    return { kind: "REVIEW", reason: "COVERAGE_UNSUPPORTED" };
  }
  if (
    policies.some(
      (policy) =>
        policy.sourcePriority !== "primary" &&
        policy.sourcePriority !== "secondary" &&
        policy.sourcePriority !== "inactive",
    )
  ) {
    return { kind: "REVIEW", reason: "COVERAGE_UNSUPPORTED" };
  }
  const primary = policies.filter(
    (policy) => policy.sourcePriority === "primary",
  );
  const policy = primary.length === 1 ? primary[0] : undefined;
  if (
    !policy ||
    !id(policy.externalId) ||
    policy.sourceRelationship?.toLowerCase() !== "self" ||
    !policy.memberId ||
    !text(policy.memberId, 100) ||
    (policy.groupNumber !== null && policy.groupNumber !== "") ||
    policy.effectiveStart !== null ||
    policy.effectiveEnd !== null ||
    (policy.subscriberFirstName !== null &&
      policy.subscriberFirstName !== "" &&
      policy.subscriberFirstName !== patient.firstName) ||
    (policy.subscriberLastName !== null &&
      policy.subscriberLastName !== "" &&
      policy.subscriberLastName !== patient.lastName) ||
    (policy.subscriberDateOfBirth !== null &&
      policy.subscriberDateOfBirth !== patient.dateOfBirth)
  ) {
    return { kind: "REVIEW", reason: "COVERAGE_UNSUPPORTED" };
  }
  if (
    !policy.externalPlanId ||
    !policy.sourcePayerId ||
    policy.externalPlanId !== mapping.externalPlanId ||
    policy.sourcePayerId !== mapping.sourcePayerId ||
    !text(mapping.payerId, 80) ||
    !text(mapping.payerName, 160)
  ) {
    return { kind: "REVIEW", reason: "PAYER_UNMAPPED" };
  }

  return {
    kind: "READY",
    patient: {
      externalId: patient.externalId,
      firstName: patient.firstName,
      lastName: patient.lastName,
      dateOfBirth: patient.dateOfBirth,
    },
    policy: {
      externalId: policy.externalId,
      payerId: mapping.payerId,
      payerName: mapping.payerName,
      memberId: policy.memberId,
      relationship: "self",
      priority: 1,
    },
    appointment: {
      externalId: appointment.externalId,
      scheduledAt: new Date(instant).toISOString(),
      timeZone: mapping.timeZone,
      serviceType: mapping.serviceType,
    },
  };
}
