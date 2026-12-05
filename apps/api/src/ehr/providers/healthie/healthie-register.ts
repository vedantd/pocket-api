import { ConflictException } from "@nestjs/common";
import type { TenantDatabase } from "../../../database/tenant-database";
import {
  type HealthieSandboxConfig,
  probeHealthieSandbox,
} from "./healthie.client";

// A trusted server-side resolver must authorize the reference for the
// requested local tenant and return only a sandbox credential. This is not
// a public credential lookup API.
export type HealthieSandboxCredentialResolver = (
  organizationId: string,
  credentialReference: string,
) => Promise<HealthieSandboxConfig | null>;

export async function registerHealthieConnection(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  credentialReference: string,
  resolveCredential: HealthieSandboxCredentialResolver,
  transport: typeof fetch = fetch,
) {
  // Do not resolve credentials or contact Healthie before authorization.
  await tenant.run(actorId, organizationId, "organization:manage", async () => {
    return;
  });
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      credentialReference,
    )
  ) {
    return { kind: "REVIEW", reason: "CREDENTIAL_UNAVAILABLE" } as const;
  }
  let config: HealthieSandboxConfig | null;
  try {
    config = await resolveCredential(organizationId, credentialReference);
  } catch {
    return { kind: "REVIEW", reason: "CREDENTIAL_UNAVAILABLE" } as const;
  }
  if (!config) {
    return { kind: "REVIEW", reason: "CREDENTIAL_UNAVAILABLE" } as const;
  }
  // Discover only the authenticated account's own organization. No patient
  // queries, caller-supplied external ID or database transaction during I/O.
  const identity = await probeHealthieSandbox(config, transport);
  if (identity.kind !== "CONNECTED") return identity;
  if (!/^[A-Za-z0-9.-]{1,64}$/.test(identity.organizationId)) {
    return { kind: "REVIEW", reason: "INVALID_RESPONSE" } as const;
  }
  return tenant.run(
    actorId,
    organizationId,
    "organization:manage",
    async (client) => {
      await client.query(
        `INSERT INTO app.ehr_connections (organization_id,source_key)
         VALUES ($1,'healthie')
         ON CONFLICT (organization_id,source_key) DO NOTHING`,
        [organizationId],
      );
      const connections = await client.query<{ id: string }>(
        `SELECT id FROM app.ehr_connections
         WHERE organization_id = $1 AND source_key = 'healthie'`,
        [organizationId],
      );
      const connection = connections.rows[0];
      if (!connection) throw new ConflictException("Connection unavailable");
      await client.query(
        `INSERT INTO app.ehr_connection_configurations
           (organization_id,connection_id,provider,environment,
            external_organization_id,credential_reference)
         VALUES ($1,$2,'healthie','sandbox',$3,$4)
         ON CONFLICT DO NOTHING`,
        [
          organizationId,
          connection.id,
          identity.organizationId,
          credentialReference,
        ],
      );
      const bound = await client.query(
        `SELECT connection_id FROM app.ehr_connection_configurations
         WHERE organization_id = $1 AND connection_id = $2
           AND provider = 'healthie' AND environment = 'sandbox'
           AND external_organization_id = $3 AND credential_reference = $4`,
        [
          organizationId,
          connection.id,
          identity.organizationId,
          credentialReference,
        ],
      );
      if (!bound.rowCount) {
        // Existing immutable binding or another tenant owns this identity.
        // No cross-tenant identifiers and no automatic reassignment.
        throw new ConflictException("Connection unavailable");
      }
      return { kind: "CONNECTED", connectionId: connection.id } as const;
    },
  );
}
