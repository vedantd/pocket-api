import type { TenantDatabase } from "../../../database/tenant-database";
import {
  STEDI_CIGNA_SANDBOX_FIXTURE,
  matchesStediSyntheticIdentity,
} from "../../../verifications/stedi-synthetic-fixture";
import type {
  CanonicalVisit,
  VisitReviewReason,
} from "../../domain/canonical-visit";
import { canonicalSourceRevision } from "../../domain/source-revision";
import type {
  HealthieAppointmentRecord,
  HealthiePatientRecord,
  HealthiePolicyRecord,
} from "./healthie.client";
import { normalizeHealthieVisit } from "./healthie.mapper";
import {
  type HealthieConnectionScope,
  type HealthieMappingInput,
  type HealthieMappingResolution,
  resolveHealthieVisitMapping,
} from "./healthie-context";

export type HealthieImportPlan =
  | {
      kind: "READY";
      visit: CanonicalVisit;
      revisions: {
        policy: string;
        appointment: string;
      };
    }
  | {
      kind: "REVIEW";
      reason:
        | VisitReviewReason
        | "SOURCE_REVISION_MISSING"
        | "ELIGIBILITY_PROVIDER_UNSUPPORTED";
    };

// Internal preparation only, after scoped reads. The importer must recheck
// connection/mapping and compare local content under its write transaction.
// No credential references are included in the returned candidate.
export async function prepareHealthieImport(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  scope: HealthieConnectionScope,
  patient: HealthiePatientRecord,
  policies: readonly HealthiePolicyRecord[],
  appointment: HealthieAppointmentRecord,
  now: Date,
): Promise<HealthieImportPlan> {
  return prepareHealthieImportWithMapping(
    patient,
    policies,
    appointment,
    now,
    (input) =>
      resolveHealthieVisitMapping(
        tenant,
        actorId,
        organizationId,
        scope,
        input,
      ),
  );
}

export async function prepareHealthieImportWithMapping(
  patient: HealthiePatientRecord,
  policies: readonly HealthiePolicyRecord[],
  appointment: HealthieAppointmentRecord,
  now: Date,
  resolveMapping: (
    input: HealthieMappingInput,
  ) => Promise<HealthieMappingResolution>,
  allowStediSandbox = false,
): Promise<HealthieImportPlan> {
  const primary = policies.filter(
    (policy) => policy.sourcePriority === "primary",
  );
  const policy = primary.length === 1 ? primary[0] : undefined;
  if (
    !policy ||
    policies.some((item) => item.externalPatientId !== patient.externalId)
  ) {
    return { kind: "REVIEW", reason: "COVERAGE_UNSUPPORTED" };
  }
  if (appointment.externalPatientId !== patient.externalId) {
    return { kind: "REVIEW", reason: "APPOINTMENT_UNSUPPORTED" };
  }
  if (!policy.externalPlanId || !policy.sourcePayerId) {
    return { kind: "REVIEW", reason: "PAYER_UNMAPPED" };
  }
  const resolved = await resolveMapping({
    externalPlanId: policy.externalPlanId,
    sourcePayerId: policy.sourcePayerId,
    externalAppointmentTypeId: appointment.externalTypeId,
  });
  if (resolved.kind !== "MAPPED") return resolved;

  const visit = normalizeHealthieVisit(
    patient,
    policies,
    appointment,
    resolved.mapping,
    now,
    allowStediSandbox && resolved.eligibilityProvider === "stedi",
  );
  if (visit.kind !== "READY") return visit;
  // Default remains mock-only. The trusted sandbox caller must opt in,
  // and the source identity must already match the published synthetic fixture.
  if (
    !(
      (resolved.eligibilityProvider === "mock" &&
        visit.policy.payerId === "MOCK") ||
      (allowStediSandbox &&
        resolved.eligibilityProvider === "stedi" &&
        matchesStediSyntheticIdentity(visit.patient, visit.policy) &&
        (visit.policy.payerId !== STEDI_CIGNA_SANDBOX_FIXTURE.payerId ||
          (visit.patient.externalId === "6919459" &&
            visit.policy.externalId === "458640" &&
            visit.appointment.externalId === "4319313" &&
            visit.appointment.scheduledAt === "2024-06-17T16:00:00.000Z" &&
            visit.appointment.timeZone === "America/New_York")))
    )
  ) {
    return { kind: "REVIEW", reason: "ELIGIBILITY_PROVIDER_UNSUPPORTED" };
  }
  const policyRevision = canonicalSourceRevision(policy.sourceUpdatedAt);
  const appointmentRevision = canonicalSourceRevision(
    appointment.sourceUpdatedAt,
  );
  if (!policyRevision || !appointmentRevision) {
    return { kind: "REVIEW", reason: "SOURCE_REVISION_MISSING" };
  }
  return {
    kind: "READY",
    visit,
    revisions: { policy: policyRevision, appointment: appointmentRevision },
  };
}
