import { ConflictException } from "@nestjs/common";
import { STEDI_CIGNA_SANDBOX_FIXTURE } from "../../../verifications/stedi-synthetic-fixture";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { VerificationsService } from "../../../verifications/verifications.service";
import { classifySourceRevision } from "../../domain/source-revision";
import { importCanonicalVisitInTransaction } from "../../import-normalized-visit";
import type {
  HealthieAppointmentRecord,
  HealthiePatientRecord,
  HealthiePolicyRecord,
} from "./healthie.client";
import {
  type HealthieConnectionScope,
  resolveHealthieVisitMappingInTransaction,
} from "./healthie-context";
import { prepareHealthieImportWithMapping } from "./healthie-import-plan";
import type { HealthieWriteFence } from "./healthie-operation-store";
import { reviewObservedAppointment } from "./healthie-source-review";

// Internal sandbox import. No routes, credential lookup, external traffic,
// outbound dispatch or update of existing clinical records. Optional local
// verification submission commits in the same transaction. Stedi requires
// an explicit trusted opt-in and an automatic queue writer.
export async function importHealthieVisit(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  scope: HealthieConnectionScope,
  patient: HealthiePatientRecord,
  policies: readonly HealthiePolicyRecord[],
  appointment: HealthieAppointmentRecord,
  now: Date,
  verifications?: Pick<
    VerificationsService,
    "submitHealthieCoverageInTransaction"
  >,
  allowStediSandbox = false,
  fence?: HealthieWriteFence,
) {
  try {
    return await tenant.run(
      actorId,
      organizationId,
      "clinic:write",
      async (client) => {
        if (fence) await fence(client);
        // Serialize source observations and first imports. A newer or
        // conflicting observed appointment must not leave old checks active.
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          ["ehr-import:" + scope.connectionId],
        );
        if (
          appointment.externalPatientId === patient.externalId &&
          (await reviewObservedAppointment(
            client,
            actorId,
            organizationId,
            scope,
            appointment,
          ))
        ) {
          return {
            kind: "REVIEW",
            reason: "SOURCE_APPOINTMENT_REVIEW",
          } as const;
        }
        const plan = await prepareHealthieImportWithMapping(
          patient,
          policies,
          appointment,
          now,
          (input) =>
            resolveHealthieVisitMappingInTransaction(
              client,
              organizationId,
              scope,
              input,
            ),
          allowStediSandbox && verifications !== undefined,
        );
        if (plan.kind !== "READY") return plan;
        if (
          plan.visit.policy.payerId === STEDI_CIGNA_SANDBOX_FIXTURE.payerId &&
          scope.externalOrganizationId !== "451652"
        ) {
          return {
            kind: "REVIEW",
            reason: "ELIGIBILITY_PROVIDER_UNSUPPORTED",
          } as const;
        }

        const revisions = [
          ["Coverage", plan.visit.policy.externalId, plan.revisions.policy],
          [
            "Appointment",
            plan.visit.appointment.externalId,
            plan.revisions.appointment,
          ],
        ] as const;
        for (const [type, externalId, revision] of revisions) {
          const existing = await client.query<{ latest: string | null }>(
            `SELECT (SELECT r.source_revision
                      FROM app.ehr_source_revisions r
                      WHERE r.organization_id = l.organization_id
                        AND r.connection_id = l.connection_id
                        AND r.resource_type = l.resource_type
                        AND r.external_id = l.external_id
                      ORDER BY r.source_revision DESC LIMIT 1) AS latest
             FROM app.ehr_resource_links l
             WHERE l.organization_id = $1 AND l.connection_id = $2
               AND l.resource_type = $3 AND l.external_id = $4`,
            [organizationId, scope.connectionId, type, externalId],
          );
          const row = existing.rows[0];
          if (row && row.latest === null) {
            return {
              kind: "REVIEW",
              reason: "SOURCE_HISTORY_MISSING",
            } as const;
          }
          // Only check ordering here. Content equality is established
          // independently by the locked canonical importer below.
          const decision = classifySourceRevision(
            row?.latest ?? null,
            revision,
            true,
          );
          if (decision === "STALE" || decision === "INVALID_REVISION") {
            return {
              kind: "REVIEW",
              reason: "SOURCE_REVISION_REJECTED",
            } as const;
          }
        }
        const imported = await importCanonicalVisitInTransaction(
          client,
          actorId,
          organizationId,
          scope.connectionId,
          plan.visit,
          allowStediSandbox && verifications !== undefined,
        );
        if (imported.kind !== "IMPORTED") return imported;
        for (const [type, externalId, revision] of revisions) {
          await client.query(
            `INSERT INTO app.ehr_source_revisions
              (organization_id,connection_id,resource_type,external_id,source_revision)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
            [organizationId, scope.connectionId, type, externalId, revision],
          );
        }
        if (!verifications) return imported;
        const verification =
          await verifications.submitHealthieCoverageInTransaction(
            client,
            actorId,
            organizationId,
            scope.connectionId,
            imported.appointmentId,
            allowStediSandbox,
          );
        return { ...imported, verification };
      },
    );
  } catch (error) {
    // The tenant transaction has rolled back any partial clinical writes.
    if (error instanceof ConflictException) {
      return { kind: "REVIEW", reason: "CLINICAL_CONFLICT" } as const;
    }
    throw error;
  }
}
