import { canonicalSourceRevision } from "../../domain/source-revision";
import type { HealthieAppointmentPageInput } from "./healthie.client";

type Fixture = Omit<HealthieAppointmentPageInput, "after">;

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(value);
}

function utcSecond(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value) &&
    canonicalSourceRevision(value) !== null
  );
}

// Separate operator attestation from API-key configuration. No network,
// credential retrieval, or arbitrary patient discovery is performed here.
export function approvedHealthieFixture(
  env: NodeJS.ProcessEnv,
  args: readonly string[],
): Fixture {
  const [expectedOrganizationId, syntheticPatientId, start, end] = args;
  if (
    env.NODE_ENV !== "development" ||
    env.HEALTHIE_SANDBOX_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    args.length !== 4 ||
    !identifier(expectedOrganizationId) ||
    !identifier(syntheticPatientId) ||
    expectedOrganizationId !== env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ||
    syntheticPatientId !== env.HEALTHIE_SYNTHETIC_PATIENT_ID ||
    !utcSecond(start) ||
    !utcSecond(end) ||
    Date.parse(end) <= Date.parse(start) ||
    Date.parse(end) - Date.parse(start) > 31 * 86400000
  ) {
    throw new Error("Explicit approved synthetic Healthie fixture required");
  }
  return { expectedOrganizationId, syntheticPatientId, start, end };
}
