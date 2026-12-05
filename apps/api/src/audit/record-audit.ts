import type { PoolClient } from "pg";

export type AuditAction = "PATIENT_CREATED";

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
