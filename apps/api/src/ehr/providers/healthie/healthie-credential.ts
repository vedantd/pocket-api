import type { TenantDatabase } from "../../../database/tenant-database";
import { readHealthieSandboxConfig } from "./healthie.client";
import {
  type HealthieSandboxCredentialResolver,
  registerHealthieConnection,
} from "./healthie-register";

function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      value,
    )
  );
}

// Local sandbox bridge only. The operator provisions exactly one local tenant
// and opaque credential reference; never fall back to a global API key.
export function createHealthieSandboxCredentialResolver(
  env: NodeJS.ProcessEnv,
): HealthieSandboxCredentialResolver {
  const organizationId = env.HEALTHIE_LOCAL_ORGANIZATION_ID;
  const reference = env.HEALTHIE_LOCAL_CREDENTIAL_REFERENCE;
  if (!uuid(organizationId) || !uuid(reference)) {
    return async () => null;
  }
  try {
    const config = readHealthieSandboxConfig(env);
    return async (requestedOrganization, requestedReference) =>
      requestedOrganization === organizationId &&
      requestedReference === reference
        ? { ...config }
        : null;
  } catch {
    // Fail closed without exposing key material or environment values.
    return async () => null;
  }
}

// Server-side entrypoint: neither the external organization ID nor the
// credential reference needs to come from an application caller.
export function registerLocalHealthieConnection(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
) {
  const reference = env.HEALTHIE_LOCAL_CREDENTIAL_REFERENCE ?? "";
  return registerHealthieConnection(
    tenant,
    actorId,
    organizationId,
    reference,
    (org, ref) => createHealthieSandboxCredentialResolver(env)(org, ref),
    transport,
  );
}
