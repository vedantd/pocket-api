import { STEDI_SANDBOX_FIXTURE } from "../../../verifications/stedi-synthetic-fixture";

// Outbound test mode is separate from historical inbound acceptance.
// Keep disabled until an operator has validated the prospective fixture
// and selected its isolated Healthie plan. No API keys in this helper.
export function allowIntakeStediSandbox(env: NodeJS.ProcessEnv): boolean {
  return (
    env.NODE_ENV === "development" &&
    env.HEALTHIE_LOCAL_HTTP_ENABLED === "true" &&
    env.HEALTHIE_SANDBOX_CONFIRMED === "true" &&
    env.HEALTHIE_INTAKE_WRITE_ENABLED === "true" &&
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED === "true" &&
    env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED === "true" &&
    env.HEALTHIE_INTAKE_STEDI_ENABLED === "true" &&
    env.COVERAGE_PROVIDER === "stedi-sandbox" &&
    env.STEDI_SANDBOX_CONFIRMED === "true" &&
    typeof env.HEALTHIE_INTAKE_STEDI_PLAN_ID === "string" &&
    /^[A-Za-z0-9.-]{1,64}$/.test(env.HEALTHIE_INTAKE_STEDI_PLAN_ID)
  );
}

export function isIntakeStediIdentity(input: {
  firstName: string;
  lastName?: string;
  dateOfBirth: string;
}): boolean {
  return (
    input.firstName === STEDI_SANDBOX_FIXTURE.firstName &&
    input.lastName === STEDI_SANDBOX_FIXTURE.lastName &&
    input.dateOfBirth === STEDI_SANDBOX_FIXTURE.dateOfBirth
  );
}

export function intakeLastName(input: { lastName?: string }): string {
  return input.lastName ?? "Demo";
}

export function approvedIntakeIdentity(
  env: NodeJS.ProcessEnv,
  input: { firstName: string; lastName?: string; dateOfBirth: string },
): boolean {
  if (env.COVERAGE_PROVIDER === "stedi-sandbox") {
    return allowIntakeStediSandbox(env) && isIntakeStediIdentity(input);
  }
  return intakeLastName(input) === "Demo";
}

export function approvedIntakePolicy(
  env: NodeJS.ProcessEnv,
  input: {
    patient: { firstName: string; lastName?: string; dateOfBirth: string };
    externalPlanId: string;
    memberId: string;
  },
): boolean {
  if (!approvedIntakeIdentity(env, input.patient)) return false;
  if (env.COVERAGE_PROVIDER === "stedi-sandbox") {
    return (
      input.externalPlanId === env.HEALTHIE_INTAKE_STEDI_PLAN_ID &&
      input.memberId === STEDI_SANDBOX_FIXTURE.memberId
    );
  }
  return (
    [env.HEALTHIE_DEMO_SEED_PLAN_A, env.HEALTHIE_DEMO_SEED_PLAN_B].includes(
      input.externalPlanId,
    ) &&
    ["TEST-ACTIVE", "TEST-INACTIVE", "TEST-UNKNOWN", "TEST-UNCERTAIN"].includes(
      input.memberId,
    )
  );
}
