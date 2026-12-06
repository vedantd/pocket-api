import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { TherapyService } from "../../domain/canonical-visit";
import type { HealthieConnectionScope } from "./healthie-context";
import type { HealthieReadBatch } from "./healthie-read-check";
import type { HealthieWriteFence } from "./healthie-operation-store";

type Batch = Extract<HealthieReadBatch, { kind: "BATCH" }>;

function id(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9.-]{1,64}$/.test(value);
}

function text(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= max &&
    value.trim() === value &&
    !Array.from(value).some((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127;
    })
  );
}

// A complete trusted synthetic read is the only source of candidates.
// Do not infer payer identity or therapy discipline from source labels.
export function healthieMappingCandidates(batch: Batch) {
  if (
    !batch.patient.active ||
    batch.policies.length > 25 ||
    batch.appointments.length > 100 ||
    batch.policies.some(
      (policy) => policy.externalPatientId !== batch.patient.externalId,
    ) ||
    batch.appointments.some(
      (visit) => visit.externalPatientId !== batch.patient.externalId,
    )
  ) {
    return { kind: "REVIEW" } as const;
  }
  const primary = batch.policies.filter((p) => p.sourcePriority === "primary");
  const policy = primary.length === 1 ? primary[0] : undefined;
  if (
    !policy ||
    !id(policy.externalPlanId) ||
    !text(policy.sourcePayerId, 128)
  ) {
    return { kind: "REVIEW" } as const;
  }
  const appointmentTypes = new Set<string>();
  for (const appointment of batch.appointments) {
    if (!id(appointment.externalTypeId)) return { kind: "REVIEW" } as const;
    appointmentTypes.add(appointment.externalTypeId);
  }
  return {
    kind: "CANDIDATES",
    payer: {
      externalPlanId: policy.externalPlanId,
      sourcePayerId: policy.sourcePayerId,
    },
    appointmentTypes: [...appointmentTypes].sort(),
  } as const;
}

export type ObservedMappingCandidates = Extract<
  ReturnType<typeof healthieMappingCandidates>,
  { kind: "CANDIDATES" }
>;

// The Cigna sandbox fixture has a verified source plan/payer pair.
export function stediMappingTarget(payer: {
  externalPlanId: string;
  sourcePayerId: string;
}) {
  if (payer.externalPlanId === "528" || payer.sourcePayerId === "62308") {
    return payer.externalPlanId === "528" && payer.sourcePayerId === "62308"
      ? { payerId: "62308", payerName: "Synthetic Cigna" }
      : null;
  }
  return { payerId: "87726", payerName: "Synthetic UHC" };
}

export interface MappingConfirmation {
  externalPlanId: string;
  sourcePayerId: string;
  eligibilityProvider: "mock" | "stedi";
  payerId: string;
  payerName: string;
  externalAppointmentTypeId: string;
  serviceType: TherapyService;
  timeZone: string;
}

function validZone(value: string): boolean {
  if (
    !text(value, 80) ||
    !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+)$/.test(value)
  ) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// Internal only. Both scope and batch must originate from a trusted server
// read, not a browser payload. Authorization and immutable binding are
// rechecked transactionally before either mapping can be written.
export async function confirmHealthieMapping(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  scope: HealthieConnectionScope,
  batch: Batch,
  input: MappingConfirmation,
) {
  return confirmObservedHealthieMapping(
    tenant,
    actorId,
    organizationId,
    scope,
    healthieMappingCandidates(batch),
    input,
  );
}

// Candidates must be derived and retained exclusively by the trusted server.
export async function confirmObservedHealthieMapping(
  tenant: TenantDatabase,
  actorId: string,
  organizationId: string,
  scope: HealthieConnectionScope,
  candidates: ReturnType<typeof healthieMappingCandidates>,
  input: MappingConfirmation,
  fence?: HealthieWriteFence,
) {
  return tenant.run(
    actorId,
    organizationId,
    "organization:manage",
    async (client) => {
      if (
        candidates.kind !== "CANDIDATES" ||
        input.externalPlanId !== candidates.payer.externalPlanId ||
        input.sourcePayerId !== candidates.payer.sourcePayerId ||
        !candidates.appointmentTypes.includes(
          input.externalAppointmentTypeId,
        ) ||
        !text(input.payerName, 160) ||
        !["PT", "OT", "ST"].includes(input.serviceType) ||
        !validZone(input.timeZone) ||
        !(
          (input.eligibilityProvider === "mock" && input.payerId === "MOCK") ||
          (input.eligibilityProvider === "stedi" &&
            input.payerId === stediMappingTarget(candidates.payer)?.payerId)
        )
      ) {
        throw new BadRequestException("Invalid sandbox mapping");
      }
      const binding = await client.query(
        `SELECT connection_id FROM app.ehr_connection_configurations
         WHERE organization_id = $1 AND connection_id = $2
           AND provider = 'healthie' AND environment = 'sandbox'
           AND external_organization_id = $3 AND credential_reference = $4`,
        [
          organizationId,
          scope.connectionId,
          scope.externalOrganizationId,
          scope.credentialReference,
        ],
      );
      if (!binding.rowCount) throw new NotFoundException();

      if (fence) await fence(client);

      const payer = [
        organizationId,
        scope.connectionId,
        input.externalPlanId,
        input.sourcePayerId,
        input.eligibilityProvider,
        input.payerId,
        input.payerName,
      ];
      await client.query(
        `INSERT INTO app.ehr_payer_mappings
           (organization_id,connection_id,external_plan_id,external_payer_id,
            eligibility_provider,eligibility_payer_id,payer_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        payer,
      );
      const samePayer = await client.query(
        `SELECT connection_id FROM app.ehr_payer_mappings
         WHERE organization_id = $1 AND connection_id = $2
           AND external_plan_id = $3 AND external_payer_id = $4
           AND eligibility_provider = $5 AND eligibility_payer_id = $6
           AND payer_name = $7`,
        payer,
      );
      if (!samePayer.rowCount) throw new ConflictException("Mapping conflict");

      const service = [
        organizationId,
        scope.connectionId,
        input.externalAppointmentTypeId,
        input.serviceType,
        input.timeZone,
      ];
      await client.query(
        `INSERT INTO app.ehr_service_mappings
           (organization_id,connection_id,external_type_id,service_type,time_zone)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        service,
      );
      const sameService = await client.query(
        `SELECT connection_id FROM app.ehr_service_mappings
         WHERE organization_id = $1 AND connection_id = $2
           AND external_type_id = $3 AND service_type = $4 AND time_zone = $5`,
        service,
      );
      if (!sameService.rowCount)
        throw new ConflictException("Mapping conflict");
      return { kind: "CONFIRMED" } as const;
    },
  );
}
