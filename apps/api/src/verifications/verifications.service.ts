import { randomUUID } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { recordAudit } from "../audit/record-audit";
import { TenantDatabase } from "../database/tenant-database";
import { canonicalSubmission } from "./verification-input";
import type { VerificationSnapshotV1 } from "./verification-input";
import type { SubmitVerificationDto } from "./verifications.dto";

interface CheckRow {
  id: string;
  execution_state: string;
  coverage_state: string;
  requested_at: Date;
}

interface AppointmentRow {
  id: string;
  patient_id: string;
  policy_id: string;
  revision: number;
  service_date: string;
  service_type: string;
  status: string;
}

interface PolicyRow {
  id: string;
  payer_id: string;
  payer_name: string;
  member_id: string;
  group_number: string | null;
  relationship: string;
  subscriber_first_name: string | null;
  subscriber_last_name: string | null;
  subscriber_date_of_birth: string | null;
}

interface PatientRow {
  id: string;
  revision: number;
  first_name: string;
  last_name: string;
  date_of_birth: string;
}

const fields = "id,execution_state,coverage_state,requested_at";
const response = (row: CheckRow) => ({
  id: row.id,
  executionState: row.execution_state,
  coverageState: row.coverage_state,
  requestedAt: row.requested_at.toISOString(),
});

@Injectable()
export class VerificationsService {
  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
  ) {}

  async submit(
    actorId: string,
    organizationId: string,
    key: string,
    input: SubmitVerificationDto,
  ) {
    const { request, hash } = canonicalSubmission(actorId, input);
    return this.tenant.run(
      actorId,
      organizationId,
      "eligibility:submit",
      async (client) => {
        // Serialize identical keys before reading mutable clinical context.
        // A hash collision only serializes unrelated keys, never merges them.
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2::text, 738024))",
          [organizationId, key],
        );
        const prior = await client.query<CheckRow & { request_hash: Buffer }>(
          `SELECT ${fields},request_hash FROM app.verifications
           WHERE organization_id = $1 AND idempotency_key = $2`,
          [organizationId, key],
        );
        if (prior.rows[0]) {
          if (!prior.rows[0].request_hash.equals(hash)) {
            throw new ConflictException("Idempotency key already used");
          }
          return response(prior.rows[0]);
        }

        // Lock order: membership, appointment, policy, patient. No network I/O.
        let appointment: AppointmentRow | undefined;
        if (request.appointmentId) {
          const result = await client.query<AppointmentRow>(
            `SELECT id,patient_id,policy_id,revision,status,
                    to_char(service_date,'YYYY-MM-DD') AS service_date,service_type
             FROM app.appointments WHERE organization_id = $1 AND id = $2
             FOR SHARE`,
            [organizationId, request.appointmentId],
          );
          appointment = result.rows[0];
          if (!appointment) throw new NotFoundException();
          if (appointment.status !== "scheduled") {
            throw new ConflictException("Appointment is not scheduled");
          }
        }
        const patientId = appointment?.patient_id ?? request.patientId;
        const policyId = appointment?.policy_id ?? request.policyId;
        const serviceDate = appointment?.service_date ?? request.serviceDate;
        const serviceType = appointment?.service_type ?? request.serviceType;
        if (!patientId || !policyId || !serviceDate) {
          throw new Error("Missing validated verification context");
        }

        const policies = await client.query<PolicyRow>(
          `SELECT id,payer_id,payer_name,member_id,group_number,relationship,
                  subscriber_first_name,subscriber_last_name,
                  to_char(subscriber_date_of_birth,'YYYY-MM-DD') AS subscriber_date_of_birth
           FROM app.insurance_policies
           WHERE organization_id = $1 AND patient_id = $2 AND id = $3 AND enabled
           FOR SHARE`,
          [organizationId, patientId, policyId],
        );
        const policy = policies.rows[0];
        if (!policy) throw new NotFoundException();

        const patients = await client.query<PatientRow>(
          `SELECT id,revision,first_name,last_name,
                  to_char(date_of_birth,'YYYY-MM-DD') AS date_of_birth
           FROM app.patients WHERE organization_id = $1 AND id = $2 FOR SHARE`,
          [organizationId, patientId],
        );
        const patient = patients.rows[0];
        if (!patient) throw new NotFoundException();

        const clinics = await client.query<{
          id: string;
          name: string;
          npi: string;
        }>(
          "SELECT id,name,npi FROM app.organizations WHERE id = $1",
          [organizationId],
        );
        const clinic = clinics.rows[0];
        if (!clinic) throw new NotFoundException();

        const locations = await client.query<{ id: string; name: string }>(
          `SELECT id,name FROM app.clinic_locations WHERE organization_id = $1
           AND (($2::uuid IS NULL AND is_default) OR id = $2)`,
          [organizationId, request.locationId],
        );
        const location = locations.rows[0];
        if (!location) throw new NotFoundException();

        const subscriber = {
          firstName: policy.subscriber_first_name ?? patient.first_name,
          lastName: policy.subscriber_last_name ?? patient.last_name,
          dateOfBirth: policy.subscriber_date_of_birth ?? patient.date_of_birth,
        };
        const snapshot: VerificationSnapshotV1 = {
          clinic,
          location,
          patient: {
            id: patient.id,
            revision: patient.revision,
            firstName: patient.first_name,
            lastName: patient.last_name,
            dateOfBirth: patient.date_of_birth,
          },
          policy: {
            id: policy.id,
            payerId: policy.payer_id,
            payerName: policy.payer_name,
            memberId: policy.member_id,
            groupNumber: policy.group_number,
            relationship: policy.relationship,
            subscriber,
          },
          appointment: appointment
            ? { id: appointment.id, revision: appointment.revision }
            : null,
          serviceDate,
          serviceType,
          kind: request.kind,
        };
        const id = randomUUID();
        const inserted = await client.query<CheckRow>(
          `INSERT INTO app.verifications
           (organization_id,id,patient_id,policy_id,appointment_id,requested_by,
            kind,priority,patient_revision,appointment_revision,service_date,
            service_type,location_id,idempotency_key,request_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           ON CONFLICT DO NOTHING RETURNING ${fields}`,
          [
            organizationId,
            id,
            patient.id,
            policy.id,
            appointment?.id ?? null,
            actorId,
            request.kind,
            request.priority,
            patient.revision,
            appointment?.revision ?? null,
            serviceDate,
            serviceType,
            location.id,
            key,
            hash,
          ],
        );
        const row = inserted.rows[0];
        if (!row) throw new ConflictException("Verification already in flight");
        await client.query(
          `INSERT INTO app.verification_inputs
           (organization_id,verification_id,schema_version,snapshot)
           VALUES ($1,$2,1,$3)`,
          [organizationId, id, snapshot],
        );
        await recordAudit(client, {
          organizationId,
          actorId,
          action: "VERIFICATION_QUEUED",
          resourceId: id,
        });
        return response(row);
      },
    );
  }
}
