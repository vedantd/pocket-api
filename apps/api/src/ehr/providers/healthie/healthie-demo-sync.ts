import { BadRequestException, ConflictException } from "@nestjs/common";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { VerificationsService } from "../../../verifications/verifications.service";
import type { TherapyService } from "../../domain/canonical-visit";
import { reviewHealthieClinicalContext } from "./healthie-clinical-review";
import {
  collectHealthieDemoCohort,
  type HealthieDemoScope,
} from "./healthie-demo-cohort";
import type { HealthieConnectionScope } from "./healthie-context";
import { importHealthieVisit } from "./healthie-import";
import {
  confirmObservedHealthieMapping,
  healthieMappingCandidates,
} from "./healthie-mapping-confirmation";
import type { HealthieWriteFence } from "./healthie-operation-store";
import type { HealthieSandboxCredentialResolver } from "./healthie-register";
import type { HealthieImportReviewReason } from "./healthie-sync";

export interface DemoMapping {
  appointmentTypeId: string;
  serviceType: TherapyService;
  timeZone: string;
}

export function readDemoMapping(env: NodeJS.ProcessEnv): DemoMapping {
  const appointmentTypeId = env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID;
  const serviceType = env.HEALTHIE_DEMO_SERVICE_TYPE;
  const timeZone = env.HEALTHIE_DEMO_TIME_ZONE;
  if (
    !appointmentTypeId ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(appointmentTypeId) ||
    (serviceType !== "PT" && serviceType !== "OT" && serviceType !== "ST") ||
    !timeZone ||
    timeZone.length > 80 ||
    !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+)$/.test(timeZone)
  ) {
    throw new Error("Explicit demo appointment mapping required");
  }
  new Intl.DateTimeFormat("en-US", { timeZone });
  return { appointmentTypeId, serviceType, timeZone };
}

type Writer = Pick<VerificationsService, "submitHealthieCoverageInTransaction">;
type ReadCohort = typeof collectHealthieDemoCohort;

const mockMembers = new Set([
  "TEST-ACTIVE",
  "TEST-INACTIVE",
  "TEST-UNKNOWN",
  "TEST-UNCERTAIN",
]);

// This is a local-only, operator-attested demo path. It uses genuine EHR
// reads and the same clinical import/queue transactions as single-fixture
// mode. Arbitrary member IDs never enter even the mock verification queue.
export async function syncHealthieDemoCohort(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  scope: HealthieConnectionScope,
  approved: HealthieDemoScope,
  mapping: DemoMapping,
  resolveCredential: HealthieSandboxCredentialResolver,
  verifications: Writer,
  fence: HealthieWriteFence,
  now: Date,
  readCohort: ReadCohort = collectHealthieDemoCohort,
) {
  await tenant.run(actorId, organizationId, "eligibility:submit", async () => {
    return;
  });
  await tenant.run(actorId, organizationId, "clinic:write", async () => {
    return;
  });
  if (approved.expectedOrganizationId !== scope.externalOrganizationId) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" } as const;
  }
  let credential: Awaited<ReturnType<HealthieSandboxCredentialResolver>>;
  try {
    credential = await resolveCredential(
      organizationId,
      scope.credentialReference,
    );
  } catch {
    return { kind: "REVIEW", reason: "CREDENTIAL_UNAVAILABLE" } as const;
  }
  if (!credential) {
    return { kind: "REVIEW", reason: "CREDENTIAL_UNAVAILABLE" } as const;
  }
  const cohort = await readCohort(credential, approved);
  if (cohort.kind !== "COHORT") return cohort;

  const total = cohort.batches.reduce(
    (sum, batch) => sum + batch.appointments.length,
    0,
  );
  let imported = 0;
  let created = 0;
  let review = 0;
  const reasons = new Map<HealthieImportReviewReason, number>();
  const markReview = (reason: HealthieImportReviewReason, count = 1) => {
    if (!count) return;
    review += count;
    reasons.set(reason, (reasons.get(reason) ?? 0) + count);
  };
  const result = (kind: "COMPLETE" | "INTERRUPTED") => ({
    kind,
    total,
    imported,
    created,
    review,
    reviewReasons: [...reasons].map(([reason, count]) => ({ reason, count })),
  });

  // Reuse the connection lease and existing source-review guards. Never
  // overwrite mappings, retry an ambiguous transaction, or infer deletion.
  const confirmed = new Set<string>();
  for (const batch of cohort.batches) {
    try {
      if (
        await reviewHealthieClinicalContext(
          tenant,
          actorId,
          organizationId,
          scope,
          batch,
          fence,
        )
      ) {
        markReview("CLINICAL_CONFLICT", batch.appointments.length);
        continue;
      }
      if (!batch.appointments.length) continue;
      const candidates = healthieMappingCandidates(batch);
      const primary = batch.policies.filter(
        (p) => p.sourcePriority === "primary",
      );
      if (
        candidates.kind !== "CANDIDATES" ||
        primary.length !== 1 ||
        !mockMembers.has(primary[0]?.memberId ?? "")
      ) {
        markReview("COVERAGE_UNSUPPORTED", batch.appointments.length);
        continue;
      }
      for (const appointment of batch.appointments) {
        if (appointment.externalTypeId !== mapping.appointmentTypeId) {
          markReview("SERVICE_UNMAPPED");
          continue;
        }
        const key = JSON.stringify(candidates.payer);
        if (!confirmed.has(key)) {
          try {
            await confirmObservedHealthieMapping(
              tenant,
              actorId,
              organizationId,
              scope,
              candidates,
              {
                ...candidates.payer,
                eligibilityProvider: "mock",
                payerId: "MOCK",
                payerName: "Synthetic payer",
                externalAppointmentTypeId: mapping.appointmentTypeId,
                serviceType: mapping.serviceType,
                timeZone: mapping.timeZone,
              },
              fence,
            );
            confirmed.add(key);
          } catch (error) {
            if (
              error instanceof ConflictException ||
              error instanceof BadRequestException
            ) {
              markReview("PAYER_UNMAPPED");
              continue;
            }
            throw error;
          }
        }
        const visit = await importHealthieVisit(
          tenant,
          actorId,
          organizationId,
          scope,
          batch.patient,
          batch.policies,
          appointment,
          now,
          verifications,
          false,
          fence,
        );
        if (visit.kind !== "IMPORTED") {
          markReview(visit.reason);
          continue;
        }
        imported++;
        if (visit.createdAppointment) created++;
      }
    } catch {
      return result("INTERRUPTED");
    }
  }
  return result("COMPLETE");
}
