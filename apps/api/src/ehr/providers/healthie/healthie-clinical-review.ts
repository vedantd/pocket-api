import type { PoolClient } from "pg";
import { recordAudit } from "../../../audit/record-audit";
import type { TenantDatabase } from "../../../database/tenant-database";
import { canonicalSourceRevision } from "../../domain/source-revision";
import type { HealthieConnectionScope } from "./healthie-context";
import type { HealthieWriteFence } from "./healthie-operation-store";
import type { HealthieReadBatch } from "./healthie-read-check";

type Batch = Extract<HealthieReadBatch, { kind: "BATCH" }>;

async function holdPolicy(
  client: PoolClient,
  actorId: string,
  org: string,
  scope: HealthieConnectionScope,
  batch: Batch,
  policy: Batch["policies"][number],
): Promise<boolean> {
  const revision = canonicalSourceRevision(policy.sourceUpdatedAt);
  const result = await client.query<{
    id: string;
    source_review_required: boolean;
    latest: string | null;
    matches: boolean;
  }>(
    `SELECT i.id,i.source_review_required,
       (SELECT r.source_revision FROM app.ehr_source_revisions r
        WHERE r.organization_id = l.organization_id
          AND r.connection_id = l.connection_id AND r.resource_type = 'Coverage'
          AND r.external_id = l.external_id
        ORDER BY r.source_revision DESC LIMIT 1) AS latest,
       (i.member_id = $6 AND i.relationship = 'self'
        AND i.group_number IS NULL AND i.priority = 1
        AND EXISTS (
          SELECT 1 FROM app.ehr_payer_mappings m
          WHERE m.organization_id = l.organization_id AND m.connection_id = l.connection_id
            AND m.external_plan_id = $7 AND m.external_payer_id = $8
            AND m.eligibility_payer_id = i.payer_id AND m.payer_name = i.payer_name
        )) IS TRUE AS matches
     FROM app.ehr_resource_links l
     JOIN app.insurance_policies i ON i.organization_id = l.organization_id AND i.id = l.policy_id
     JOIN app.ehr_resource_links p ON p.organization_id = l.organization_id
       AND p.connection_id = l.connection_id AND p.resource_type = 'Patient'
       AND p.patient_id = i.patient_id
     WHERE l.organization_id = $1 AND l.connection_id = $2
       AND l.resource_type = 'Coverage' AND l.external_id = $3
       AND p.external_id = $4 AND i.enabled
       AND EXISTS (SELECT 1 FROM app.ehr_connection_configurations b
         WHERE b.organization_id = l.organization_id AND b.connection_id = l.connection_id
           AND b.provider = 'healthie' AND b.environment = 'sandbox'
           AND b.credential_reference = $5 AND b.external_organization_id = $9)
     FOR NO KEY UPDATE OF i`,
    [
      org,
      scope.connectionId,
      policy.externalId,
      batch.patient.externalId,
      scope.credentialReference,
      policy.memberId,
      policy.externalPlanId,
      policy.sourcePayerId,
      scope.externalOrganizationId,
    ],
  );
  const row = result.rows[0];
  if (!row) return false;
  if (row.source_review_required) return true;
  if (!revision || !row.latest || revision < row.latest) return false;
  const compatible =
    row.matches &&
    policy.sourcePriority === "primary" &&
    batch.policies.filter((item) => item.sourcePriority === "primary")
      .length === 1 &&
    policy.sourceRelationship?.toLowerCase() === "self" &&
    (policy.groupNumber === null || policy.groupNumber === "") &&
    policy.effectiveStart === null &&
    policy.effectiveEnd === null &&
    (policy.subscriberFirstName === null ||
      policy.subscriberFirstName === "" ||
      policy.subscriberFirstName === batch.patient.firstName) &&
    (policy.subscriberLastName === null ||
      policy.subscriberLastName === "" ||
      policy.subscriberLastName === batch.patient.lastName) &&
    (policy.subscriberDateOfBirth === null ||
      policy.subscriberDateOfBirth === batch.patient.dateOfBirth);
  if (compatible) return false;
  await client.query(
    `UPDATE app.insurance_policies SET source_review_required = true
     WHERE organization_id = $1 AND id = $2`,
    [org, row.id],
  );
  await recordAudit(client, {
    organizationId: org,
    actorId,
    action: "INSURANCE_SOURCE_REVIEW_REQUIRED",
    resourceId: row.id,
  });
  return true;
}

// Only complete, approved, bounded reads reach this function. Never infer
// deletion from a missing record, and do not overwrite source-owned data.
// Patient records have no source revision in this adapter; an observed
// demographic conflict or inactive patient therefore requires manual review.
export async function reviewHealthieClinicalContext(
  tenant: TenantDatabase,
  actorId: string,
  org: string,
  scope: HealthieConnectionScope,
  batch: Batch,
  fence?: HealthieWriteFence,
): Promise<boolean> {
  return tenant.run(actorId, org, "clinic:write", async (client) => {
    if (fence) await fence(client);
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      ["ehr-import:" + scope.connectionId],
    );
    let held = false;
    // Match the worker lock order: policy before patient. A scoped batch
    // contains at most 25 policies; lock deterministic external ID order.
    for (const policy of [...batch.policies].sort((a, b) =>
      a.externalId.localeCompare(b.externalId),
    )) {
      if (policy.externalPatientId !== batch.patient.externalId) {
        throw new Error("Unscoped Healthie clinical observation");
      }
      if (await holdPolicy(client, actorId, org, scope, batch, policy)) {
        held = true;
      }
    }
    const result = await client.query<{
      id: string;
      source_review_required: boolean;
      matches: boolean;
    }>(
      `SELECT p.id,p.source_review_required,
         (p.first_name = $6 AND p.last_name = $7 AND p.date_of_birth = $8::date) AS matches
       FROM app.ehr_resource_links l
       JOIN app.patients p ON p.organization_id = l.organization_id AND p.id = l.patient_id
       JOIN app.ehr_connection_configurations b
         ON b.organization_id = l.organization_id AND b.connection_id = l.connection_id
       WHERE l.organization_id = $1 AND l.connection_id = $2
         AND l.resource_type = 'Patient' AND l.external_id = $3
         AND b.provider = 'healthie' AND b.environment = 'sandbox'
         AND b.credential_reference = $4 AND b.external_organization_id = $5
       FOR NO KEY UPDATE OF p`,
      [
        org,
        scope.connectionId,
        batch.patient.externalId,
        scope.credentialReference,
        scope.externalOrganizationId,
        batch.patient.firstName,
        batch.patient.lastName,
        batch.patient.dateOfBirth,
      ],
    );
    const patient = result.rows[0];
    if (!patient) return held;
    if (patient.source_review_required) return true;
    if (patient.matches && batch.patient.active) return held;
    await client.query(
      `UPDATE app.patients SET source_review_required = true
       WHERE organization_id = $1 AND id = $2`,
      [org, patient.id],
    );
    await recordAudit(client, {
      organizationId: org,
      actorId,
      action: "PATIENT_SOURCE_REVIEW_REQUIRED",
      resourceId: patient.id,
    });
    return true;
  });
}
