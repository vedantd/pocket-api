import type {
  HealthieAppointmentPage,
  HealthieAppointmentPageInput,
  HealthieAppointmentRecord,
  HealthiePatientRecord,
  HealthiePolicyRecord,
  HealthiePatientPolicies,
  HealthieSandboxConfig,
} from "./healthie.client";
import {
  readHealthiePatientAppointmentPage,
  readHealthiePatientPolicies,
} from "./healthie.client";

type ReadInput = Omit<HealthieAppointmentPageInput, "after">;
type Failure =
  | Extract<HealthieAppointmentPage, { kind: "REVIEW" }>
  | Extract<HealthiePatientPolicies, { kind: "REVIEW" }>
  | { kind: "REVIEW"; reason: "PAGINATION_LIMIT" | "PAGINATION_CONFLICT" };

export type HealthieReadCheck =
  | Failure
  | { kind: "REVIEW"; reason: "FIXTURE_INCOMPLETE" }
  | {
      kind: "READ_COMPLETE";
      appointments: number;
      policies: number;
      activePatient: boolean;
    };

export interface HealthieBatchReaders {
  patient(
    config: HealthieSandboxConfig,
    input: ReadInput,
    signal: AbortSignal,
  ): Promise<HealthiePatientPolicies>;
  appointments(
    config: HealthieSandboxConfig,
    input: HealthieAppointmentPageInput,
    signal: AbortSignal,
  ): Promise<HealthieAppointmentPage>;
}

const readers: HealthieBatchReaders = {
  patient: (config, input, signal) =>
    readHealthiePatientPolicies(config, input, fetch, signal),
  appointments: (config, input, signal) =>
    readHealthiePatientAppointmentPage(config, input, fetch, signal),
};

export type HealthieReadBatch =
  | Failure
  | {
      kind: "BATCH";
      patient: HealthiePatientRecord;
      policies: HealthiePolicyRecord[];
      appointments: HealthieAppointmentRecord[];
    };

// Internal data boundary: only expose a complete, bounded, validated read.
// Preserve source revisions for a later transactional import; no writes.
export async function collectHealthieSandboxBatch(
  config: HealthieSandboxConfig,
  input: ReadInput,
  source: HealthieBatchReaders = readers,
): Promise<HealthieReadBatch> {
  const signal = AbortSignal.timeout(45000);
  const context = await source.patient(config, input, signal);
  if (context.kind !== "READ") return context;
  if (
    context.patient.externalId !== input.syntheticPatientId ||
    context.policies.some(
      (policy) => policy.externalPatientId !== input.syntheticPatientId,
    )
  ) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
  }
  const appointments: HealthieAppointmentRecord[] = [];
  const seen = new Set<string>();
  const cursors = new Set<string>();
  let after: string | null = null;
  for (let page = 0; page < 4; page++) {
    const result = await source.appointments(
      config,
      { ...input, after },
      signal,
    );
    if (result.kind !== "PAGE") return result;
    for (const appointment of result.appointments) {
      if (
        appointment.externalPatientId !== context.patient.externalId ||
        seen.has(appointment.externalId)
      ) {
        return { kind: "REVIEW", reason: "PAGINATION_CONFLICT" };
      }
      seen.add(appointment.externalId);
      appointments.push(appointment);
    }
    after = result.nextCursor;
    if (after === null) {
      return {
        kind: "BATCH",
        patient: context.patient,
        policies: context.policies,
        appointments,
      };
    }
    if (cursors.has(after)) {
      return { kind: "REVIEW", reason: "PAGINATION_CONFLICT" };
    }
    cursors.add(after);
  }
  return { kind: "REVIEW", reason: "PAGINATION_LIMIT" };
}

// Diagnostic output must never contain source identifiers or clinical data.
export async function checkHealthieSandboxReads(
  config: HealthieSandboxConfig,
  input: ReadInput,
  source: HealthieBatchReaders = readers,
): Promise<HealthieReadCheck> {
  const batch = await collectHealthieSandboxBatch(config, input, source);
  if (batch.kind !== "BATCH") return batch;
  if (
    !batch.patient.active ||
    batch.policies.length === 0 ||
    batch.appointments.length === 0
  ) {
    return { kind: "REVIEW", reason: "FIXTURE_INCOMPLETE" };
  }
  return {
    kind: "READ_COMPLETE",
    appointments: batch.appointments.length,
    policies: batch.policies.length,
    activePatient: batch.patient.active,
  };
}
