import { createHash } from "node:crypto";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { recordAudit } from "../../../audit/record-audit";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { HealthieConnectionScope } from "./healthie-context";
import type { IntakeCaptureDto } from "./healthie-intake.dto";

interface CaptureRow {
  patient_id: string;
  policy_id: string;
  appointment_id: string;
  duration_minutes: number;
  request_hash: Buffer;
  connection_id: string;
}

const captureResult = (row: CaptureRow) => ({
  patientId: row.patient_id,
  policyId: row.policy_id,
  appointmentId: row.appointment_id,
  durationMinutes: row.duration_minutes,
});

// Never issue network calls inside the local capture transaction.
export async function captureHealthieIntake(
  tenant: TenantDatabase,
  actor: string,
  org: string,
  scope: HealthieConnectionScope,
  input: IntakeCaptureDto,
  stedi = false,
) {
  const start = new Date(input.startsAt);
  const lastName = stedi ? "Doe" : "Demo";
  const payerId = stedi ? "87726" : "MOCK";
  const payerName = stedi ? "UnitedHealthcare" : "Synthetic payer";
  if (
    stedi
      ? input.firstName !== "Jane" ||
        input.dateOfBirth !== "1971-01-01" ||
        input.memberId !== "UHC123456"
      : ![
          "TEST-ACTIVE",
          "TEST-INACTIVE",
          "TEST-UNKNOWN",
          "TEST-UNCERTAIN",
        ].includes(input.memberId)
  ) {
    throw new BadRequestException("Use the approved synthetic identity");
  }
  if (
    !Number.isFinite(start.getTime()) ||
    input.dateOfBirth < "1900-01-01" ||
    input.dateOfBirth > new Date().toISOString().slice(0, 10)
  ) {
    throw new BadRequestException("Invalid synthetic intake dates");
  }
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        input.firstName,
        input.dateOfBirth,
        input.memberId,
        start.toISOString(),
        input.durationMinutes,
        ...(stedi ? ["STEDI"] : []),
      ]),
    )
    .digest();
  return tenant.run(actor, org, "clinic:write", async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      "healthie-capture:" + org + ":" + input.requestId,
    ]);
    const existing = await c.query<CaptureRow>(
      `SELECT patient_id,policy_id,appointment_id,duration_minutes,request_hash,connection_id
       FROM app.ehr_intake_captures WHERE organization_id = $1 AND request_id = $2`,
      [org, input.requestId],
    );
    const previous = existing.rows[0];
    if (previous) {
      if (
        previous.connection_id !== scope.connectionId ||
        !previous.request_hash.equals(hash)
      ) {
        throw new ConflictException("Intake request already used");
      }
      return captureResult(previous);
    }
    const now = Date.now();
    if (start.getTime() <= now || start.getTime() > now + 31 * 86400000) {
      throw new BadRequestException(
        "Select a future appointment within 31 days",
      );
    }
    const connection = await c.query(
      `SELECT connection_id FROM app.ehr_connection_configurations
       WHERE organization_id = $1 AND connection_id = $2
         AND provider = 'healthie' AND environment = 'sandbox'
         AND credential_reference = $3 AND external_organization_id = $4`,
      [
        org,
        scope.connectionId,
        scope.credentialReference,
        scope.externalOrganizationId,
      ],
    );
    if (connection.rows.length !== 1) {
      throw new ConflictException("Intake connection requires review");
    }
    // Serialize demographic duplicate detection across distinct request IDs.
    // A matching local identity must be reviewed, not silently recreated.
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      "healthie-intake-identity:" + org,
    ]);
    const duplicate = await c.query(
      `SELECT id FROM app.patients
       WHERE organization_id = $1 AND lower(first_name) = lower($2)
         AND lower(last_name) = lower($4) AND date_of_birth = $3::date
       LIMIT 1`,
      [org, input.firstName, input.dateOfBirth, lastName],
    );
    if (duplicate.rows.length) {
      throw new ConflictException("Matching patient requires review");
    }
    const patient = await c.query<{ id: string }>(
      `INSERT INTO app.patients
         (organization_id,first_name,last_name,date_of_birth)
       VALUES ($1,$2,$4,$3::date) RETURNING id`,
      [org, input.firstName, input.dateOfBirth, lastName],
    );
    const patientId = patient.rows[0]?.id;
    if (!patientId) throw new Error("Patient not created");
    const policy = await c.query<{ id: string }>(
      `INSERT INTO app.insurance_policies
         (organization_id,patient_id,payer_id,payer_name,member_id,relationship,priority)
       VALUES ($1,$2,$4,$5,$3,'self',1) RETURNING id`,
      [org, patientId, input.memberId, payerId, payerName],
    );
    const policyId = policy.rows[0]?.id;
    if (!policyId) throw new Error("Policy not created");
    const appointment = await c.query<{ id: string }>(
      `INSERT INTO app.appointments
         (organization_id,patient_id,policy_id,scheduled_at,time_zone,service_date,service_type)
       VALUES ($1,$2,$3,$4::timestamptz,'America/New_York',
         ($4::timestamptz AT TIME ZONE 'America/New_York')::date,'PT')
       RETURNING id`,
      [org, patientId, policyId, start.toISOString()],
    );
    const appointmentId = appointment.rows[0]?.id;
    if (!appointmentId) throw new Error("Appointment not created");
    const capture = await c.query<CaptureRow>(
      `INSERT INTO app.ehr_intake_captures
         (organization_id,connection_id,request_id,actor_id,request_hash,
          patient_id,policy_id,appointment_id,duration_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING patient_id,policy_id,appointment_id,duration_minutes,request_hash,connection_id`,
      [
        org,
        scope.connectionId,
        input.requestId,
        actor,
        hash,
        patientId,
        policyId,
        appointmentId,
        input.durationMinutes,
      ],
    );
    const row = capture.rows[0];
    if (!row) throw new Error("Intake capture not persisted");
    for (const [action, resourceId] of [
      ["PATIENT_CREATED", patientId],
      ["INSURANCE_POLICY_CREATED", policyId],
      ["APPOINTMENT_CREATED", appointmentId],
    ] as const) {
      await recordAudit(c, {
        organizationId: org,
        actorId: actor,
        action,
        resourceId,
      });
    }
    return captureResult(row);
  });
}
