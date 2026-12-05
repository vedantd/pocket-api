import type { TenantDatabase } from "../database/tenant-database";
import { importNormalizedVisit } from "./import-normalized-visit";
import { normalizeR4Visit } from "./r4-visit";
import type { EhrMapping } from "./r4-visit";

// Existing FHIR entrypoint; no provider-specific logic belongs in persistence.
export async function importR4Visit(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  connectionId: string,
  input: Parameters<typeof normalizeR4Visit>[0],
  mapping: EhrMapping,
) {
  return importNormalizedVisit(
    tenant,
    actorId,
    organizationId,
    connectionId,
    () => normalizeR4Visit(input, mapping),
  );
}
