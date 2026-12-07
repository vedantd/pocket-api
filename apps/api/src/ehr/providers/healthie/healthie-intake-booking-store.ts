import { createHash } from "node:crypto";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { HealthieIntakeBookingInput } from "./healthie.client";
import type { HealthieConnectionScope } from "./healthie-context";

interface BookingContext {
  patient_id: string;
  revision: number;
  scheduled_at: Date;
  patient_operation_id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  external_patient_id: string;
  external_plan_id: string;
  member_id: string;
  external_policy_id: string;
}

interface BookingRow {
  patient_id: string;
  appointment_id: string;
  operation_id: string;
  appointment_revision: number;
  external_type_id: string;
  scheduled_at: Date;
  duration_minutes: number;
  state: "RESERVED" | "NEEDS_RECONCILIATION" | "CONFIRMED";
  external_appointment_id: string | null;
}

type Reservation =
  | { kind: "LINKED"; externalAppointmentId: string }
  | { kind: "DISPATCH" | "RECONCILE"; input: HealthieIntakeBookingInput };

const fields =
  "patient_id,appointment_id,operation_id,appointment_revision,external_type_id,scheduled_at,duration_minutes,state,external_appointment_id";

export class HealthieIntakeBookingStore {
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
    appointmentId: string,
    type: string,
  ): Promise<BookingContext> {
    const result = await c.query<BookingContext>(
      `SELECT a.patient_id,a.revision,a.scheduled_at,
              d.operation_id AS patient_operation_id,d.first_name,d.last_name,
              to_char(d.date_of_birth,'YYYY-MM-DD') AS date_of_birth,
              d.external_patient_id,k.external_plan_id,k.member_id,
              k.external_policy_id
       FROM app.appointments a
       JOIN app.insurance_policies i
         ON i.organization_id = a.organization_id AND i.id = a.policy_id
         AND i.patient_id = a.patient_id
       JOIN app.patients p
         ON p.organization_id = a.organization_id AND p.id = a.patient_id
       JOIN app.ehr_intake_patient_dispatches d
         ON d.organization_id = a.organization_id AND d.patient_id = a.patient_id
         AND d.connection_id = $2 AND d.state = 'CONFIRMED'
       JOIN app.ehr_intake_policy_dispatches k
         ON k.organization_id = a.organization_id AND k.patient_id = a.patient_id
         AND k.connection_id = $2 AND k.policy_id = a.policy_id
         AND k.state = 'CONFIRMED'
         AND k.external_patient_id = d.external_patient_id
       JOIN app.ehr_resource_links pl
         ON pl.organization_id = a.organization_id AND pl.connection_id = $2
         AND pl.resource_type = 'Patient' AND pl.patient_id = a.patient_id
         AND pl.external_id = d.external_patient_id
       JOIN app.ehr_resource_links cl
         ON cl.organization_id = a.organization_id AND cl.connection_id = $2
         AND cl.resource_type = 'Coverage' AND cl.policy_id = a.policy_id
         AND cl.external_id = k.external_policy_id
       WHERE a.organization_id = $1 AND a.id = $3
         AND a.status = 'scheduled' AND a.service_type = 'PT'
         AND a.time_zone = 'America/New_York'
         AND i.enabled AND NOT i.source_review_required
         AND i.member_id = k.member_id AND i.group_number IS NULL
         AND ((NOT $5::boolean AND i.payer_id = 'MOCK' AND d.last_name = 'Demo')
           OR ($5::boolean AND i.payer_id = '87726' AND i.member_id = 'UHC123456'
             AND d.first_name = 'Jane' AND d.last_name = 'Doe' AND d.date_of_birth = DATE '1971-01-01'))
         AND i.priority = 1 AND i.relationship = 'self'
         AND p.revision = d.patient_revision AND NOT p.source_review_required
         AND EXISTS (
           SELECT 1 FROM app.ehr_service_mappings m
           WHERE m.organization_id = $1 AND m.connection_id = $2
             AND m.external_type_id = $4 AND m.service_type = a.service_type
             AND m.time_zone = a.time_zone
         )
       FOR SHARE OF a,i,p,d,k`,
      [org, connection, appointmentId, type, this.stedi],
    );
    const row = result.rows[0];
    if (!row) throw new ConflictException("Booking context requires review");
    return row;
  }

  async reserve(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    appointmentId: string,
    type: string,
    startsAt: string,
    duration: number,
    approvedRevision: number,
    verificationId: string,
  ): Promise<Reservation> {
    if (
      !Number.isInteger(duration) ||
      duration < 1 ||
      duration > 180 ||
      !Number.isFinite(Date.parse(startsAt))
    ) {
      throw new ConflictException("Invalid selected slot");
    }
    return this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      const ctx = await this.context(
        c,
        org,
        scope.connectionId,
        appointmentId,
        type,
      );
      if (
        ctx.revision !== approvedRevision ||
        ctx.scheduled_at.getTime() !== Date.parse(startsAt)
      ) {
        throw new ConflictException("Selected appointment changed");
      }
      // Revalidate the exact approved evidence under the same clinical locks
      // as reservation. A completed unrelated or stale check cannot book.
      const hex = createHash("sha256")
        .update(
          "healthie-intake-coverage-v1:" +
            scope.connectionId +
            ":" +
            appointmentId,
        )
        .digest("hex");
      const key =
        hex.slice(0, 8) +
        "-" +
        hex.slice(8, 12) +
        "-8" +
        hex.slice(13, 16) +
        "-a" +
        hex.slice(17, 20) +
        "-" +
        hex.slice(20, 32);
      const evidence = await c.query(
        `SELECT v.id FROM app.verifications v
         JOIN app.verification_coverage_evidence e
           ON e.organization_id = v.organization_id AND e.verification_id = v.id
         JOIN app.appointments a
           ON a.organization_id = v.organization_id AND a.id = v.appointment_id
           AND a.patient_id = v.patient_id AND a.policy_id = v.policy_id
         JOIN app.patients p
           ON p.organization_id = v.organization_id AND p.id = v.patient_id
         WHERE v.organization_id = $1 AND v.id = $2
           AND v.appointment_id = $3 AND v.idempotency_key = $4
           AND v.kind = 'COVERAGE' AND v.parent_id IS NULL
           AND v.execution_state = 'COMPLETED'
           AND v.appointment_revision = a.revision AND v.patient_revision = p.revision
           AND v.service_date = a.service_date AND v.service_type = a.service_type
           AND e.provider = CASE WHEN $5::boolean THEN 'STEDI' ELSE 'MOCK' END`,
        [org, verificationId, appointmentId, key, this.stedi],
      );
      if (evidence.rowCount !== 1) {
        throw new ConflictException("Current eligibility evidence required");
      }
      const existing = await c.query<BookingRow>(
        `SELECT ${fields} FROM app.ehr_intake_booking_dispatches
         WHERE organization_id = $1 AND connection_id = $2 AND patient_id = $3
         FOR UPDATE`,
        [org, scope.connectionId, ctx.patient_id],
      );
      const prior = existing.rows[0];
      const link = await c.query<{ external_id: string }>(
        `SELECT external_id FROM app.ehr_resource_links
         WHERE organization_id = $1 AND connection_id = $2
           AND appointment_id = $3 AND resource_type = 'Appointment'`,
        [org, scope.connectionId, appointmentId],
      );
      if (prior) {
        if (
          prior.appointment_id !== appointmentId ||
          prior.appointment_revision !== ctx.revision ||
          prior.external_type_id !== type ||
          prior.scheduled_at.getTime() !== Date.parse(startsAt) ||
          prior.duration_minutes !== duration
        ) {
          throw new ConflictException("Booking selection changed");
        }
        if (prior.state === "CONFIRMED") {
          if (
            !prior.external_appointment_id ||
            prior.external_appointment_id !== link.rows[0]?.external_id
          ) {
            throw new ConflictException("Booking link requires review");
          }
          return {
            kind: "LINKED",
            externalAppointmentId: prior.external_appointment_id,
          };
        }
      } else if (link.rows[0] || Date.parse(startsAt) <= Date.now()) {
        throw new ConflictException("Booking requires review");
      }

      let row = prior;
      if (!row) {
        const inserted = await c.query<BookingRow>(
          `INSERT INTO app.ehr_intake_booking_dispatches
             (organization_id,connection_id,patient_id,appointment_id,actor_id,
              appointment_revision,external_type_id,scheduled_at,duration_minutes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9)
           RETURNING ${fields}`,
          [
            org,
            scope.connectionId,
            ctx.patient_id,
            appointmentId,
            actor,
            ctx.revision,
            type,
            startsAt,
            duration,
          ],
        );
        row = inserted.rows[0];
        if (!row) throw new Error("Booking reservation not persisted");
      }
      return {
        kind: prior ? "RECONCILE" : "DISPATCH",
        input: {
          operationId: row.operation_id,
          policy: {
            patient: {
              operationId: ctx.patient_operation_id,
              firstName: ctx.first_name,
              ...(ctx.last_name === "Demo" ? {} : { lastName: ctx.last_name }),
              dateOfBirth: ctx.date_of_birth,
            },
            externalPatientId: ctx.external_patient_id,
            externalPlanId: ctx.external_plan_id,
            memberId: ctx.member_id,
          },
          externalPolicyId: ctx.external_policy_id,
          startsAt: row.scheduled_at.toISOString(),
          durationMinutes: row.duration_minutes,
        },
      };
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
        `UPDATE app.ehr_intake_booking_dispatches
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
    externalAppointmentId: string,
  ): Promise<boolean> {
    if (!/^[A-Za-z0-9.-]{1,64}$/.test(externalAppointmentId)) return false;
    return this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      const result = await c.query<BookingRow>(
        `SELECT ${fields} FROM app.ehr_intake_booking_dispatches
         WHERE organization_id = $1 AND connection_id = $2 AND operation_id = $3
         FOR UPDATE`,
        [org, scope.connectionId, operationId],
      );
      const row = result.rows[0];
      if (!row) throw new NotFoundException();
      if (row.state === "CONFIRMED") {
        return row.external_appointment_id === externalAppointmentId;
      }
      const ctx = await this.context(
        c,
        org,
        scope.connectionId,
        row.appointment_id,
        row.external_type_id,
      );
      if (
        ctx.patient_id !== row.patient_id ||
        ctx.revision !== row.appointment_revision ||
        ctx.scheduled_at.getTime() !== row.scheduled_at.getTime()
      ) {
        return false;
      }
      await c.query(
        `INSERT INTO app.ehr_resource_links
           (organization_id,connection_id,resource_type,external_id,appointment_id)
         VALUES ($1,$2,'Appointment',$3,$4) ON CONFLICT DO NOTHING`,
        [org, scope.connectionId, externalAppointmentId, row.appointment_id],
      );
      const link = await c.query(
        `SELECT external_id FROM app.ehr_resource_links
         WHERE organization_id = $1 AND connection_id = $2
           AND resource_type = 'Appointment' AND external_id = $3 AND appointment_id = $4`,
        [org, scope.connectionId, externalAppointmentId, row.appointment_id],
      );
      if (link.rowCount !== 1) return false;
      await c.query(
        `UPDATE app.ehr_intake_booking_dispatches
         SET state = 'CONFIRMED',external_appointment_id = $4,
             confirmed_at = clock_timestamp()
         WHERE organization_id = $1 AND connection_id = $2 AND operation_id = $3`,
        [org, scope.connectionId, operationId, externalAppointmentId],
      );
      return true;
    });
  }
}
