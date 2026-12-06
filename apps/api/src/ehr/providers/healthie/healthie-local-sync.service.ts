import { Inject, Injectable } from "@nestjs/common";
import { TenantDatabase } from "../../../database/tenant-database";
import { VerificationsService } from "../../../verifications/verifications.service";
import { parseMappingSelection } from "./healthie-mapping-preview";
import { HealthieOperationStore } from "./healthie-operation-store";
import {
  confirmObservedHealthieMapping,
  healthieMappingCandidates,
  stediMappingTarget,
} from "./healthie-mapping-confirmation";
import { collectHealthieSandboxBatch } from "./healthie-read-check";
import { approvedHealthieFixture } from "./healthie-approved-fixture";
import { readHealthieConnectionScope } from "./healthie-context";
import { createHealthieSandboxCredentialResolver } from "./healthie-credential";
import {
  HEALTHIE_LOCAL_ENV,
  HealthieLocalService,
} from "./healthie-local.service";
import { syncHealthieSandbox } from "./healthie-sync";
import type { HealthieImportReviewReason } from "./healthie-sync";
import { allowHealthieStediSandbox } from "./healthie-stedi-gate";

@Injectable()
export class HealthieLocalSyncService {
  private readonly operations: HealthieOperationStore;

  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
    @Inject(HEALTHIE_LOCAL_ENV) private readonly env: NodeJS.ProcessEnv,
    @Inject(HealthieLocalService)
    private readonly connection: HealthieLocalService,
    @Inject(VerificationsService)
    private readonly verifications: VerificationsService,
  ) {
    this.operations = new HealthieOperationStore(tenant);
  }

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
        scope,
        fixture,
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
    if (prepared.kind !== "READY") return { kind: prepared.kind };
    return {
      kind: "READY",
      stediSandboxEnabled: allowHealthieStediSandbox(this.env),
    } as const;
  }

  async previewMapping(actorId: string, organizationId: string) {
    const prepared = await this.prepare(actorId, organizationId);
    if (prepared.kind !== "READY") return { kind: prepared.kind };
    const token = await this.operations.acquireRead(
      actorId,
      organizationId,
      prepared.scope,
    );
    if (!token) return { kind: "REVIEW", reason: "SYNC_BUSY" } as const;
    try {
      const resolver = createHealthieSandboxCredentialResolver(this.env);
      const credential = await resolver(
        organizationId,
        prepared.scope.credentialReference,
      );
      if (!credential) return { kind: "UNAVAILABLE" } as const;
      const batch = await collectHealthieSandboxBatch(
        credential,
        prepared.fixture,
      );
      if (batch.kind !== "BATCH") return { kind: "REVIEW" } as const;
      const candidates = healthieMappingCandidates(batch);
      if (
        candidates.kind !== "CANDIDATES" ||
        candidates.appointmentTypes.length === 0
      ) {
        return { kind: "REVIEW" } as const;
      }
      // Reauthorize after remote I/O; the returned candidates are not a
      // clinical payload and are scoped to this owner and connection.
      const current = await this.prepare(actorId, organizationId);
      if (
        current.kind !== "READY" ||
        current.scope.connectionId !== prepared.scope.connectionId ||
        current.scope.credentialReference !==
          prepared.scope.credentialReference ||
        current.scope.externalOrganizationId !==
          prepared.scope.externalOrganizationId
      ) {
        return { kind: "UNAVAILABLE" } as const;
      }
      return (
        (await this.operations.publish(
          actorId,
          organizationId,
          current.scope,
          token,
          candidates,
        )) ?? { kind: "REVIEW", reason: "SYNC_BUSY" }
      );
    } finally {
      await this.operations.release(
        actorId,
        organizationId,
        prepared.scope,
        token,
      );
    }
  }

  async confirmMapping(actorId: string, organizationId: string, body: unknown) {
    const prepared = await this.prepare(actorId, organizationId);
    if (prepared.kind !== "READY") return { kind: prepared.kind };
    const selection = parseMappingSelection(body);
    if (
      selection.eligibilityProvider === "stedi" &&
      !allowHealthieStediSandbox(this.env)
    ) {
      return { kind: "REVIEW", reason: "STEDI_SANDBOX_DISABLED" } as const;
    }
    const operation = await this.operations.acquireConfirmation(
      actorId,
      organizationId,
      prepared.scope,
      selection.previewId,
    );
    if (!operation) {
      return { kind: "REVIEW", reason: "PREVIEW_EXPIRED" } as const;
    }
    const { token, candidates } = operation;
    try {
      const target =
        selection.eligibilityProvider === "mock"
          ? { payerId: "MOCK", payerName: "Synthetic payer" }
          : stediMappingTarget(candidates.payer);
      if (!target) return { kind: "REVIEW" } as const;
      return await confirmObservedHealthieMapping(
        this.tenant,
        actorId,
        organizationId,
        prepared.scope,
        candidates,
        {
          ...candidates.payer,
          eligibilityProvider: selection.eligibilityProvider,
          ...target,
          externalAppointmentTypeId: selection.externalAppointmentTypeId,
          serviceType: selection.serviceType,
          timeZone: selection.timeZone,
        },
        this.operations.fence(organizationId, prepared.scope, token),
      );
    } finally {
      await this.operations.release(
        actorId,
        organizationId,
        prepared.scope,
        token,
      );
    }
  }

  async sync(actorId: string, organizationId: string) {
    const prepared = await this.prepare(actorId, organizationId);
    if (prepared.kind !== "READY") return { kind: prepared.kind };
    const token = await this.operations.acquireRead(
      actorId,
      organizationId,
      prepared.scope,
    );
    if (!token) return { kind: "REVIEW", reason: "SYNC_BUSY" } as const;
    try {
      const reasons = new Map<HealthieImportReviewReason, number>();
      const result = await syncHealthieSandbox(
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
        undefined,
        this.operations.fence(organizationId, prepared.scope, token),
        (reason) => reasons.set(reason, (reasons.get(reason) ?? 0) + 1),
      );
      if (!reasons.size) return result;
      return {
        ...result,
        reviewReasons: [...reasons].map(([reason, count]) => ({
          reason,
          count,
        })),
      };
    } finally {
      await this.operations.release(
        actorId,
        organizationId,
        prepared.scope,
        token,
      );
    }
  }
}
