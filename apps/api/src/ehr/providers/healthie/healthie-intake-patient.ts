import type { TenantDatabase } from "../../../database/tenant-database";
import {
  dispatchHealthieIntakePatientOnce,
  reconcileHealthieIntakePatient,
} from "./healthie.client";
import { readHealthieConnectionScope } from "./healthie-context";
import { createHealthieSandboxCredentialResolver } from "./healthie-credential";
import { allowIntakeStediSandbox } from "./healthie-intake-fixture";
import { HealthieIntakePatientStore } from "./healthie-intake-patient-store";

// Internal local synthetic command. No controller, autonomous worker or
// arbitrary credential reference. Do not expose until the intake API and
// sandbox acceptance gates are implemented.
export async function exportHealthieIntakePatient(
  tenant: TenantDatabase,
  actor: string,
  org: string,
  connectionId: string,
  patientId: string,
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
) {
  const scope = await readHealthieConnectionScope(
    tenant,
    actor,
    org,
    connectionId,
  );
  const credential = await createHealthieSandboxCredentialResolver(env)(
    org,
    scope.credentialReference,
  );
  if (
    !credential ||
    (env.COVERAGE_PROVIDER === "stedi-sandbox" &&
      !allowIntakeStediSandbox(env)) ||
    env.HEALTHIE_INTAKE_WRITE_ENABLED !== "true" ||
    env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID !== scope.externalOrganizationId
  ) {
    return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" } as const;
  }
  const store = new HealthieIntakePatientStore(
    tenant,
    allowIntakeStediSandbox(env),
  );
  const reservation = await store.reserve(actor, org, scope, patientId);
  if (reservation.kind === "LINKED") return reservation;

  // The reservation transaction has committed. A crash, revoked membership,
  // or ambiguous provider result cannot create another dispatch permission.
  const operation = reservation.input;
  try {
    const result =
      reservation.kind === "DISPATCH"
        ? await dispatchHealthieIntakePatientOnce(env, operation, transport)
        : await reconcileHealthieIntakePatient(env, operation, transport);
    if (
      result.kind === "CONFIRMED" &&
      (await store.confirm(
        actor,
        org,
        scope,
        operation.operationId,
        result.externalPatientId,
      ))
    ) {
      return {
        kind: "LINKED",
        externalPatientId: result.externalPatientId,
      } as const;
    }
  } catch {
    // Never retry remote writes after a potentially committed dispatch.
    // Persist review if authorization and the database still permit it.
  }
  await store.markReview(actor, org, scope, operation.operationId);
  return { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" } as const;
}
