import type { TenantDatabase } from "../../../database/tenant-database";
import {
  dispatchHealthieIntakePolicyOnce,
  reconcileHealthieIntakePolicy,
} from "./healthie.client";
import { readHealthieConnectionScope } from "./healthie-context";
import { createHealthieSandboxCredentialResolver } from "./healthie-credential";
import { allowIntakeStediSandbox } from "./healthie-intake-fixture";
import { exportHealthieIntakePatient } from "./healthie-intake-patient";
import { HealthieIntakePolicyStore } from "./healthie-intake-policy-store";

// Internal synthetic intake command. No credentials or provider IDs are
// accepted from a browser. The configured plan is also verified in the
// tenant's mapping table before a dispatch reservation is committed.
export async function exportHealthieIntakePolicy(
  tenant: TenantDatabase,
  actor: string,
  org: string,
  connectionId: string,
  patientId: string,
  policyId: string,
  plan: string,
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
    env.HEALTHIE_INTAKE_WRITE_ENABLED !== "true" ||
    env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID !== scope.externalOrganizationId ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(plan) ||
    !(env.COVERAGE_PROVIDER === "stedi-sandbox"
      ? allowIntakeStediSandbox(env) &&
        plan === env.HEALTHIE_INTAKE_STEDI_PLAN_ID
      : [env.HEALTHIE_DEMO_SEED_PLAN_A, env.HEALTHIE_DEMO_SEED_PLAN_B].includes(
          plan,
        ))
  ) {
    return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" } as const;
  }
  const store = new HealthieIntakePolicyStore(
    tenant,
    allowIntakeStediSandbox(env),
  );
  const reservation = await store.reserve(
    actor,
    org,
    scope,
    patientId,
    policyId,
    plan,
  );
  if (reservation.kind === "LINKED") return reservation;
  try {
    const result =
      reservation.kind === "DISPATCH"
        ? await dispatchHealthieIntakePolicyOnce(
            env,
            reservation.input,
            transport,
          )
        : await reconcileHealthieIntakePolicy(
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
        reservation.operationId,
        result.externalPolicyId,
      ))
    ) {
      return {
        kind: "LINKED",
        externalPolicyId: result.externalPolicyId,
      } as const;
    }
  } catch {
    // A possibly committed remote mutation must not be repeated.
  }
  await store.markReview(actor, org, scope, reservation.operationId);
  return { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" } as const;
}

// Sequential resumable stages. A policy is never dispatched until the
// patient link is independently confirmed. The caller can display which
// stage needs attention without claiming a rollback of a confirmed write.
export async function exportHealthieIntakePatientAndPolicy(
  tenant: TenantDatabase,
  actor: string,
  org: string,
  connectionId: string,
  patientId: string,
  policyId: string,
  plan: string,
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
) {
  const patient = await exportHealthieIntakePatient(
    tenant,
    actor,
    org,
    connectionId,
    patientId,
    env,
    transport,
  );
  if (patient.kind !== "LINKED") {
    return {
      kind: "REVIEW",
      stage: "PATIENT",
      reason: patient.reason,
    } as const;
  }
  const policy = await exportHealthieIntakePolicy(
    tenant,
    actor,
    org,
    connectionId,
    patientId,
    policyId,
    plan,
    env,
    transport,
  );
  if (policy.kind !== "LINKED") {
    return { kind: "REVIEW", stage: "POLICY", reason: policy.reason } as const;
  }
  return {
    kind: "LINKED",
    externalPatientId: patient.externalPatientId,
    externalPolicyId: policy.externalPolicyId,
  } as const;
}
