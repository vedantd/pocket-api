import { Inject, Injectable } from "@nestjs/common";
import { TenantDatabase } from "../../../database/tenant-database";
import {
  createHealthieSandboxCredentialResolver,
  registerLocalHealthieConnection,
} from "./healthie-credential";

export const HEALTHIE_LOCAL_ENV = Symbol("HEALTHIE_LOCAL_ENV");

@Injectable()
export class HealthieLocalService {
  private connecting = false;
  private nextAttemptAt = 0;

  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
    @Inject(HEALTHIE_LOCAL_ENV) private readonly env: NodeJS.ProcessEnv,
  ) {}

  // This is persisted registration state, not a live connectivity check.
  status(actorId: string, organizationId: string) {
    return this.tenant.run(
      actorId,
      organizationId,
      "organization:manage",
      async (client) => {
        const reference = this.env.HEALTHIE_LOCAL_CREDENTIAL_REFERENCE ?? "";
        const resolver = createHealthieSandboxCredentialResolver(this.env);
        if (!(await resolver(organizationId, reference))) {
          return { kind: "UNAVAILABLE" } as const;
        }
        const result = await client.query<{
          connection_id: string;
          credential_reference: string;
        }>(
          `SELECT connection_id,credential_reference
           FROM app.ehr_connection_configurations
           WHERE organization_id = $1 AND provider = 'healthie'
             AND environment = 'sandbox'`,
          [organizationId],
        );
        const row = result.rows[0];
        if (!row) return { kind: "AVAILABLE" } as const;
        if (row.credential_reference !== reference) {
          return { kind: "UNAVAILABLE" } as const;
        }
        return {
          kind: "REGISTERED",
          connectionId: row.connection_id,
        } as const;
      },
    );
  }

  async connect(actorId: string, organizationId: string) {
    const status = await this.status(actorId, organizationId);
    if (status.kind !== "AVAILABLE") return status;
    // A local, single-process demo guard; not a distributed rate limiter.
    // Replays after registration avoid another network call entirely.
    if (this.connecting || Date.now() < this.nextAttemptAt) {
      return { kind: "REVIEW", reason: "CONNECTION_BUSY" } as const;
    }
    this.connecting = true;
    this.nextAttemptAt = Date.now() + 30_000;
    try {
      return await registerLocalHealthieConnection(
        this.tenant,
        actorId,
        organizationId,
        this.env,
      );
    } finally {
      this.connecting = false;
    }
  }
}
