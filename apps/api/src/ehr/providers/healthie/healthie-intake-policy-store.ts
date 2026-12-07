import { ConflictException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { HealthieIntakePolicyInput } from "./healthie.client";
import type { HealthieConnectionScope } from "./healthie-context";

interface ContextRow {
  patient_operation_id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  external_patient_id: string;
  member_id: string;
}

interface ReservationRow {
  operation_id: string;
  policy_id: string;
  external_plan_id: string;
  external_patient_id: string;
  member_id: string;
  state: "RESERVED" | "NEEDS_RECONCILIATION" | "CONFIRMED";
  external_policy_id: string | null;
}

type Reservation =
  | { kind: "LINKED"; externalPolicyId: string }
  | {
      kind: "DISPATCH" | "RECONCILE";
      operationId: string;
      input: HealthieIntakePolicyInput;
    };

export class HealthieIntakePolicyStore {
  constructor(
    private readonly tenant: TenantDatabase,
    private readonly stedi = false,
  ) {}

  private async lockScope(
    c: PoolClient,
    org: string,
    scope: HealthieConnectionScope,
  ) {
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      "ehr-import:" + scope.connectionId,
    ]);
    const result = await c.query(
      `SELECT connection_id FROM app.ehr_connection_configurations
       WHERE organization_id = $1 AND connection_id = $2
         AND external_organization_id = $3 AND credential_reference = $4
         AND provider = 'healthie' AND environment = 'sandbox'`,
      [
        org,
        scope.connectionId,
        scope.externalOrganizationId,
        scope.credentialReference,
      ],
    );
    if (result.rowCount !== 1) throw new NotFoundException();
  }

  private async context(
    c: PoolClient,
    org: string,
    connection: string,
    patientId: string,
    policyId: string,
    plan: string,
  ): Promise<ContextRow> {
    // Local policy must be enabled and mapped to the selected Healthie plan.
    // Imported patients cannot enter this new-patient-only workflow.
    const result = await c.query<ContextRow>(
      `SELECT d.operation_id AS patient_operation_id,d.first_name,d.last_name,
              to_char(d.date_of_birth,'YYYY-MM-DD') AS date_of_birth,
              d.external_patient_id,i.member_id
       FROM app.insurance_policies i
       JOIN app.patients p
         ON p.organization_id = i.organization_id AND p.id = i.patient_id
       JOIN app.ehr_intake_patient_dispatches d
         ON d.organization_id = p.organization_id AND d.patient_id = p.id
         AND d.connection_id = $2 AND d.state = 'CONFIRMED'
       JOIN app.ehr_resource_links l
         ON l.organization_id = p.organization_id AND l.connection_id = $2
         AND l.patient_id = p.id AND l.external_id = d.external_patient_id
         AND l.resource_type = 'Patient'
       WHERE i.organization_id = $1 AND i.patient_id = $3 AND i.id = $4
         AND i.enabled AND NOT i.source_review_required
         AND i.priority = 1 AND i.relationship = 'self'
         AND i.group_number IS NULL
         AND (
           (NOT $6::boolean AND i.payer_id = 'MOCK' AND d.last_name = 'Demo'
             AND i.member_id IN ('TEST-ACTIVE','TEST-INACTIVE','TEST-UNKNOWN','TEST-UNCERTAIN'))
           OR ($6::boolean AND i.payer_id = '87726' AND i.member_id = 'UHC123456'
             AND d.first_name = 'Jane' AND d.last_name = 'Doe'
             AND d.date_of_birth = DATE '1971-01-01')
         )
         AND p.revision = d.patient_revision AND NOT p.source_review_required
         AND EXISTS (
           SELECT 1 FROM app.ehr_payer_mappings m
           WHERE m.organization_id = $1 AND m.connection_id = $2
             AND m.external_plan_id = $5 AND m.eligibility_provider = CASE WHEN $6::boolean THEN 'stedi' ELSE 'mock' END
             AND m.eligibility_payer_id = i.payer_id
         )
       FOR SHARE OF i,p,d`,
      [org, connection, patientId, policyId, plan, this.stedi],
    );
    const row = result.rows[0];
    if (!row) throw new ConflictException("Intake policy requires review");
    return row;
  }

  async reserve(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    patientId: string,
    policyId: string,
    plan: string,
  ): Promise<Reservation> {
    return this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      const ctx = await this.context(
        c,
        org,
        scope.connectionId,
        patientId,
        policyId,
        plan,
      );
      const existing = await c.query<ReservationRow>(
        `SELECT operation_id,policy_id,external_plan_id,external_patient_id,
                member_id,state,external_policy_id
         FROM app.ehr_intake_policy_dispatches
         WHERE organization_id = $1 AND connection_id = $2 AND patient_id = $3
         FOR UPDATE`,
        [org, scope.connectionId, patientId],
      );
      const prior = existing.rows[0];
      const link = await c.query<{ external_id: string }>(
        `SELECT external_id FROM app.ehr_resource_links
         WHERE organization_id = $1 AND connection_id = $2
           AND policy_id = $3 AND resource_type = 'Coverage'`,
        [org, scope.connectionId, policyId],
      );
      if (prior) {
        if (
          prior.policy_id !== policyId ||
          prior.external_plan_id !== plan ||
          prior.external_patient_id !== ctx.external_patient_id ||
          prior.member_id !== ctx.member_id
        ) {
          throw new ConflictException("Intake policy selection changed");
        }
        if (prior.state === "CONFIRMED") {
          if (
            !prior.external_policy_id ||
            prior.external_policy_id !== link.rows[0]?.external_id
          ) {
            throw new ConflictException("Intake policy link requires review");
          }
          return { kind: "LINKED", externalPolicyId: prior.external_policy_id };
        }
      } else if (link.rows[0]) {
        // Do not silently adopt a policy that was not exported by this intake.
        throw new ConflictException("Existing policy link requires review");
      }
      const input: HealthieIntakePolicyInput = {
        patient: {
          operationId: ctx.patient_operation_id,
          firstName: ctx.first_name,
          ...(ctx.last_name === "Demo" ? {} : { lastName: ctx.last_name }),
          dateOfBirth: ctx.date_of_birth,
        },
        externalPatientId: ctx.external_patient_id,
        externalPlanId: plan,
        memberId: ctx.member_id,
      };
      if (prior) {
        return { kind: "RECONCILE", operationId: prior.operation_id, input };
      }
      const inserted = await c.query<{ operation_id: string }>(
        `INSERT INTO app.ehr_intake_policy_dispatches
           (organization_id,connection_id,patient_id,policy_id,actor_id,
            external_plan_id,external_patient_id,member_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING operation_id`,
        [
          org,
          scope.connectionId,
          patientId,
          policyId,
          actor,
          plan,
          ctx.external_patient_id,
          ctx.member_id,
        ],
      );
      const row = inserted.rows[0];
      if (!row) throw new Error("Policy reservation not persisted");
      return { kind: "DISPATCH", operationId: row.operation_id, input };
    });
  }

  async markReview(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    operationId: string,
  ) {
    await this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      await c.query(
        `UPDATE app.ehr_intake_policy_dispatches
         SET state = 'NEEDS_RECONCILIATION'
         WHERE organization_id = $1 AND connection_id = $2
           AND operation_id = $3 AND state = 'RESERVED'`,
        [org, scope.connectionId, operationId],
      );
    });
  }

  async confirm(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    operationId: string,
    externalPolicyId: string,
  ): Promise<boolean> {
    if (!/^[A-Za-z0-9.-]{1,64}$/.test(externalPolicyId)) return false;
    return this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      const result = await c.query<ReservationRow & { patient_id: string }>(
        `SELECT patient_id,operation_id,policy_id,external_plan_id,
                external_patient_id,member_id,state,external_policy_id
         FROM app.ehr_intake_policy_dispatches
         WHERE organization_id = $1 AND connection_id = $2 AND operation_id = $3
         FOR UPDATE`,
        [org, scope.connectionId, operationId],
      );
      const row = result.rows[0];
      if (!row) throw new NotFoundException();
      if (row.state === "CONFIRMED") {
        return row.external_policy_id === externalPolicyId;
      }
      const ctx = await this.context(
        c,
        org,
        scope.connectionId,
        row.patient_id,
        row.policy_id,
        row.external_plan_id,
      );
      if (
        ctx.external_patient_id !== row.external_patient_id ||
        ctx.member_id !== row.member_id
      ) {
        return false;
      }
      await c.query(
        `INSERT INTO app.ehr_resource_links
           (organization_id,connection_id,resource_type,external_id,policy_id)
         VALUES ($1,$2,'Coverage',$3,$4) ON CONFLICT DO NOTHING`,
        [org, scope.connectionId, externalPolicyId, row.policy_id],
      );
      const link = await c.query(
        `SELECT external_id FROM app.ehr_resource_links
         WHERE organization_id = $1 AND connection_id = $2
           AND resource_type = 'Coverage' AND external_id = $3 AND policy_id = $4`,
        [org, scope.connectionId, externalPolicyId, row.policy_id],
      );
      if (link.rowCount !== 1) return false;
      await c.query(
        `UPDATE app.ehr_intake_policy_dispatches
         SET state = 'CONFIRMED',external_policy_id = $4,
             confirmed_at = clock_timestamp()
         WHERE organization_id = $1 AND connection_id = $2 AND operation_id = $3`,
        [org, scope.connectionId, operationId, externalPolicyId],
      );
      return true;
    });
  }
}
