import type { PoolClient } from "pg";

export type AuditAction =
  | "PATIENT_CREATED"
  | "VERIFICATION_QUEUED"
  | "VERIFICATION_EXPORTED"
  | "PATIENT_CORRECTED"
  | "INSURANCE_POLICY_CREATED"
  | "INSURANCE_POLICY_DISABLED"
  | "APPOINTMENT_CREATED"
  | "APPOINTMENT_CANCELLED"
  | "APPOINTMENT_RESCHEDULED"
  | "APPOINTMENT_SOURCE_REVIEW_REQUIRED"
  | "PATIENT_SOURCE_REVIEW_REQUIRED"
  | "INSURANCE_SOURCE_REVIEW_REQUIRED"
  | "ORGANIZATION_CREATED"
  | "ORGANIZATION_RENAMED"
  | "INVITATION_CREATED"
  | "INVITATION_ACCEPTED"
  | "MEMBER_ROLE_CHANGED"
  | "MEMBER_REMOVED";

export interface AuditEvent {
  organizationId: string;
  actorId: string;
  action: AuditAction;
  resourceId: string;
}

// Use the existing authorized transaction, not an independent pool query.
// No free-text metadata, names, identifiers from payers, or request bodies.
export async function recordAudit(
  client: PoolClient,
  event: AuditEvent,
): Promise<void> {
  await client.query(
    `INSERT INTO app.audit_events (organization_id,actor_id,action,resource_id)
     VALUES ($1,$2,$3,$4)`,
    [event.organizationId, event.actorId, event.action, event.resourceId],
  );
}

// Only for organization mutations that have already verified actor permissions
// within this transaction (including creation and self-removal).
export async function recordOrganizationAudit(
  client: PoolClient,
  event: AuditEvent,
): Promise<void> {
  await client.query("SELECT set_config('app.organization_id', $1, true)", [
    event.organizationId,
  ]);
  await recordAudit(client, event);
}
