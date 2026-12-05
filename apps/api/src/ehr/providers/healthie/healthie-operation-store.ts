import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { HealthieConnectionScope } from "./healthie-context";
import type { ObservedMappingCandidates } from "./healthie-mapping-confirmation";

export type HealthieWriteFence = (client: PoolClient) => Promise<void>;

// No database connection or transaction is held across provider I/O.
// Use the database clock for leases, cooldown and preview expiry.
export class HealthieOperationStore {
  constructor(private readonly tenant: TenantDatabase) {}

  async acquireRead(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
  ): Promise<string | null> {
    const token = randomUUID();
    return this.tenant.run(actor, org, "organization:manage", async (c) => {
      const result = await c.query(
        `INSERT INTO app.ehr_healthie_operations AS o
           (organization_id,connection_id,lease_token,lease_until,next_read_at)
         SELECT organization_id,connection_id,$5,
           clock_timestamp() + interval '120 seconds',
           clock_timestamp() + interval '60 seconds'
         FROM app.ehr_connection_configurations
         WHERE organization_id = $1 AND connection_id = $2
           AND external_organization_id = $3 AND credential_reference = $4
           AND provider = 'healthie' AND environment = 'sandbox'
         ON CONFLICT (organization_id,connection_id) DO UPDATE SET
           lease_token = EXCLUDED.lease_token,
           lease_until = clock_timestamp() + interval '120 seconds',
           next_read_at = clock_timestamp() + interval '60 seconds',
           preview_id = NULL,preview_actor_id = NULL,preview_until = NULL,
           preview_plan_id = NULL,preview_payer_id = NULL,preview_types = NULL
         WHERE (o.lease_until IS NULL OR o.lease_until <= clock_timestamp())
           AND o.next_read_at <= clock_timestamp()
         RETURNING lease_token`,
        [
          org,
          scope.connectionId,
          scope.externalOrganizationId,
          scope.credentialReference,
          token,
        ],
      );
      return result.rowCount === 1 ? token : null;
    });
  }

  async publish(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    token: string,
    candidates: ObservedMappingCandidates,
  ) {
    const id = randomUUID();
    return this.tenant.run(actor, org, "organization:manage", async (c) => {
      const result = await c.query(
        `UPDATE app.ehr_healthie_operations SET
           lease_token = NULL,lease_until = NULL,preview_id = $4,
           preview_actor_id = $5,
           preview_until = clock_timestamp() + interval '5 minutes',
           preview_plan_id = $6,preview_payer_id = $7,preview_types = $8
         WHERE organization_id = $1 AND connection_id = $2
           AND lease_token = $3 AND lease_until > clock_timestamp()
         RETURNING preview_id`,
        [
          org,
          scope.connectionId,
          token,
          id,
          actor,
          candidates.payer.externalPlanId,
          candidates.payer.sourcePayerId,
          candidates.appointmentTypes,
        ],
      );
      return result.rowCount === 1
        ? {
            kind: "PREVIEW" as const,
            previewId: id,
            payer: { ...candidates.payer },
            appointmentTypes: [...candidates.appointmentTypes],
          }
        : null;
    });
  }

  async acquireConfirmation(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    previewId: string,
  ): Promise<{ token: string; candidates: ObservedMappingCandidates } | null> {
    const token = randomUUID();
    return this.tenant.run(actor, org, "organization:manage", async (c) => {
      // Lock and consume a preview once. A lost response requires rediscovery;
      // the existing immutable mapping write remains idempotent.
      const result = await c.query<{
        preview_plan_id: string;
        preview_payer_id: string;
        preview_types: string[];
      }>(
        `WITH candidate AS (
           SELECT o.preview_plan_id,o.preview_payer_id,o.preview_types
           FROM app.ehr_healthie_operations o
           JOIN app.ehr_connection_configurations b
             ON b.organization_id = o.organization_id AND b.connection_id = o.connection_id
           WHERE o.organization_id = $1 AND o.connection_id = $2
             AND o.preview_id = $3 AND o.preview_actor_id = $4
             AND o.preview_until > clock_timestamp()
             AND (o.lease_until IS NULL OR o.lease_until <= clock_timestamp())
             AND b.external_organization_id = $6 AND b.credential_reference = $7
             AND b.provider = 'healthie' AND b.environment = 'sandbox'
           FOR UPDATE OF o
         )
         UPDATE app.ehr_healthie_operations o SET
           lease_token = $5,lease_until = clock_timestamp() + interval '120 seconds',
           preview_id = NULL,preview_actor_id = NULL,preview_until = NULL,
           preview_plan_id = NULL,preview_payer_id = NULL,preview_types = NULL
         FROM candidate
         WHERE o.organization_id = $1 AND o.connection_id = $2
         RETURNING candidate.preview_plan_id,candidate.preview_payer_id,candidate.preview_types`,
        [
          org,
          scope.connectionId,
          previewId,
          actor,
          token,
          scope.externalOrganizationId,
          scope.credentialReference,
        ],
      );
      const row = result.rows[0];
      return row
        ? {
            token,
            candidates: {
              kind: "CANDIDATES",
              payer: {
                externalPlanId: row.preview_plan_id,
                sourcePayerId: row.preview_payer_id,
              },
              appointmentTypes: row.preview_types,
            },
          }
        : null;
    });
  }

  fence(
    org: string,
    scope: HealthieConnectionScope,
    token: string,
  ): HealthieWriteFence {
    return async (c) => {
      const result = await c.query(
        `SELECT connection_id FROM app.ehr_healthie_operations
         WHERE organization_id = $1 AND connection_id = $2
           AND lease_token = $3 AND lease_until > clock_timestamp()
         FOR UPDATE`,
        [org, scope.connectionId, token],
      );
      if (result.rowCount !== 1) throw new Error("Healthie operation expired");
    };
  }

  async release(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    token: string,
  ): Promise<void> {
    await this.tenant.run(actor, org, "organization:manage", async (c) => {
      await c.query(
        `UPDATE app.ehr_healthie_operations SET lease_token = NULL,lease_until = NULL
         WHERE organization_id = $1 AND connection_id = $2 AND lease_token = $3`,
        [org, scope.connectionId, token],
      );
    });
  }
}
