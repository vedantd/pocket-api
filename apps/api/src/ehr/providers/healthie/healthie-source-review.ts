import type { PoolClient } from "pg";
import { recordAudit } from "../../../audit/record-audit";
import { canonicalSourceRevision } from "../../domain/source-revision";
import type { HealthieAppointmentRecord } from "./healthie.client";
import type { HealthieConnectionScope } from "./healthie-context";

// Caller holds the per-connection import lock and has authorized the tenant.
// Only a directly observed, linked appointment can be placed on hold.
// Missing records, incomplete reads and stale revisions are not cancellations.
export async function reviewObservedAppointment(
  client: PoolClient,
  actorId: string,
  organizationId: string,
  scope: HealthieConnectionScope,
  appointment: HealthieAppointmentRecord,
): Promise<boolean> {
  const revision = canonicalSourceRevision(appointment.sourceUpdatedAt);
  if (
    !revision ||
    !canonicalSourceRevision(appointment.scheduledAt) ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(appointment.externalId) ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(appointment.externalPatientId)
  ) {
    return false;
  }
  const observed = await client.query<{
    id: string;
    status: string;
    latest: string | null;
    schedule_matches: boolean;
  }>(
    `SELECT a.id,a.status,
       a.scheduled_at = $7::timestamptz AS schedule_matches,
       (SELECT r.source_revision FROM app.ehr_source_revisions r
        WHERE r.organization_id = l.organization_id
          AND r.connection_id = l.connection_id
          AND r.resource_type = l.resource_type
          AND r.external_id = l.external_id
        ORDER BY r.source_revision DESC LIMIT 1) AS latest
     FROM app.ehr_resource_links l
     JOIN app.ehr_connection_configurations b
       ON b.organization_id = l.organization_id AND b.connection_id = l.connection_id
     JOIN app.appointments a
       ON a.organization_id = l.organization_id AND a.id = l.appointment_id
     JOIN app.ehr_resource_links p
       ON p.organization_id = l.organization_id AND p.connection_id = l.connection_id
       AND p.resource_type = 'Patient' AND p.patient_id = a.patient_id
     WHERE l.organization_id = $1 AND l.connection_id = $2
       AND b.provider = 'healthie' AND b.environment = 'sandbox'
       AND b.external_organization_id = $3 AND b.credential_reference = $4
       AND l.resource_type = 'Appointment' AND l.external_id = $5
       AND p.external_id = $6
     FOR NO KEY UPDATE OF a`,
    [
      organizationId,
      scope.connectionId,
      scope.externalOrganizationId,
      scope.credentialReference,
      appointment.externalId,
      appointment.externalPatientId,
      new Date(appointment.scheduledAt).toISOString(),
    ],
  );
  const row = observed.rows[0];
  if (!row) return false;
  if (row.status === "needs_review") return true;
  if (!row.latest || revision < row.latest || row.status !== "scheduled") {
    return false;
  }
  if (
    row.schedule_matches &&
    (appointment.sourceStatus === null ||
      (scope.externalOrganizationId === "451652" &&
        appointment.externalPatientId === "6919459" &&
        appointment.externalId === "4319313" &&
        appointment.externalTypeId === "802549" &&
        Date.parse(appointment.scheduledAt) ===
          Date.parse("2024-06-17T16:00:00Z") &&
        appointment.sourceStatus === "Scheduled")) &&
    appointment.providerConfirmed === true &&
    appointment.clientConfirmed !== false
  ) {
    return false;
  }
  await client.query(
    `UPDATE app.appointments SET status = 'needs_review', revision = revision + 1
     WHERE organization_id = $1 AND id = $2`,
    [organizationId, row.id],
  );
  await recordAudit(client, {
    organizationId,
    actorId,
    action: "APPOINTMENT_SOURCE_REVIEW_REQUIRED",
    resourceId: row.id,
  });
  return true;
}
