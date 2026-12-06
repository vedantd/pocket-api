import type { PoolClient } from "pg";
import { recordAudit, recordOrganizationAudit } from "../audit/record-audit";
import { establishTenant } from "../database/tenant-database";

// Synthetic personas, not copied from a real practice. Coverage is produced
// only by the ordinary verification worker; this bootstrap writes no evidence.
const names = [
  ["Avery", "Sample"],
  ["Jordan", "Sample"],
  ["Morgan", "Sample"],
  ["Casey", "Sample"],
  ["Riley", "Sample"],
  ["Taylor", "Sample"],
  ["Cameron", "Sample"],
  ["Reese", "Sample"],
  ["Skyler", "Sample"],
  ["Parker", "Sample"],
  ["Jamie", "Sample"],
  ["Quinn", "Sample"],
  ["Emerson", "Sample"],
  ["Rowan", "Sample"],
  ["Finley", "Sample"],
  ["Harper", "Sample"],
  ["Robin", "Sample"],
  ["Drew", "Sample"],
  ["Sage", "Sample"],
  ["Alex", "Sample"],
] as const;

function memberId(index: number): string {
  if (index < 14) return "TEST-ACTIVE";
  if (index < 17) return "TEST-INACTIVE";
  if (index < 19) return "TEST-UNKNOWN";
  return "TEST-UNCERTAIN";
}

// Only called for a newly inserted, verified Google identity in the opted-in
// reviewer callback. Run inside that identity transaction: no half-created
// workspace, no membership grants on existing tenants, no replay seeding.
export async function createReviewerWorkspace(
  client: PoolClient,
  userId: string,
): Promise<string> {
  const created = await client.query<{ id: string }>(
    `INSERT INTO app.organizations (name,npi,created_by)
     VALUES ('ClearCheck Demo Rehab','1999999984',$1) RETURNING id`,
    [userId],
  );
  const organizationId = created.rows[0]?.id;
  if (!organizationId) throw new Error("Reviewer workspace unavailable");
  await client.query(
    `INSERT INTO app.organization_memberships (organization_id,user_id,role)
     VALUES ($1,$2,'owner')`,
    [organizationId, userId],
  );
  await recordOrganizationAudit(client, {
    organizationId,
    actorId: userId,
    action: "ORGANIZATION_CREATED",
    resourceId: organizationId,
  });
  await establishTenant(client, userId, organizationId, "clinic:write");
  await client.query(
    `INSERT INTO app.clinic_locations (organization_id,id,name,is_default)
     VALUES ($1,$1,'Main location',true)`,
    [organizationId],
  );

  for (const [index, [first, last]] of names.entries()) {
    const patient = await client.query<{ id: string }>(
      `INSERT INTO app.patients (organization_id,first_name,last_name,date_of_birth)
       VALUES ($1,$2,$3,$4::date) RETURNING id`,
      [organizationId, first, last, (1970 + index).toString() + "-06-15"],
    );
    const patientId = patient.rows[0]?.id;
    if (!patientId) throw new Error("Reviewer patient unavailable");
    await recordAudit(client, {
      organizationId,
      actorId: userId,
      action: "PATIENT_CREATED",
      resourceId: patientId,
    });
    const policy = await client.query<{ id: string }>(
      `INSERT INTO app.insurance_policies
       (organization_id,patient_id,payer_id,payer_name,member_id,relationship,priority)
       VALUES ($1,$2,'MOCK','Synthetic coverage',$3,'self',1) RETURNING id`,
      [organizationId, patientId, memberId(index)],
    );
    const policyId = policy.rows[0]?.id;
    if (!policyId) throw new Error("Reviewer policy unavailable");
    await recordAudit(client, {
      organizationId,
      actorId: userId,
      action: "INSURANCE_POLICY_CREATED",
      resourceId: policyId,
    });
    for (let visit = 0; visit < (index < 10 ? 2 : 1); visit++) {
      // Clinic-local schedule relative to first sign-in. PostgreSQL converts
      // local wall-clock slots using the IANA zone, including DST.
      const day = Math.floor(index / 5) + visit * 4;
      const hour = 9 + (index % 5);
      const appointment = await client.query<{ id: string }>(
        `WITH slot AS (
           SELECT (now() AT TIME ZONE 'America/New_York')::date
                  + $4::int AS day
         )
         INSERT INTO app.appointments
         (organization_id,patient_id,policy_id,scheduled_at,time_zone,service_date,service_type)
         SELECT $1,$2,$3,
                (slot.day + make_time($5::int,0,0)) AT TIME ZONE 'America/New_York',
                'America/New_York',slot.day,$6
         FROM slot RETURNING id`,
        [
          organizationId,
          patientId,
          policyId,
          day,
          hour,
          index % 5 === 4 ? "OT" : "PT",
        ],
      );
      const appointmentId = appointment.rows[0]?.id;
      if (!appointmentId) throw new Error("Reviewer appointment unavailable");
      await recordAudit(client, {
        organizationId,
        actorId: userId,
        action: "APPOINTMENT_CREATED",
        resourceId: appointmentId,
      });
    }
  }
  return organizationId;
}
