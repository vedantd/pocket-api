import { ConflictException } from "@nestjs/common";
import type { TenantDatabase } from "../../../database/tenant-database";
import { VerificationsService } from "../../../verifications/verifications.service";
import { allowIntakeStediSandbox } from "./healthie-intake-fixture";
import { exportHealthieIntakePatientAndPolicy } from "./healthie-intake-policy";

// Internal synthetic command. The local appointment is the proposed visit,
// not proof of a remote booking. A staff booking decision remains separate.
export async function prepareHealthieIntakeCoverage(
  tenant: TenantDatabase,
  actor: string,
  org: string,
  connectionId: string,
  appointmentId: string,
  plan: string,
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
) {
  const stedi = allowIntakeStediSandbox(env);
  if (env.COVERAGE_PROVIDER !== "mock" && !stedi) {
    return {
      kind: "REVIEW",
      stage: "COVERAGE",
      reason: "SANDBOX_PROVIDER_REQUIRED",
    } as const;
  }
  if (stedi && plan !== env.HEALTHIE_INTAKE_STEDI_PLAN_ID) {
    return {
      kind: "REVIEW",
      stage: "COVERAGE",
      reason: "PLAN_UNCONFIRMED",
    } as const;
  }
  const context = await tenant.run(
    actor,
    org,
    "eligibility:submit",
    async (c) => {
      const result = await c.query<{ patient_id: string; policy_id: string }>(
        `SELECT a.patient_id,a.policy_id
         FROM app.appointments a
         JOIN app.patients p ON p.organization_id = a.organization_id
           AND p.id = a.patient_id
         JOIN app.insurance_policies i ON i.organization_id = a.organization_id
           AND i.id = a.policy_id AND i.patient_id = a.patient_id
         WHERE a.organization_id = $1 AND a.id = $2
           AND a.status = 'scheduled' AND a.revision = 1
           AND a.service_type = 'PT' AND a.time_zone = 'America/New_York'
           AND p.revision = 1 AND NOT p.source_review_required
           AND i.enabled AND NOT i.source_review_required
           AND i.relationship = 'self' AND i.priority = 1 AND i.group_number IS NULL
           AND (
             (NOT $5::boolean AND p.last_name = 'Demo' AND i.payer_id = 'MOCK'
               AND i.member_id IN ('TEST-ACTIVE','TEST-INACTIVE','TEST-UNKNOWN','TEST-UNCERTAIN'))
             OR ($5::boolean AND p.first_name = 'Jane' AND p.last_name = 'Doe'
               AND p.date_of_birth = DATE '1971-01-01' AND i.payer_id = '87726'
               AND i.member_id = 'UHC123456'
               AND EXISTS (SELECT 1 FROM app.organizations o
                 WHERE o.id = a.organization_id AND o.npi = '1999999984'))
           )
           AND EXISTS (
             SELECT 1 FROM app.ehr_payer_mappings m
             WHERE m.organization_id = $1 AND m.connection_id = $3
               AND m.external_plan_id = $4 AND m.eligibility_provider = CASE WHEN $5::boolean THEN 'stedi' ELSE 'mock' END
               AND m.eligibility_payer_id = i.payer_id
           )`,
        [org, appointmentId, connectionId, plan, stedi],
      );
      const row = result.rows[0];
      if (!row) throw new ConflictException("Intake context requires review");
      return row;
    },
  );
  const exported = await exportHealthieIntakePatientAndPolicy(
    tenant,
    actor,
    org,
    connectionId,
    context.patient_id,
    context.policy_id,
    plan,
    env,
    transport,
  );
  if (exported.kind !== "LINKED") return exported;

  // Recheck clinical context in the actual queue transaction. A stable
  // server-only key deduplicates submissions even across staff accounts.
  const service = new VerificationsService(tenant);
  const check = await tenant.run(actor, org, "eligibility:submit", (c) =>
    service.submitHealthieIntakeCoverageInTransaction(
      c,
      actor,
      org,
      connectionId,
      appointmentId,
      stedi,
    ),
  );
  return {
    kind: "COVERAGE_SUBMITTED",
    verificationId: check.id,
    executionState: check.executionState,
    coverageState: check.coverageState,
  } as const;
}
