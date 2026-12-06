import { createHash } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { TenantDatabase } from "../../../database/tenant-database";
import { listHealthieIntakeSlots } from "./healthie.client";
import { readHealthieConnectionScope } from "./healthie-context";
import { createHealthieSandboxCredentialResolver } from "./healthie-credential";
import { captureHealthieIntake } from "./healthie-intake-capture";
import { exportHealthieIntakeBooking } from "./healthie-intake-booking";
import { prepareHealthieIntakeCoverage } from "./healthie-intake-coverage";
import type {
  IntakeBookDto,
  IntakeCaptureDto,
  IntakeWindowDto,
} from "./healthie-intake.dto";
import { allowIntakeStediSandbox } from "./healthie-intake-fixture";
import { exportHealthieIntakeSummary } from "./healthie-intake-summary";
import { HEALTHIE_LOCAL_ENV } from "./healthie-local.service";

function intakeKey(connection: string, appointment: string) {
  const hex = createHash("sha256")
    .update("healthie-intake-coverage-v1:" + connection + ":" + appointment)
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

interface IntakeStatusRow {
  patient_state: string | null;
  policy_state: string | null;
  booking_state: string | null;
  summary_state: string | null;
  verification_id: string | null;
  execution_state: string | null;
  coverage_state: string | null;
  context_current: boolean;
  appointment_revision: number;
  duration_minutes: number;
  scheduled_at: Date;
}

@Injectable()
export class HealthieIntakeService {
  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
    @Inject(HEALTHIE_LOCAL_ENV) private readonly env: NodeJS.ProcessEnv,
  ) {}

  // No provider identifiers, credentials or arbitrary payloads from clients.
  private async scope(actor: string, org: string) {
    const reference = this.env.HEALTHIE_LOCAL_CREDENTIAL_REFERENCE ?? "";
    const resolve = createHealthieSandboxCredentialResolver(this.env);
    if (
      !(await resolve(org, reference)) ||
      this.env.HEALTHIE_INTAKE_WRITE_ENABLED !== "true" ||
      this.env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED !== "true" ||
      this.env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
      (this.env.COVERAGE_PROVIDER !== "mock" &&
        !allowIntakeStediSandbox(this.env))
    ) {
      throw new ConflictException("Synthetic intake is unavailable");
    }
    const connection = await this.tenant.run(
      actor,
      org,
      "clinic:write",
      async (c) => {
        const result = await c.query<{ connection_id: string }>(
          `SELECT connection_id FROM app.ehr_connection_configurations
           WHERE organization_id = $1 AND provider = 'healthie'
             AND environment = 'sandbox' AND credential_reference = $2
             AND external_organization_id = $3`,
          [org, reference, this.env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ?? ""],
        );
        return result.rows[0]?.connection_id;
      },
    );
    if (!connection) throw new NotFoundException();
    const scope = await readHealthieConnectionScope(
      this.tenant,
      actor,
      org,
      connection,
    );
    const credential = await createHealthieSandboxCredentialResolver(this.env)(
      org,
      scope.credentialReference,
    );
    if (
      !credential ||
      this.env.HEALTHIE_INTAKE_WRITE_ENABLED !== "true" ||
      this.env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED !== "true" ||
      this.env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
      (this.env.COVERAGE_PROVIDER !== "mock" &&
        !allowIntakeStediSandbox(this.env))
    ) {
      throw new ConflictException("Synthetic intake is unavailable");
    }
    return scope;
  }

  async readiness(actor: string, org: string) {
    // Avoid querying with an empty UUID when configuration is disabled.
    if (
      this.env.HEALTHIE_INTAKE_WRITE_ENABLED !== "true" ||
      !this.env.HEALTHIE_LOCAL_CREDENTIAL_REFERENCE ||
      this.env.HEALTHIE_LOCAL_ORGANIZATION_ID !== org ||
      (this.env.COVERAGE_PROVIDER !== "mock" &&
        !allowIntakeStediSandbox(this.env))
    ) {
      return { kind: "UNAVAILABLE" } as const;
    }
    try {
      await this.scope(actor, org);
      return {
        kind: "READY",
        mode: allowIntakeStediSandbox(this.env)
          ? "STEDI_SANDBOX"
          : "SYNTHETIC_MOCK",
        summaryEnabled: this.env.HEALTHIE_INTAKE_SUMMARY_ENABLED === "true",
      } as const;
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        return { kind: "UNAVAILABLE" } as const;
      }
      throw error;
    }
  }

  async slots(actor: string, org: string, window: IntakeWindowDto) {
    await this.scope(actor, org);
    const result = await listHealthieIntakeSlots(
      this.env,
      window.start,
      window.end,
    );
    await this.scope(actor, org);
    return result;
  }

  async capture(actor: string, org: string, input: IntakeCaptureDto) {
    const scope = await this.scope(actor, org);
    return captureHealthieIntake(
      this.tenant,
      actor,
      org,
      scope,
      input,
      allowIntakeStediSandbox(this.env),
    );
  }

  async prepare(actor: string, org: string, appointmentId: string) {
    const scope = await this.scope(actor, org);
    // Only captured planned visits are exposed to the intake HTTP workflow.
    await this.status(actor, org, appointmentId);
    const stedi = allowIntakeStediSandbox(this.env);
    // Resolve exactly one approved plan from persisted tenant mappings.
    const plan = await this.tenant.run(
      actor,
      org,
      "eligibility:submit",
      async (c) => {
        const result = await c.query<{ external_plan_id: string }>(
          `SELECT DISTINCT external_plan_id FROM app.ehr_payer_mappings
           WHERE organization_id = $1 AND connection_id = $2
             AND eligibility_provider = $4 AND eligibility_payer_id = $5
             AND external_plan_id = ANY($3::text[])
           LIMIT 2`,
          [
            org,
            scope.connectionId,
            stedi
              ? [this.env.HEALTHIE_INTAKE_STEDI_PLAN_ID ?? ""]
              : [
                  this.env.HEALTHIE_DEMO_SEED_PLAN_A ?? "",
                  this.env.HEALTHIE_DEMO_SEED_PLAN_B ?? "",
                ],
            stedi ? "stedi" : "mock",
            stedi ? "87726" : "MOCK",
          ],
        );
        if (result.rows.length !== 1) {
          throw new ConflictException("Intake plan requires review");
        }
        return result.rows[0]?.external_plan_id;
      },
    );
    if (!plan) throw new ConflictException("Intake plan requires review");
    return prepareHealthieIntakeCoverage(
      this.tenant,
      actor,
      org,
      scope.connectionId,
      appointmentId,
      plan,
      this.env,
    );
  }

  async status(actor: string, org: string, appointmentId: string) {
    const scope = await this.scope(actor, org);
    return this.tenant.run(actor, org, "clinic:read", async (c) => {
      const result = await c.query<IntakeStatusRow>(
        `SELECT d.state AS patient_state,k.state AS policy_state,
                b.state AS booking_state,s.state AS summary_state,
                v.id AS verification_id,v.execution_state,v.coverage_state,
                a.revision AS appointment_revision,c.duration_minutes,a.scheduled_at,
                (a.status = 'scheduled' AND a.revision = v.appointment_revision
                 AND a.policy_id = v.policy_id AND a.patient_id = v.patient_id
                 AND p.revision = v.patient_revision AND i.enabled
                 AND NOT p.source_review_required AND NOT i.source_review_required
                 AND d.patient_revision = p.revision AND k.policy_id = i.id
                 AND (b.operation_id IS NULL OR
                   (b.appointment_id = a.id AND b.appointment_revision = a.revision))) IS TRUE
                   AS context_current
         FROM app.appointments a
         JOIN app.ehr_intake_captures c
           ON c.organization_id = a.organization_id AND c.appointment_id = a.id
           AND c.connection_id = $2 AND c.policy_id = a.policy_id
         JOIN app.patients p ON p.organization_id = a.organization_id AND p.id = a.patient_id
         JOIN app.insurance_policies i ON i.organization_id = a.organization_id AND i.id = a.policy_id
         LEFT JOIN app.ehr_intake_patient_dispatches d
           ON d.organization_id = a.organization_id AND d.connection_id = $2
           AND d.patient_id = a.patient_id
         LEFT JOIN app.ehr_intake_policy_dispatches k
           ON k.organization_id = a.organization_id AND k.connection_id = $2
           AND k.patient_id = a.patient_id AND k.policy_id = a.policy_id
         LEFT JOIN app.ehr_intake_booking_dispatches b
           ON b.organization_id = a.organization_id AND b.connection_id = $2
           AND b.patient_id = a.patient_id AND b.appointment_id = a.id
         LEFT JOIN app.verifications v
           ON v.organization_id = a.organization_id AND v.appointment_id = a.id
           AND v.idempotency_key = $4
         LEFT JOIN app.ehr_intake_summary_dispatches s
           ON s.organization_id = a.organization_id AND s.connection_id = $2
           AND s.patient_id = a.patient_id AND s.verification_id = v.id
         WHERE a.organization_id = $1 AND a.id = $3
           AND ((NOT $5::boolean AND p.last_name = 'Demo' AND i.payer_id = 'MOCK')
             OR ($5::boolean AND p.first_name = 'Jane' AND p.last_name = 'Doe'
                 AND p.date_of_birth = DATE '1971-01-01' AND i.payer_id = '87726'
                 AND i.member_id = 'UHC123456'))`,
        [
          org,
          scope.connectionId,
          appointmentId,
          intakeKey(scope.connectionId, appointmentId),
          allowIntakeStediSandbox(this.env),
        ],
      );
      const row = result.rows[0];
      if (!row) throw new NotFoundException();
      return {
        patient: row.patient_state ?? "NOT_STARTED",
        policy: row.policy_state ?? "NOT_STARTED",
        booking: row.booking_state ?? "NOT_STARTED",
        summary: row.summary_state ?? "NOT_STARTED",
        contextCurrent: row.context_current,
        appointmentRevision: row.appointment_revision,
        durationMinutes: row.duration_minutes,
        startsAt: row.scheduled_at.toISOString(),
        verification: row.verification_id
          ? {
              id: row.verification_id,
              executionState: row.execution_state,
              coverageState: row.coverage_state,
            }
          : null,
      };
    });
  }

  async book(actor: string, org: string, input: IntakeBookDto) {
    const scope = await this.scope(actor, org);
    const status = await this.status(actor, org, input.appointmentId);
    if (
      input.confirmedByStaff !== true ||
      !status.contextCurrent ||
      status.appointmentRevision !== input.revision ||
      status.durationMinutes !== input.durationMinutes ||
      status.startsAt !== new Date(input.startsAt).toISOString() ||
      status.verification?.id !== input.verificationId ||
      status.verification.executionState !== "COMPLETED"
    ) {
      throw new ConflictException("Review eligibility before booking");
    }
    return exportHealthieIntakeBooking(
      this.tenant,
      actor,
      org,
      scope.connectionId,
      input,
      this.env,
    );
  }

  async summary(actor: string, org: string, verificationId: string) {
    const scope = await this.scope(actor, org);
    return exportHealthieIntakeSummary(
      this.tenant,
      actor,
      org,
      scope.connectionId,
      verificationId,
      this.env,
    );
  }
}
