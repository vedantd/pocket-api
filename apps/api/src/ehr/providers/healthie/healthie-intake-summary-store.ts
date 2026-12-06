import { createHash } from "node:crypto";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { HealthieIntakeSummaryInput } from "./healthie.client";
import type { HealthieConnectionScope } from "./healthie-context";

interface SummaryRow {
  patient_id: string;
  appointment_id: string;
  external_appointment_id: string;
  booking_operation_id: string;
  scheduled_at: Date;
  duration_minutes: number;
  patient_operation_id: string;
  first_name: string;
  last_name: string;
  provider: "MOCK" | "STEDI";
  effective_date: string | null;
  termination_date: string | null;
  date_of_birth: string;
  external_patient_id: string;
  external_plan_id: string;
  member_id: string;
  external_policy_id: string;
  service_date: string;
  coverage_state: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  recorded_at: Date;
  idempotency_key: string;
}

interface DispatchRow {
  verification_id: string;
  state: "RESERVED" | "NEEDS_RECONCILIATION" | "CONFIRMED";
  external_document_id: string | null;
}

type Reservation =
  | { kind: "LINKED"; externalDocumentId: string }
  | { kind: "DISPATCH" | "RECONCILE"; input: HealthieIntakeSummaryInput };

function intakeKey(connectionId: string, appointmentId: string): string {
  const hex = createHash("sha256")
    .update("healthie-intake-coverage-v1:" + connectionId + ":" + appointmentId)
    .digest("hex");
  return (
    hex.slice(0, 8) +
    "-" +
    hex.slice(8, 12) +
    "-8" +
    hex.slice(13, 16) +
    "-a" +
    hex.slice(17, 20) +
    "-" +
    hex.slice(20, 32)
  );
}

export class HealthieIntakeSummaryStore {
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
    connectionId: string,
    verificationId: string,
    typeId: string,
  ): Promise<SummaryRow> {
    const result = await c.query<SummaryRow>(
      `SELECT v.patient_id,v.appointment_id,v.idempotency_key,
              to_char(v.service_date,'YYYY-MM-DD') AS service_date,
              v.coverage_state,e.recorded_at,e.provider,
              to_char(e.effective_date,'YYYY-MM-DD') AS effective_date,
              to_char(e.termination_date,'YYYY-MM-DD') AS termination_date,
              b.external_appointment_id,b.operation_id AS booking_operation_id,
              b.scheduled_at,b.duration_minutes,
              d.operation_id AS patient_operation_id,d.first_name,d.last_name,
              to_char(d.date_of_birth,'YYYY-MM-DD') AS date_of_birth,
              d.external_patient_id,k.external_plan_id,k.member_id,
              k.external_policy_id
       FROM app.verifications v
       JOIN app.verification_coverage_evidence e
         ON e.organization_id = v.organization_id AND e.verification_id = v.id
       JOIN app.appointments a
         ON a.organization_id = v.organization_id AND a.id = v.appointment_id
         AND a.patient_id = v.patient_id AND a.policy_id = v.policy_id
       JOIN app.insurance_policies i
         ON i.organization_id = v.organization_id AND i.id = v.policy_id
         AND i.patient_id = v.patient_id
       JOIN app.patients p
         ON p.organization_id = v.organization_id AND p.id = v.patient_id
       JOIN app.ehr_intake_patient_dispatches d
         ON d.organization_id = v.organization_id AND d.connection_id = $2
         AND d.patient_id = v.patient_id AND d.state = 'CONFIRMED'
       JOIN app.ehr_intake_policy_dispatches k
         ON k.organization_id = v.organization_id AND k.connection_id = $2
         AND k.patient_id = v.patient_id AND k.policy_id = v.policy_id
         AND k.state = 'CONFIRMED'
         AND k.external_patient_id = d.external_patient_id
       JOIN app.ehr_intake_booking_dispatches b
         ON b.organization_id = v.organization_id AND b.connection_id = $2
         AND b.patient_id = v.patient_id AND b.appointment_id = v.appointment_id
         AND b.state = 'CONFIRMED'
       JOIN app.ehr_resource_links pl
         ON pl.organization_id = v.organization_id AND pl.connection_id = $2
         AND pl.resource_type = 'Patient' AND pl.patient_id = v.patient_id
         AND pl.external_id = d.external_patient_id
       JOIN app.ehr_resource_links cl
         ON cl.organization_id = v.organization_id AND cl.connection_id = $2
         AND cl.resource_type = 'Coverage' AND cl.policy_id = v.policy_id
         AND cl.external_id = k.external_policy_id
       JOIN app.ehr_resource_links al
         ON al.organization_id = v.organization_id AND al.connection_id = $2
         AND al.resource_type = 'Appointment' AND al.appointment_id = v.appointment_id
         AND al.external_id = b.external_appointment_id
       WHERE v.organization_id = $1 AND v.id = $3
         AND v.kind = 'COVERAGE' AND v.parent_id IS NULL
         AND v.execution_state = 'COMPLETED'
         AND e.provider = CASE WHEN $5::boolean THEN 'STEDI' ELSE 'MOCK' END
         AND v.coverage_state IN ('ACTIVE','INACTIVE','UNKNOWN')
         AND a.status = 'scheduled' AND a.revision = v.appointment_revision
         AND a.revision = b.appointment_revision AND a.scheduled_at = b.scheduled_at
         AND a.service_date = v.service_date AND a.service_type = v.service_type
         AND b.external_type_id = $4
         AND p.revision = v.patient_revision AND p.revision = d.patient_revision
         AND NOT p.source_review_required AND i.enabled
         AND NOT i.source_review_required AND i.group_number IS NULL
         AND ((NOT $5::boolean AND i.payer_id = 'MOCK' AND d.last_name = 'Demo')
           OR ($5::boolean AND i.payer_id = '87726' AND i.member_id = 'UHC123456'
             AND d.first_name = 'Jane' AND d.last_name = 'Doe' AND d.date_of_birth = DATE '1971-01-01'
             AND e.provider_reference IS NOT NULL))
         AND i.member_id = k.member_id
       FOR SHARE OF a,i,p,d,k,b`,
      [org, connectionId, verificationId, typeId, this.stedi],
    );
    const row = result.rows[0];
    if (
      !row ||
      row.idempotency_key !== intakeKey(connectionId, row.appointment_id)
    ) {
      throw new ConflictException("Summary evidence requires review");
    }
    return row;
  }

  async reserve(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    verificationId: string,
    typeId: string,
  ): Promise<Reservation> {
    return this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      const ctx = await this.context(
        c,
        org,
        scope.connectionId,
        verificationId,
        typeId,
      );
      const existing = await c.query<DispatchRow>(
        `SELECT verification_id,state,external_document_id
         FROM app.ehr_intake_summary_dispatches
         WHERE organization_id = $1 AND connection_id = $2 AND patient_id = $3
         FOR UPDATE`,
        [org, scope.connectionId, ctx.patient_id],
      );
      const prior = existing.rows[0];
      if (prior && prior.verification_id !== verificationId) {
        throw new ConflictException("Summary selection changed");
      }
      if (prior?.state === "CONFIRMED") {
        if (!prior.external_document_id) {
          throw new ConflictException("Summary requires review");
        }
        return {
          kind: "LINKED",
          externalDocumentId: prior.external_document_id,
        };
      }
      if (!prior) {
        await c.query(
          `INSERT INTO app.ehr_intake_summary_dispatches
             (organization_id,connection_id,patient_id,verification_id,actor_id)
           VALUES ($1,$2,$3,$4,$5)`,
          [org, scope.connectionId, ctx.patient_id, verificationId, actor],
        );
      }
      return {
        kind: prior ? "RECONCILE" : "DISPATCH",
        input: {
          booking: {
            operationId: ctx.booking_operation_id,
            policy: {
              patient: {
                operationId: ctx.patient_operation_id,
                firstName: ctx.first_name,
                ...(ctx.last_name === "Demo"
                  ? {}
                  : { lastName: ctx.last_name }),
                dateOfBirth: ctx.date_of_birth,
              },
              externalPatientId: ctx.external_patient_id,
              externalPlanId: ctx.external_plan_id,
              memberId: ctx.member_id,
            },
            externalPolicyId: ctx.external_policy_id,
            startsAt: ctx.scheduled_at.toISOString(),
            durationMinutes: ctx.duration_minutes,
          },
          externalAppointmentId: ctx.external_appointment_id,
          verificationId,
          serviceDate: ctx.service_date,
          coverageState: ctx.coverage_state,
          recordedAt: ctx.recorded_at.toISOString(),
          ...(this.stedi
            ? {
                provider: "STEDI" as const,
                effectiveDate: ctx.effective_date,
                terminationDate: ctx.termination_date,
              }
            : {}),
        },
      };
    });
  }

  async markReview(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    verificationId: string,
  ) {
    await this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      await c.query(
        `UPDATE app.ehr_intake_summary_dispatches
         SET state = 'NEEDS_RECONCILIATION'
         WHERE organization_id = $1 AND connection_id = $2
           AND verification_id = $3 AND state = 'RESERVED'`,
        [org, scope.connectionId, verificationId],
      );
    });
  }

  async confirm(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    verificationId: string,
    typeId: string,
    externalDocumentId: string,
  ): Promise<boolean> {
    if (!/^[A-Za-z0-9.-]{1,64}$/.test(externalDocumentId)) return false;
    return this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      const ctx = await this.context(
        c,
        org,
        scope.connectionId,
        verificationId,
        typeId,
      );
      const existing = await c.query<DispatchRow>(
        `SELECT verification_id,state,external_document_id
         FROM app.ehr_intake_summary_dispatches
         WHERE organization_id = $1 AND connection_id = $2 AND patient_id = $3
         FOR UPDATE`,
        [org, scope.connectionId, ctx.patient_id],
      );
      const prior = existing.rows[0];
      if (!prior || prior.verification_id !== verificationId) return false;
      if (prior.state === "CONFIRMED") {
        return prior.external_document_id === externalDocumentId;
      }
      const result = await c.query(
        `UPDATE app.ehr_intake_summary_dispatches
         SET state = 'CONFIRMED',external_document_id = $4,
             confirmed_at = clock_timestamp()
         WHERE organization_id = $1 AND connection_id = $2
           AND verification_id = $3`,
        [org, scope.connectionId, verificationId, externalDocumentId],
      );
      return result.rowCount === 1;
    });
  }
}
