import { Inject, Injectable } from "@nestjs/common";
import { TenantDatabase } from "../../../database/tenant-database";
import { VerificationsService } from "../../../verifications/verifications.service";
import { approvedHealthieFixture } from "./healthie-approved-fixture";
import { readHealthieConnectionScope } from "./healthie-context";
import { createHealthieSandboxCredentialResolver } from "./healthie-credential";
import {
  HEALTHIE_LOCAL_ENV,
  HealthieLocalService,
} from "./healthie-local.service";
import { syncHealthieSandbox } from "./healthie-sync";

@Injectable()
export class HealthieLocalSyncService {
  private running = false;
  private nextAttemptAt = 0;

  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
    @Inject(HEALTHIE_LOCAL_ENV) private readonly env: NodeJS.ProcessEnv,
    @Inject(HealthieLocalService)
    private readonly connection: HealthieLocalService,
    @Inject(VerificationsService)
    private readonly verifications: VerificationsService,
  ) {}

  private async prepare(actorId: string, organizationId: string) {
    // Status reauthorizes owner permissions even when sync is disabled.
    const registered = await this.connection.status(actorId, organizationId);
    if (this.env.HEALTHIE_LOCAL_SYNC_ENABLED !== "true") {
      return { kind: "DISABLED" } as const;
    }
    if (registered.kind !== "REGISTERED") {
      return { kind: "UNAVAILABLE" } as const;
    }
    const scope = await readHealthieConnectionScope(
      this.tenant,
      actorId,
      organizationId,
      registered.connectionId,
    );
    try {
      const fixture = approvedHealthieFixture(this.env, [
        scope.externalOrganizationId,
        this.env.HEALTHIE_SYNTHETIC_PATIENT_ID ?? "",
        this.env.HEALTHIE_LOCAL_SYNC_START ?? "",
        this.env.HEALTHIE_LOCAL_SYNC_END ?? "",
      ]);
      return {
        kind: "READY",
        connectionId: scope.connectionId,
        start: fixture.start,
        end: fixture.end,
      } as const;
    } catch {
      return { kind: "UNAVAILABLE" } as const;
    }
  }

  // Readiness does not call Healthie or expose the approved patient/window.
  async status(actorId: string, organizationId: string) {
    const prepared = await this.prepare(actorId, organizationId);
    return { kind: prepared.kind };
  }

  async sync(actorId: string, organizationId: string) {
    const prepared = await this.prepare(actorId, organizationId);
    if (prepared.kind !== "READY") return { kind: prepared.kind };
    if (this.running || Date.now() < this.nextAttemptAt) {
      return { kind: "REVIEW", reason: "SYNC_BUSY" } as const;
    }
    this.running = true;
    this.nextAttemptAt = Date.now() + 60_000;
    try {
      return await syncHealthieSandbox(
        this.tenant,
        actorId,
        organizationId,
        {
          connectionId: prepared.connectionId,
          start: prepared.start,
          end: prepared.end,
        },
        this.env,
        createHealthieSandboxCredentialResolver(this.env),
        this.verifications,
        new Date(),
      );
    } finally {
      this.running = false;
    }
  }
}
