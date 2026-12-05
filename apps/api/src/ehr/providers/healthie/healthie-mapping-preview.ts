import { randomUUID } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import type { TherapyService } from "../../domain/canonical-visit";
import type { HealthieConnectionScope } from "./healthie-context";
import type { ObservedMappingCandidates } from "./healthie-mapping-confirmation";

interface Selection {
  previewId: string;
  eligibilityProvider: "mock" | "stedi";
  externalAppointmentTypeId: string;
  serviceType: TherapyService;
  timeZone: string;
}

export function parseMappingSelection(body: unknown): Selection {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("Invalid mapping selection");
  }
  const value = body as Record<string, unknown>;
  if (
    Object.keys(value).length !== 5 ||
    typeof value.previewId !== "string" ||
    !/^[0-9a-f-]{36}$/.test(value.previewId) ||
    (value.eligibilityProvider !== "mock" &&
      value.eligibilityProvider !== "stedi") ||
    typeof value.externalAppointmentTypeId !== "string" ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(value.externalAppointmentTypeId) ||
    (value.serviceType !== "PT" &&
      value.serviceType !== "OT" &&
      value.serviceType !== "ST") ||
    typeof value.timeZone !== "string" ||
    value.timeZone.length > 80
  ) {
    throw new BadRequestException("Invalid mapping selection");
  }
  return {
    previewId: value.previewId,
    eligibilityProvider: value.eligibilityProvider,
    externalAppointmentTypeId: value.externalAppointmentTypeId,
    serviceType: value.serviceType,
    timeZone: value.timeZone,
  };
}

interface Preview {
  id: string;
  actorId: string;
  organizationId: string;
  scope: HealthieConnectionScope;
  candidates: ObservedMappingCandidates;
  expiresAt: number;
}

// Local single-connection demonstration only. At most one preview is held,
// containing mapping IDs but never patient, member or appointment records.
export class MappingPreviewStore {
  private preview: Preview | null = null;

  clear(): void {
    this.preview = null;
  }

  issue(
    actorId: string,
    organizationId: string,
    scope: HealthieConnectionScope,
    candidates: ObservedMappingCandidates,
    now: number,
  ) {
    const id = randomUUID();
    this.preview = {
      id,
      actorId,
      organizationId,
      scope: { ...scope },
      candidates: {
        kind: "CANDIDATES",
        payer: { ...candidates.payer },
        appointmentTypes: [...candidates.appointmentTypes],
      },
      expiresAt: now + 300_000,
    };
    return {
      kind: "PREVIEW",
      previewId: id,
      payer: { ...candidates.payer },
      appointmentTypes: [...candidates.appointmentTypes],
    } as const;
  }

  read(
    actorId: string,
    organizationId: string,
    scope: HealthieConnectionScope,
    id: string,
    now: number,
  ): ObservedMappingCandidates | null {
    const p = this.preview;
    if (!p) return null;
    if (now >= p.expiresAt) {
      this.clear();
      return null;
    }
    if (
      p.id !== id ||
      p.actorId !== actorId ||
      p.organizationId !== organizationId ||
      p.scope.connectionId !== scope.connectionId ||
      p.scope.externalOrganizationId !== scope.externalOrganizationId ||
      p.scope.credentialReference !== scope.credentialReference
    ) {
      return null;
    }
    return {
      kind: "CANDIDATES",
      payer: { ...p.candidates.payer },
      appointmentTypes: [...p.candidates.appointmentTypes],
    };
  }
}
