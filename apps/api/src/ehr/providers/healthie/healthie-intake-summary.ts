import type { TenantDatabase } from "../../../database/tenant-database";
import {
  dispatchHealthieIntakeSummaryOnce,
  reconcileHealthieIntakeSummary,
} from "./healthie.client";
import { readHealthieConnectionScope } from "./healthie-context";
import { createHealthieSandboxCredentialResolver } from "./healthie-credential";
import { allowIntakeStediSandbox } from "./healthie-intake-fixture";
import { HealthieIntakeSummaryStore } from "./healthie-intake-summary-store";

// Internal command accepts only the persisted verification identifier.
// No caller-supplied coverage state, document body or recipient.
export async function exportHealthieIntakeSummary(
  tenant: TenantDatabase,
  actor: string,
  org: string,
  connectionId: string,
  verificationId: string,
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
  const type = env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID;
  if (
    !credential ||
    env.HEALTHIE_INTAKE_WRITE_ENABLED !== "true" ||
    env.HEALTHIE_INTAKE_SUMMARY_ENABLED !== "true" ||
    env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID !== scope.externalOrganizationId ||
    (env.COVERAGE_PROVIDER !== "mock" && !allowIntakeStediSandbox(env)) ||
    !type ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(type)
  ) {
    return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" } as const;
  }
  const store = new HealthieIntakeSummaryStore(
    tenant,
    allowIntakeStediSandbox(env),
  );
  const reservation = await store.reserve(
    actor,
    org,
    scope,
    verificationId,
    type,
  );
  if (reservation.kind === "LINKED") return reservation;
  try {
    const result =
      reservation.kind === "DISPATCH"
        ? await dispatchHealthieIntakeSummaryOnce(
            env,
            reservation.input,
            transport,
          )
        : await reconcileHealthieIntakeSummary(
            env,
            reservation.input,
            transport,
          );
    if (
      result.kind === "CONFIRMED" &&
      (await store.confirm(
        actor,
        org,
        scope,
        verificationId,
        type,
        result.externalDocumentId,
      ))
    ) {
      return {
        kind: "LINKED",
        externalDocumentId: result.externalDocumentId,
      } as const;
    }
  } catch {
    // Preserve the reservation: remote document creation may have committed.
  }
  await store.markReview(actor, org, scope, verificationId);
  return { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" } as const;
}
