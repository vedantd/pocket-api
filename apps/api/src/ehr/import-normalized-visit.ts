import { ConflictException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { recordAudit } from "../audit/record-audit";
import type { TenantDatabase } from "../database/tenant-database";
import { matchesStediSyntheticIdentity } from "../verifications/stedi-synthetic-fixture";
import type { CanonicalVisit, NormalizedVisit } from "./domain/canonical-visit";

type ResourceType = "Patient" | "Coverage" | "Appointment";

interface Link {
  resource_type: ResourceType;
  patient_id: string | null;
  policy_id: string | null;
  appointment_id: string | null;
}

function requiredId(row: { id: string } | undefined): string {
  if (!row) throw new ConflictException("EHR resource conflicts");
  return row.id;
}

async function addLink(
  client: PoolClient,
  organizationId: string,
  connectionId: string,
  type: ResourceType,
  externalId: string,
  id: string,
) {
  await client.query(
    `INSERT INTO app.ehr_resource_links
       (organization_id,connection_id,resource_type,external_id,patient_id,policy_id,appointment_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      organizationId,
      connectionId,
      type,
      externalId,
      type === "Patient" ? id : null,
      type === "Coverage" ? id : null,
      type === "Appointment" ? id : null,
    ],
  );
}

// Internal service only: no HTTP endpoint, credentials or outbound traffic.
// This slice accepts preconfigured synthetic connections and mock coverage.
// Future reconciliation must handle changes explicitly, not overwrite records.
export async function importNormalizedVisit(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  connectionId: string,
  normalize: () => NormalizedVisit,
) {
  return tenant.run(actorId, organizationId, "clinic:write", async (client) => {
    const connection = await client.query<{ id: string }>(
      `SELECT id FROM app.ehr_connections
       WHERE organization_id = $1 AND id = $2 AND source_key = 'synthetic'`,
      [organizationId, connectionId],
    );
    const source = connection.rows[0];
    if (!source) throw new NotFoundException();
    const visit = normalize();
    if (visit.kind !== "READY") return visit;
    return importCanonicalVisitInTransaction(
      client,
      actorId,
      organizationId,
      source.id,
      visit,
    );
  });
}

// Caller must establish tenant authorization and validate the connection
// before entering this provider-neutral persistence primitive.
export async function importCanonicalVisitInTransaction(
  client: PoolClient,
  actorId: string,
  organizationId: string,
  connectionId: string,
  visit: CanonicalVisit,
  allowStediSandbox = false,
) {
  if (
    visit.policy.payerId !== "MOCK" &&
    !(
      allowStediSandbox &&
      matchesStediSyntheticIdentity(visit.patient, visit.policy)
    )
  ) {
    return { kind: "REVIEW", reason: "PAYER_UNMAPPED" } as const;
  }

  // Serialize imports for a connection, including first-time identities.
  // The unique keys remain the final database-level integrity boundary.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    "ehr-import:" + connectionId,
  ]);
  const links = await client.query<Link>(
    `SELECT resource_type,patient_id,policy_id,appointment_id
     FROM app.ehr_resource_links
     WHERE organization_id = $1 AND connection_id = $2
       AND ((resource_type = 'Patient' AND external_id = $3)
         OR (resource_type = 'Coverage' AND external_id = $4)
         OR (resource_type = 'Appointment' AND external_id = $5))`,
    [
      organizationId,
      connectionId,
      visit.patient.externalId,
      visit.policy.externalId,
      visit.appointment.externalId,
    ],
  );
  let patientId = links.rows.find(
    (row) => row.resource_type === "Patient",
  )?.patient_id;
  let policyId = links.rows.find(
    (row) => row.resource_type === "Coverage",
  )?.policy_id;
  let appointmentId = links.rows.find(
    (row) => row.resource_type === "Appointment",
  )?.appointment_id;
  if ((policyId && !patientId) || (appointmentId && !policyId)) {
    throw new ConflictException("EHR resource conflicts");
  }

  // Existing appointment mutations acquire the appointment lock first.
  // Preserve that ordering when checking a replay against current records.
  if (appointmentId) {
    const existing = await client.query(
      `SELECT id FROM app.appointments
       WHERE organization_id = $1 AND id = $2 AND patient_id = $3
         AND policy_id = $4 AND scheduled_at = $5::timestamptz
         AND time_zone = $6 AND service_type = $7 AND status = 'scheduled'
       FOR SHARE`,
      [
        organizationId,
        appointmentId,
        patientId,
        policyId,
        visit.appointment.scheduledAt,
        visit.appointment.timeZone,
        visit.appointment.serviceType,
      ],
    );
    if (!existing.rowCount) {
      throw new ConflictException("EHR appointment conflicts");
    }
  }

  if (patientId) {
    const existing = await client.query(
      `SELECT id FROM app.patients
       WHERE organization_id = $1 AND id = $2 AND first_name = $3
         AND last_name = $4 AND date_of_birth = $5::date
         AND NOT source_review_required FOR SHARE`,
      [
        organizationId,
        patientId,
        visit.patient.firstName,
        visit.patient.lastName,
        visit.patient.dateOfBirth,
      ],
    );
    if (!existing.rowCount) {
      throw new ConflictException("EHR patient conflicts");
    }
  } else {
    const created = await client.query<{ id: string }>(
      `INSERT INTO app.patients
         (organization_id,first_name,last_name,date_of_birth)
       VALUES ($1,$2,$3,$4::date) RETURNING id`,
      [
        organizationId,
        visit.patient.firstName,
        visit.patient.lastName,
        visit.patient.dateOfBirth,
      ],
    );
    patientId = requiredId(created.rows[0]);
    await addLink(
      client,
      organizationId,
      connectionId,
      "Patient",
      visit.patient.externalId,
      patientId,
    );
    await recordAudit(client, {
      organizationId,
      actorId,
      action: "PATIENT_CREATED",
      resourceId: patientId,
    });
  }

  if (policyId) {
    const existing = await client.query(
      `SELECT id FROM app.insurance_policies
       WHERE organization_id = $1 AND id = $2 AND patient_id = $3
         AND payer_id = $4 AND payer_name = $5 AND member_id = $6
         AND priority = $7 AND relationship = 'self'
         AND group_number IS NULL AND enabled AND NOT source_review_required FOR SHARE`,
      [
        organizationId,
        policyId,
        patientId,
        visit.policy.payerId,
        visit.policy.payerName,
        visit.policy.memberId,
        visit.policy.priority,
      ],
    );
    if (!existing.rowCount) {
      throw new ConflictException("EHR policy conflicts");
    }
  } else {
    const created = await client.query<{ id: string }>(
      `INSERT INTO app.insurance_policies
         (organization_id,patient_id,payer_id,payer_name,member_id,relationship,priority)
       VALUES ($1,$2,$3,$4,$5,'self',$6)
       ON CONFLICT (organization_id,patient_id,priority) WHERE enabled DO NOTHING
       RETURNING id`,
      [
        organizationId,
        patientId,
        visit.policy.payerId,
        visit.policy.payerName,
        visit.policy.memberId,
        visit.policy.priority,
      ],
    );
    policyId = requiredId(created.rows[0]);
    await addLink(
      client,
      organizationId,
      connectionId,
      "Coverage",
      visit.policy.externalId,
      policyId,
    );
    await recordAudit(client, {
      organizationId,
      actorId,
      action: "INSURANCE_POLICY_CREATED",
      resourceId: policyId,
    });
  }

  const createdAppointment = !appointmentId;
  if (!appointmentId) {
    const zone = await client.query(
      "SELECT name FROM pg_catalog.pg_timezone_names WHERE name = $1",
      [visit.appointment.timeZone],
    );
    if (!zone.rowCount) {
      throw new ConflictException("EHR appointment time zone conflicts");
    }
    const created = await client.query<{ id: string }>(
      `INSERT INTO app.appointments
         (organization_id,patient_id,policy_id,scheduled_at,time_zone,service_date,service_type)
       VALUES ($1,$2,$3,$4::timestamptz,$5,($4::timestamptz AT TIME ZONE $5)::date,$6)
       RETURNING id`,
      [
        organizationId,
        patientId,
        policyId,
        visit.appointment.scheduledAt,
        visit.appointment.timeZone,
        visit.appointment.serviceType,
      ],
    );
    appointmentId = requiredId(created.rows[0]);
    await addLink(
      client,
      organizationId,
      connectionId,
      "Appointment",
      visit.appointment.externalId,
      appointmentId,
    );
    await recordAudit(client, {
      organizationId,
      actorId,
      action: "APPOINTMENT_CREATED",
      resourceId: appointmentId,
    });
  }

  return {
    kind: "IMPORTED",
    patientId,
    policyId,
    appointmentId,
    createdAppointment,
  } as const;
}
