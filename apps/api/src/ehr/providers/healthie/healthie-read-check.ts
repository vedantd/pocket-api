import type {
  HealthieAppointmentPage,
  HealthieAppointmentPageInput,
  HealthiePatientPolicies,
  HealthieSandboxConfig,
} from "./healthie.client";
import {
  readHealthieAppointmentPage,
  readHealthiePatientPolicies,
} from "./healthie.client";

type ReadInput = Omit<HealthieAppointmentPageInput, "after">;
type Failure =
  | Extract<HealthieAppointmentPage, { kind: "REVIEW" }>
  | Extract<HealthiePatientPolicies, { kind: "REVIEW" }>
  | { kind: "REVIEW"; reason: "PAGINATION_LIMIT" | "PAGINATION_CONFLICT" };

export type HealthieReadCheck =
  | Failure
  | {
      kind: "READ_COMPLETE";
      appointments: number;
      policies: number;
      activePatient: boolean;
    };

interface Readers {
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

const readers: Readers = {
  patient: (config, input, signal) =>
    readHealthiePatientPolicies(config, input, fetch, signal),
  appointments: (config, input, signal) =>
    readHealthieAppointmentPage(config, input, fetch, signal),
};

// Diagnostic only. Count validated records, never emit source IDs, clinical
// data, raw response bodies, or a claim of successful eligibility.
export async function checkHealthieSandboxReads(
  config: HealthieSandboxConfig,
  input: ReadInput,
  source: Readers = readers,
): Promise<HealthieReadCheck> {
  const signal = AbortSignal.timeout(45000);
  const context = await source.patient(config, input, signal);
  if (context.kind !== "READ") return context;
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
    }
    after = result.nextCursor;
    if (after === null) {
      return {
        kind: "READ_COMPLETE",
        appointments: seen.size,
        policies: context.policies.length,
        activePatient: context.patient.active,
      };
    }
    if (cursors.has(after)) {
      return { kind: "REVIEW", reason: "PAGINATION_CONFLICT" };
    }
    cursors.add(after);
  }
  return { kind: "REVIEW", reason: "PAGINATION_LIMIT" };
}
