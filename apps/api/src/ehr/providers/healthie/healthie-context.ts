import { NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { TherapyService } from "../../domain/canonical-visit";
import type { HealthieVisitMapping } from "./healthie.mapper";

export interface HealthieConnectionScope {
  connectionId: string;
  externalOrganizationId: string;
  credentialReference: string;
}

interface ConnectionRow {
  connection_id: string;
  external_organization_id: string;
  credential_reference: string;
}

// Internal context for a trusted secret resolver, never an HTTP response.
export async function readHealthieConnectionScope(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  connectionId: string,
): Promise<HealthieConnectionScope> {
  return tenant.run(actorId, organizationId, "clinic:write", async (client) => {
    const result = await client.query<ConnectionRow>(
      `SELECT connection_id,external_organization_id,credential_reference
       FROM app.ehr_connection_configurations
       WHERE organization_id = $1 AND connection_id = $2
         AND provider = 'healthie' AND environment = 'sandbox'`,
      [organizationId, connectionId],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException();
    return {
      connectionId: row.connection_id,
      externalOrganizationId: row.external_organization_id,
      credentialReference: row.credential_reference,
    };
  });
}

interface MappingRow {
  external_plan_id: string | null;
  external_payer_id: string | null;
  eligibility_provider: "mock" | "stedi" | null;
  eligibility_payer_id: string | null;
  payer_name: string | null;
  external_type_id: string | null;
  service_type: TherapyService | null;
  time_zone: string | null;
}

export type HealthieMappingResolution =
  | {
      kind: "MAPPED";
      eligibilityProvider: "mock" | "stedi";
      mapping: HealthieVisitMapping;
    }
  | { kind: "REVIEW"; reason: "PAYER_UNMAPPED" | "SERVICE_UNMAPPED" };

// Reauthorize and recheck the original connection after external reads.
// Resolve exact identifiers in one transaction; never match payer names.
export interface HealthieMappingInput {
  externalPlanId: string;
  sourcePayerId: string;
  externalAppointmentTypeId: string;
}

export async function resolveHealthieVisitMapping(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  scope: HealthieConnectionScope,
  input: HealthieMappingInput,
): Promise<HealthieMappingResolution> {
  return tenant.run(actorId, organizationId, "clinic:write", (client) =>
    resolveHealthieVisitMappingInTransaction(
      client,
      organizationId,
      scope,
      input,
    ),
  );
}

// Requires an already authorized tenant transaction.
export async function resolveHealthieVisitMappingInTransaction(
  client: PoolClient,
  organizationId: string,
  scope: HealthieConnectionScope,
  input: HealthieMappingInput,
): Promise<HealthieMappingResolution> {
  const result = await client.query<MappingRow>(
    `SELECT p.external_plan_id,p.external_payer_id,p.eligibility_provider,
            p.eligibility_payer_id,p.payer_name,
            s.external_type_id,s.service_type,s.time_zone
     FROM app.ehr_connection_configurations c
     LEFT JOIN app.ehr_payer_mappings p
       ON p.organization_id = c.organization_id
       AND p.connection_id = c.connection_id
       AND p.external_plan_id = $5 AND p.external_payer_id = $6
     LEFT JOIN app.ehr_service_mappings s
       ON s.organization_id = c.organization_id
       AND s.connection_id = c.connection_id
       AND s.external_type_id = $7
     WHERE c.organization_id = $1 AND c.connection_id = $2
       AND c.provider = 'healthie' AND c.environment = 'sandbox'
       AND c.external_organization_id = $3 AND c.credential_reference = $4`,
    [
      organizationId,
      scope.connectionId,
      scope.externalOrganizationId,
      scope.credentialReference,
      input.externalPlanId,
      input.sourcePayerId,
      input.externalAppointmentTypeId,
    ],
  );
  const row = result.rows[0];
  if (!row) throw new NotFoundException();
  if (
    !row.external_plan_id ||
    !row.external_payer_id ||
    !row.eligibility_provider ||
    !row.eligibility_payer_id ||
    !row.payer_name
  ) {
    return { kind: "REVIEW", reason: "PAYER_UNMAPPED" };
  }
  if (!row.external_type_id || !row.service_type || !row.time_zone) {
    return { kind: "REVIEW", reason: "SERVICE_UNMAPPED" };
  }
  return {
    kind: "MAPPED",
    eligibilityProvider: row.eligibility_provider,
    mapping: {
      externalPlanId: row.external_plan_id,
      sourcePayerId: row.external_payer_id,
      payerId: row.eligibility_payer_id,
      payerName: row.payer_name,
      externalAppointmentTypeId: row.external_type_id,
      serviceType: row.service_type,
      timeZone: row.time_zone,
    },
  };
}
