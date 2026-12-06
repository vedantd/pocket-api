import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { recordAudit } from "../audit/record-audit";
import { establishTenant, TenantDatabase } from "../database/tenant-database";
import {
  matchesHealthieMockSyntheticIdentity,
  matchesStediSyntheticCoverage,
  STEDI_SANDBOX_FIXTURE,
} from "./stedi-synthetic-fixture";
import { verificationCsv } from "./verification-csv";
import { canonicalSubmission } from "./verification-input";
import type { VerificationSnapshotV1 } from "./verification-input";
import type {
  ListVerificationsDto,
  SearchVerificationsDto,
  SubmitVerificationDto,
} from "./verifications.dto";

interface CheckRow {
  id: string;
  execution_state: string;
  coverage_state: string;
  requested_at: Date;
}

interface WorklistRow extends CheckRow {
  kind: string;
  priority: string;
  patient_id: string;
  patient_first_name: string;
  patient_last_name: string;
  patient_revision: number;
  current_patient_revision: number;
  context_current: boolean;
  policy_id: string;
  payer_name: string;
  masked_member_id: string;
  location_id: string;
  location_name: string;
  parent_id: string | null;
  appointment_id: string | null;
  service_date: string;
  service_type: string | null;
  finished_at: Date | null;
  failure_code: string | null;
}

interface BenefitSummary {
  metric: string;
  network: string;
  coverageLevel: string;
  period: string;
  total: number | null;
  remaining: number | null;
}

interface DetailRow extends CheckRow {
  benefit_items: BenefitSummary[];
  kind: string;
  priority: string;
  patient_id: string;
  policy_id: string;
  appointment_id: string | null;
  location_id: string;
  parent_id: string | null;
  patient_revision: number;
  appointment_revision: number | null;
  context_current: boolean;
  service_date: string;
  service_type: string | null;
  finished_at: Date | null;
  failure_code: string | null;
  schema_version: number | null;
  provider: string | null;
  effective_date: string | null;
  termination_date: string | null;
  recorded_at: Date | null;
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
  source_review_required: boolean;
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
  source_review_required: boolean;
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

// Evidence is historical. Compare current local context without mutating
// the immutable result or claiming current coverage at a different date.
const currentContext = `(p.revision = v.patient_revision AND i.enabled
  AND NOT p.source_review_required AND NOT i.source_review_required
  AND (v.appointment_id IS NULL OR (
    a.revision = v.appointment_revision AND a.status = 'scheduled'
    AND a.policy_id = v.policy_id AND a.patient_id = v.patient_id
  ))) IS TRUE`;

// Both page and aggregate queries use the same filter and join contract.
const worklistSelect = `SELECT v.id,v.execution_state,v.coverage_state,v.requested_at,
             v.kind,v.priority,v.patient_id,v.policy_id,v.location_id,v.parent_id,
             v.appointment_id,v.patient_revision,v.service_type,v.finished_at,
             v.failure_code,to_char(v.service_date,'YYYY-MM-DD') AS service_date,
             p.first_name AS patient_first_name,p.last_name AS patient_last_name,
             p.revision AS current_patient_revision,i.payer_name,
             ${currentContext} AS context_current,
             CASE WHEN length(i.member_id) <= 4 THEN '****'
                  ELSE '****' || right(i.member_id,4) END AS masked_member_id,
             l.name AS location_name`;
const worklistFrom = `
           FROM app.verifications v
           JOIN app.patients p
             ON p.organization_id = v.organization_id AND p.id = v.patient_id
           JOIN app.insurance_policies i
             ON i.organization_id = v.organization_id AND i.id = v.policy_id
           JOIN app.clinic_locations l
             ON l.organization_id = v.organization_id AND l.id = v.location_id
           LEFT JOIN app.appointments a
             ON a.organization_id = v.organization_id AND a.id = v.appointment_id`;
const worklistWhere = `
           WHERE v.organization_id = $1
             AND ($2::text IS NULL OR v.execution_state = $2)
             AND ($3::text IS NULL OR v.coverage_state = $3)
             AND ($4::text IS NULL OR v.kind = $4)
             AND ($5::text IS NULL OR v.priority = $5)
             AND ($6::uuid IS NULL OR v.location_id = $6)
             AND ($7::uuid IS NULL OR v.patient_id = $7)
             AND ($8::date IS NULL OR v.requested_at >= ($8::date::timestamp AT TIME ZONE 'UTC'))
             AND ($9::date IS NULL OR v.requested_at < (($9::date + 1)::timestamp AT TIME ZONE 'UTC'))
             AND ($10::text IS NULL
               OR ($10 = 'PATIENT_NAME' AND (
                 strpos(lower(p.first_name || ' ' || p.last_name),lower($11::text)) > 0
                 OR strpos(lower(p.last_name || ' ' || p.first_name),lower($11::text)) > 0))
               OR ($10 = 'MEMBER_ID' AND i.member_id = $11)
               OR ($10 = 'CHECK_ID' AND v.id::text = lower($11::text)))`;

function worklistParams(
  organizationId: string,
  filters: ListVerificationsDto,
  searchBy?: SearchVerificationsDto["searchBy"],
  rawQuery?: string,
) {
  const query = rawQuery?.trim() ?? null;
  if (
    (searchBy && (!query || query.length < 2)) ||
    (searchBy === "CHECK_ID" &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        query ?? "",
      )) ||
    (filters.from &&
      (filters.from < "1900-01-01" || filters.from > "9998-12-31")) ||
    (filters.through &&
      (filters.through < "1900-01-01" || filters.through > "9998-12-31")) ||
    (filters.from && filters.through && filters.from > filters.through)
  ) {
    throw new BadRequestException("Invalid verification filters");
  }
  return [
    organizationId,
    filters.executionState ?? null,
    filters.coverageState ?? null,
    filters.kind ?? null,
    filters.priority ?? null,
    filters.locationId ?? null,
    filters.patientId ?? null,
    filters.from ?? null,
    filters.through ?? null,
    searchBy ?? null,
    query,
  ];
}

interface MetricsRow {
  total: string;
  primary: string;
  rechecks: string;
  primary_completed: string;
  rechecks_completed: string;
  queued: string;
  processing: string;
  completed: string;
  failed: string;
  needs_review: string;
  active: string;
  inactive: string;
  unknown_completed: string;
}

@Injectable()
export class VerificationsService {
  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
  ) {}

  async list(
    actorId: string,
    organizationId: string,
    filters: ListVerificationsDto,
    searchBy?: SearchVerificationsDto["searchBy"],
    rawQuery?: string,
  ) {
    const params = worklistParams(organizationId, filters, searchBy, rawQuery);
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (client) => {
        // Look up the cursor in the same tenant, using exact PostgreSQL
        // timestamp precision rather than rounding through JavaScript Dates.
        const result = await client.query<WorklistRow>(
          `${worklistSelect}
           ${worklistFrom}
           ${worklistWhere}
             AND ($12::uuid IS NULL OR (v.requested_at,v.id) < (
               SELECT c.requested_at,c.id FROM app.verifications c
               WHERE c.organization_id = $1 AND c.id = $12))
           ORDER BY v.requested_at DESC,v.id DESC LIMIT 51`,
          [...params, filters.after ?? null],
        );
        const rows = result.rows.slice(0, 50);
        return {
          verifications: rows.map((row) => ({
            ...response(row),
            kind: row.kind,
            priority: row.priority,
            patientId: row.patient_id,
            patientName: row.patient_first_name + " " + row.patient_last_name,
            patientRevision: row.patient_revision,
            currentPatientRevision: row.current_patient_revision,
            contextCurrent: row.context_current,
            policyId: row.policy_id,
            payerName: row.payer_name,
            maskedMemberId: row.masked_member_id,
            locationId: row.location_id,
            locationName: row.location_name,
            parentId: row.parent_id,
            appointmentId: row.appointment_id,
            serviceDate: row.service_date,
            serviceType: row.service_type,
            finishedAt: row.finished_at?.toISOString() ?? null,
            failureCode: row.failure_code,
          })),
          nextCursor:
            result.rows.length > 50 ? (rows.at(-1)?.id ?? null) : null,
        };
      },
    );
  }

  async exportCsv(
    actorId: string,
    organizationId: string,
    filters: ListVerificationsDto,
    searchBy?: SearchVerificationsDto["searchBy"],
    rawQuery?: string,
  ) {
    if (filters.after) {
      throw new BadRequestException("Exports do not accept cursors");
    }
    const params = worklistParams(organizationId, filters, searchBy, rawQuery);
    return this.tenant.run(
      actorId,
      organizationId,
      "eligibility:export",
      async (client) => {
        const result = await client.query<WorklistRow>(
          `${worklistSelect}
           ${worklistFrom}
           ${worklistWhere}
           ORDER BY v.requested_at DESC,v.id DESC LIMIT 1001`,
          params,
        );
        if (result.rows.length > 1000) {
          throw new BadRequestException(
            "Narrow filters to at most 1000 checks",
          );
        }
        const csv = verificationCsv(
          result.rows.map((row) => [
            row.id,
            row.parent_id,
            row.patient_first_name + " " + row.patient_last_name,
            row.masked_member_id,
            row.payer_name,
            row.location_name,
            row.kind,
            row.priority,
            row.execution_state,
            row.coverage_state,
            row.service_date,
            row.service_type,
            row.patient_revision,
            row.current_patient_revision,
            row.requested_at.toISOString(),
            row.finished_at?.toISOString() ?? null,
            row.failure_code,
            row.context_current ? "CURRENT" : "HISTORICAL",
          ]),
        );
        const exportId = randomUUID();
        await recordAudit(client, {
          organizationId,
          actorId,
          action: "VERIFICATION_EXPORTED",
          resourceId: exportId,
        });
        return { csv, exportId };
      },
    );
  }

  async metrics(
    actorId: string,
    organizationId: string,
    filters: ListVerificationsDto,
    searchBy?: SearchVerificationsDto["searchBy"],
    rawQuery?: string,
  ) {
    if (filters.after) {
      throw new BadRequestException("Metrics do not accept cursors");
    }
    const params = worklistParams(organizationId, filters, searchBy, rawQuery);
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (client) => {
        const result = await client.query<MetricsRow>(
          `SELECT count(*) AS total,
             count(*) FILTER (WHERE v.parent_id IS NULL) AS primary,
             count(*) FILTER (WHERE v.parent_id IS NOT NULL) AS rechecks,
             count(*) FILTER (WHERE v.parent_id IS NULL AND v.execution_state = 'COMPLETED') AS primary_completed,
             count(*) FILTER (WHERE v.parent_id IS NOT NULL AND v.execution_state = 'COMPLETED') AS rechecks_completed,
             count(*) FILTER (WHERE v.execution_state = 'QUEUED') AS queued,
             count(*) FILTER (WHERE v.execution_state = 'PROCESSING') AS processing,
             count(*) FILTER (WHERE v.execution_state = 'COMPLETED') AS completed,
             count(*) FILTER (WHERE v.execution_state = 'FAILED') AS failed,
             count(*) FILTER (WHERE v.execution_state = 'NEEDS_REVIEW') AS needs_review,
             count(*) FILTER (WHERE v.execution_state = 'COMPLETED' AND v.coverage_state = 'ACTIVE') AS active,
             count(*) FILTER (WHERE v.execution_state = 'COMPLETED' AND v.coverage_state = 'INACTIVE') AS inactive,
             count(*) FILTER (WHERE v.execution_state = 'COMPLETED' AND v.coverage_state = 'UNKNOWN') AS unknown_completed
           ${worklistFrom}
           ${worklistWhere}`,
          params,
        );
        const row = result.rows[0];
        if (!row) throw new Error("Missing aggregate result");
        return {
          total: Number(row.total),
          primary: Number(row.primary),
          rechecks: Number(row.rechecks),
          primaryCompleted: Number(row.primary_completed),
          rechecksCompleted: Number(row.rechecks_completed),
          execution: {
            queued: Number(row.queued),
            processing: Number(row.processing),
            completed: Number(row.completed),
            failed: Number(row.failed),
            needsReview: Number(row.needs_review),
          },
          completedCoverage: {
            active: Number(row.active),
            inactive: Number(row.inactive),
            unknown: Number(row.unknown_completed),
          },
        };
      },
    );
  }

  async get(actorId: string, organizationId: string, verificationId: string) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (client) => {
        // One statement keeps terminal state and evidence on the same MVCC
        // snapshot. Historical records without evidence remain explicit.
        const result = await client.query<DetailRow>(
          `SELECT v.id,v.execution_state,v.coverage_state,v.requested_at,
             v.kind,v.priority,v.patient_id,v.policy_id,v.appointment_id,
             v.location_id,v.parent_id,v.patient_revision,v.appointment_revision,
             to_char(v.service_date,'YYYY-MM-DD') AS service_date,
             v.service_type,v.finished_at,v.failure_code,
             ${currentContext} AS context_current,
             e.schema_version,e.provider,
             to_char(e.effective_date,'YYYY-MM-DD') AS effective_date,
             to_char(e.termination_date,'YYYY-MM-DD') AS termination_date,
             e.recorded_at,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'metric',i.metric,'network',i.network,'coverageLevel',i.coverage_level,
                 'period',i.period,'total',i.total,'remaining',i.remaining
               ) ORDER BY i.metric,i.network,i.coverage_level,i.period)
               FROM app.verification_benefit_items i
               WHERE i.organization_id = v.organization_id AND i.verification_id = v.id
             ),'[]'::jsonb) AS benefit_items
           FROM app.verifications v
           JOIN app.patients p
             ON p.organization_id = v.organization_id AND p.id = v.patient_id
           JOIN app.insurance_policies i
             ON i.organization_id = v.organization_id AND i.id = v.policy_id
           LEFT JOIN app.appointments a
             ON a.organization_id = v.organization_id AND a.id = v.appointment_id
           LEFT JOIN app.verification_coverage_evidence e
             ON e.organization_id = v.organization_id AND e.verification_id = v.id
           WHERE v.organization_id = $1 AND v.id = $2`,
          [organizationId, verificationId],
        );
        const row = result.rows[0];
        if (!row) throw new NotFoundException();
        return {
          ...response(row),
          kind: row.kind,
          priority: row.priority,
          patientId: row.patient_id,
          policyId: row.policy_id,
          appointmentId: row.appointment_id,
          locationId: row.location_id,
          parentId: row.parent_id,
          patientRevision: row.patient_revision,
          appointmentRevision: row.appointment_revision,
          contextCurrent: row.context_current,
          serviceDate: row.service_date,
          serviceType: row.service_type,
          finishedAt: row.finished_at?.toISOString() ?? null,
          failureCode: row.failure_code,
          benefits:
            row.kind === "BENEFITS" &&
            row.execution_state === "COMPLETED" &&
            row.schema_version !== null
              ? { items: row.benefit_items }
              : null,
          evidence:
            row.schema_version === null
              ? null
              : {
                  schemaVersion: row.schema_version,
                  provider: row.provider,
                  effectiveDate: row.effective_date,
                  terminationDate: row.termination_date,
                  recordedAt: row.recorded_at?.toISOString() ?? null,
                },
        };
      },
    );
  }

  async submit(
    actorId: string,
    organizationId: string,
    key: string,
    input: SubmitVerificationDto,
  ) {
    return this.submitWithContext(actorId, organizationId, key, input, false);
  }

  // Internal demo-only namespace. Public submission keys must be UUIDv4;
  // the UUIDv8 key preserves the appointment's random bits without overlap.
  // The original requesting actor is still recorded in the audit and row.
  async submitEhrDemoCoverage(
    actorId: string,
    organizationId: string,
    appointmentId: string,
  ) {
    const key = appointmentId.slice(0, 14) + "8" + appointmentId.slice(15);
    return this.submitWithContext(
      actorId,
      organizationId,
      key,
      { appointmentId, kind: "COVERAGE", priority: "NORMAL" },
      true,
    );
  }

  // Internal only: same transaction as the validated Healthie import.
  // A distinct deterministic UUIDv8 key is stable across actors and replays.
  async submitHealthieCoverageInTransaction(
    client: PoolClient,
    actorId: string,
    organizationId: string,
    connectionId: string,
    appointmentId: string,
    allowStediSandbox = false,
  ) {
    await establishTenant(
      client,
      actorId,
      organizationId,
      "eligibility:submit",
    );
    const hex = createHash("sha256")
      .update("healthie-coverage-v1:" + connectionId + ":" + appointmentId)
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
    return this.submitWithContext(
      actorId,
      organizationId,
      key,
      { appointmentId, kind: "COVERAGE", priority: "NORMAL" },
      false,
      { client, connectionId, allowStediSandbox },
    );
  }

  // Outbound intake is distinct from EHR import. The appointment is a local
  // proposed visit; booking in Healthie requires a separate staff decision.
  async submitHealthieIntakeCoverageInTransaction(
    client: PoolClient,
    actorId: string,
    organizationId: string,
    connectionId: string,
    appointmentId: string,
    allowStediSandbox = false,
  ) {
    await establishTenant(
      client,
      actorId,
      organizationId,
      "eligibility:submit",
    );
    const hex = createHash("sha256")
      .update(
        "healthie-intake-coverage-v1:" + connectionId + ":" + appointmentId,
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
    return this.submitWithContext(
      actorId,
      organizationId,
      key,
      { appointmentId, kind: "COVERAGE", priority: "NORMAL" },
      false,
      { client, connectionId, allowStediSandbox, intake: true },
    );
  }

  private async submitWithContext(
    actorId: string,
    organizationId: string,
    key: string,
    input: SubmitVerificationDto,
    ehrDemo: boolean,
    healthie?: {
      client: PoolClient;
      connectionId: string;
      allowStediSandbox: boolean;
      intake?: boolean;
    },
  ) {
    const { request, hash } = canonicalSubmission(
      healthie
        ? (healthie.intake
            ? "healthie-intake-coverage-v1:"
            : "healthie-coverage-v1:") + healthie.connectionId
        : ehrDemo
          ? "ehr-demo-coverage-v1"
          : actorId,
      input,
    );
    const execute = async (client: PoolClient) => {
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

      // A recheck is a new immutable submission, never a mutation of the
      // earlier result. Parent state is terminal and immutable to runtime.
      if (request.parentId) {
        const parent = await client.query<{
          execution_state: string;
          kind: string;
        }>(
          `SELECT execution_state,kind FROM app.verifications
           WHERE organization_id = $1 AND id = $2 AND patient_id = $3`,
          [organizationId, request.parentId, patientId],
        );
        const previous = parent.rows[0];
        if (!previous) throw new NotFoundException();
        if (
          previous.kind !== request.kind ||
          !["COMPLETED", "FAILED", "NEEDS_REVIEW"].includes(
            previous.execution_state,
          )
        ) {
          throw new ConflictException("Incompatible recheck parent");
        }
      }

      const policies = await client.query<PolicyRow>(
        `SELECT id,payer_id,payer_name,member_id,group_number,relationship,
                source_review_required,subscriber_first_name,subscriber_last_name,
                to_char(subscriber_date_of_birth,'YYYY-MM-DD') AS subscriber_date_of_birth
         FROM app.insurance_policies
         WHERE organization_id = $1 AND patient_id = $2 AND id = $3 AND enabled
         FOR SHARE`,
        [organizationId, patientId, policyId],
      );
      const policy = policies.rows[0];
      if (!policy) throw new NotFoundException();

      const patients = await client.query<PatientRow>(
        `SELECT id,revision,first_name,last_name,source_review_required,
                to_char(date_of_birth,'YYYY-MM-DD') AS date_of_birth
         FROM app.patients WHERE organization_id = $1 AND id = $2 FOR SHARE`,
        [organizationId, patientId],
      );
      const patient = patients.rows[0];
      if (!patient) throw new NotFoundException();
      if (patient.source_review_required || policy.source_review_required) {
        throw new ConflictException("Clinical source requires review");
      }

      if (ehrDemo) {
        if (
          !appointment ||
          appointment.revision !== 1 ||
          patient.revision !== 1 ||
          policy.payer_id !== "MOCK" ||
          policy.member_id !== "TEST-ACTIVE" ||
          policy.relationship !== "self"
        ) {
          throw new ConflictException("Synthetic EHR context changed");
        }
        const source = await client.query(
          `SELECT a.external_id
           FROM app.ehr_resource_links a
           JOIN app.ehr_connections c
             ON c.organization_id = a.organization_id AND c.id = a.connection_id
           JOIN app.ehr_resource_links p
             ON p.organization_id = a.organization_id AND p.connection_id = a.connection_id
           JOIN app.ehr_resource_links i
             ON i.organization_id = a.organization_id AND i.connection_id = a.connection_id
           WHERE a.organization_id = $1 AND c.source_key = 'synthetic'
             AND a.resource_type = 'Appointment' AND a.appointment_id = $2
             AND p.resource_type = 'Patient' AND p.patient_id = $3
             AND p.external_id = 'demo-patient'
             AND i.resource_type = 'Coverage' AND i.policy_id = $4
             AND i.external_id = 'demo-coverage'`,
          [organizationId, appointment.id, patient.id, policy.id],
        );
        if (!source.rowCount) {
          throw new ConflictException("Synthetic EHR context changed");
        }
      }

      if (healthie) {
        // Only known synthetic fixtures may enter the automatic queue.
        const mock =
          policy.payer_id === "MOCK" &&
          ([
            "TEST-ACTIVE",
            "TEST-INACTIVE",
            "TEST-UNKNOWN",
            "TEST-UNCERTAIN",
          ].includes(policy.member_id) ||
            matchesHealthieMockSyntheticIdentity(
              {
                firstName: patient.first_name,
                lastName: patient.last_name,
                dateOfBirth: patient.date_of_birth,
              },
              {
                payerId: policy.payer_id,
                memberId: policy.member_id,
                relationship: policy.relationship,
              },
            ));
        const stedi =
          healthie.allowStediSandbox &&
          matchesStediSyntheticCoverage(
            {
              firstName: patient.first_name,
              lastName: patient.last_name,
              dateOfBirth: patient.date_of_birth,
            },
            {
              payerId: policy.payer_id,
              memberId: policy.member_id,
              relationship: policy.relationship,
            },
            serviceDate,
          );
        if (
          !appointment ||
          appointment.revision !== 1 ||
          patient.revision !== 1 ||
          !(healthie.intake && healthie.allowStediSandbox
            ? stedi
            : mock || stedi) ||
          policy.relationship !== "self" ||
          policy.group_number !== null ||
          (policy.subscriber_first_name !== null &&
            policy.subscriber_first_name !== patient.first_name) ||
          (policy.subscriber_last_name !== null &&
            policy.subscriber_last_name !== patient.last_name) ||
          (policy.subscriber_date_of_birth !== null &&
            policy.subscriber_date_of_birth !== patient.date_of_birth)
        ) {
          throw new ConflictException(
            "Healthie automatic coverage unavailable",
          );
        }
        const source = healthie.intake
          ? await client.query(
              `SELECT d.operation_id
               FROM app.ehr_intake_patient_dispatches d
               JOIN app.ehr_intake_policy_dispatches k
                 ON k.organization_id = d.organization_id
                 AND k.connection_id = d.connection_id AND k.patient_id = d.patient_id
               JOIN app.ehr_connection_configurations c
                 ON c.organization_id = d.organization_id
                 AND c.connection_id = d.connection_id
               JOIN app.ehr_resource_links p
                 ON p.organization_id = d.organization_id AND p.connection_id = d.connection_id
                 AND p.resource_type = 'Patient' AND p.patient_id = d.patient_id
                 AND p.external_id = d.external_patient_id
               JOIN app.ehr_resource_links i
                 ON i.organization_id = k.organization_id AND i.connection_id = k.connection_id
                 AND i.resource_type = 'Coverage' AND i.policy_id = k.policy_id
                 AND i.external_id = k.external_policy_id
               WHERE d.organization_id = $1 AND d.connection_id = $2
                 AND d.patient_id = $3 AND k.policy_id = $4
                 AND d.state = 'CONFIRMED' AND k.state = 'CONFIRMED'
                 AND d.patient_revision = $5 AND k.member_id = $6
                 AND k.external_patient_id = d.external_patient_id
                 AND d.first_name = $7 AND d.last_name = $8
                 AND d.date_of_birth = $9::date
                 AND EXISTS (
                   SELECT 1 FROM app.ehr_payer_mappings m
                   WHERE m.organization_id = k.organization_id
                     AND m.connection_id = k.connection_id
                     AND m.external_plan_id = k.external_plan_id
                     AND m.eligibility_payer_id = $10
                     AND m.eligibility_provider = $11
                 )
                 AND c.provider = 'healthie' AND c.environment = 'sandbox'`,
              [
                organizationId,
                healthie.connectionId,
                patient.id,
                policy.id,
                patient.revision,
                policy.member_id,
                patient.first_name,
                patient.last_name,
                patient.date_of_birth,
                policy.payer_id,
                stedi ? "stedi" : "mock",
              ],
            )
          : await client.query(
              `SELECT a.external_id
               FROM app.ehr_resource_links a
               JOIN app.ehr_connection_configurations c
                 ON c.organization_id = a.organization_id
                 AND c.connection_id = a.connection_id
               JOIN app.ehr_resource_links p
                 ON p.organization_id = a.organization_id AND p.connection_id = a.connection_id
               JOIN app.ehr_resource_links i
                 ON i.organization_id = a.organization_id AND i.connection_id = a.connection_id
               WHERE a.organization_id = $1 AND a.connection_id = $2
                 AND c.provider = 'healthie' AND c.environment = 'sandbox'
                 AND a.resource_type = 'Appointment' AND a.appointment_id = $3
                 AND p.resource_type = 'Patient' AND p.patient_id = $4
                 AND i.resource_type = 'Coverage' AND i.policy_id = $5
                 AND EXISTS (
                   SELECT 1 FROM app.ehr_source_revisions r
                   WHERE r.organization_id = a.organization_id
                     AND r.connection_id = a.connection_id
                     AND r.resource_type = a.resource_type AND r.external_id = a.external_id
                 )
                 AND EXISTS (
                   SELECT 1 FROM app.ehr_source_revisions r
                   WHERE r.organization_id = i.organization_id
                     AND r.connection_id = i.connection_id
                     AND r.resource_type = i.resource_type AND r.external_id = i.external_id
                 )`,
              [
                organizationId,
                healthie.connectionId,
                appointment.id,
                patient.id,
                policy.id,
              ],
            );
        if (!source.rowCount) {
          throw new ConflictException(
            "Healthie automatic coverage unavailable",
          );
        }
      }

      const clinics = await client.query<{
        id: string;
        name: string;
        npi: string;
      }>("SELECT id,name,npi FROM app.organizations WHERE id = $1", [
        organizationId,
      ]);
      const clinic = clinics.rows[0];
      if (!clinic) throw new NotFoundException();
      if (
        healthie &&
        policy.payer_id !== "MOCK" &&
        clinic.npi !== STEDI_SANDBOX_FIXTURE.npi
      ) {
        throw new ConflictException("Healthie automatic coverage unavailable");
      }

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
          service_type,location_id,idempotency_key,request_hash,parent_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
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
          request.parentId ?? null,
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
    };
    if (healthie) return execute(healthie.client);
    return this.tenant.run(
      actorId,
      organizationId,
      "eligibility:submit",
      execute,
    );
  }
}
