import type { TenantDatabase } from "../../../database/tenant-database";
import type { VerificationsService } from "../../../verifications/verifications.service";
import { approvedHealthieFixture } from "./healthie-approved-fixture";
import type { HealthieSandboxConfig } from "./healthie.client";
import { readHealthieConnectionScope } from "./healthie-context";
import { importHealthieVisit } from "./healthie-import";
import { allowHealthieStediSandbox } from "./healthie-stedi-gate";
import {
  collectHealthieSandboxBatch,
  type HealthieBatchReaders,
} from "./healthie-read-check";
import type { HealthieSandboxCredentialResolver } from "./healthie-register";
import type { HealthieWriteFence } from "./healthie-operation-store";
import { reviewHealthieClinicalContext } from "./healthie-clinical-review";

interface SyncInput {
  connectionId: string;
  start: string;
  end: string;
}

export type HealthieImportReviewReason = Extract<
  Awaited<ReturnType<typeof importHealthieVisit>>,
  { kind: "REVIEW" }
>["reason"];

type VerificationWriter = Pick<
  VerificationsService,
  "submitHealthieCoverageInTransaction"
>;

// Internal sandbox command, not an HTTP route. The environment and resolver
// must be owned by the server. The external organization comes from the
// stored authenticated binding, never from the caller.
export async function syncHealthieSandbox(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  input: SyncInput,
  env: NodeJS.ProcessEnv,
  resolveCredential: HealthieSandboxCredentialResolver,
  verifications: VerificationWriter,
  now: Date,
  readers?: HealthieBatchReaders,
  fence?: HealthieWriteFence,
  onReview?: (reason: HealthieImportReviewReason) => void,
) {
  // Check both submission and clinical permissions before any remote I/O.
  await tenant.run(actorId, organizationId, "eligibility:submit", async () => {
    return;
  });
  const scope = await readHealthieConnectionScope(
    tenant,
    actorId,
    organizationId,
    input.connectionId,
  );
  let fixture: ReturnType<typeof approvedHealthieFixture>;
  try {
    fixture = approvedHealthieFixture(env, [
      scope.externalOrganizationId,
      env.HEALTHIE_SYNTHETIC_PATIENT_ID ?? "",
      input.start,
      input.end,
    ]);
  } catch {
    return { kind: "REVIEW", reason: "FIXTURE_NOT_APPROVED" } as const;
  }
  let credential: HealthieSandboxConfig | null;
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

  // The collector must complete every bounded page before any clinical
  // write. The importer reauthorizes and rechecks the binding and mapping.
  const batch = await collectHealthieSandboxBatch(credential, fixture, readers);
  if (batch.kind !== "BATCH") return batch;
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
    return { kind: "REVIEW", reason: "SOURCE_CLINICAL_REVIEW" } as const;
  }
  if (!batch.patient.active || batch.policies.length === 0) {
    return { kind: "REVIEW", reason: "FIXTURE_INCOMPLETE" } as const;
  }

  let imported = 0;
  let created = 0;
  let review = 0;
  for (const appointment of batch.appointments) {
    try {
      const result = await importHealthieVisit(
        tenant,
        actorId,
        organizationId,
        scope,
        batch.patient,
        batch.policies,
        appointment,
        now,
        verifications,
        allowHealthieStediSandbox(env),
        fence,
      );
      if (result.kind === "IMPORTED") {
        imported++;
        if (result.createdAppointment) created++;
      } else {
        review++;
        onReview?.(result.reason);
      }
    } catch {
      // A prior visit may have committed. Do not claim batch atomicity or
      // retry a possibly committed transaction. Exact replay is idempotent.
      return {
        kind: "INTERRUPTED",
        total: batch.appointments.length,
        imported,
        created,
        review,
      } as const;
    }
  }
  return {
    kind: "COMPLETE",
    total: batch.appointments.length,
    imported,
    created,
    review,
  } as const;
}
