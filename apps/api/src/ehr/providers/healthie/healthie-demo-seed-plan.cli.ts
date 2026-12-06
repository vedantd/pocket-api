import {
  discoverHealthieSeedGroup,
  executeHealthieDemoSeed,
  inspectHealthieSeedReadiness,
  readHealthieSandboxConfig,
  verifyEmptyHealthieDemoGroup,
  readHealthieDemoRoster,
} from "./healthie.client";
import { healthieDemoSeedPlan } from "./healthie-demo-seed-plan";

async function main() {
  const env = process.env;
  if (process.argv.includes("--execute")) {
    const counts = await executeHealthieDemoSeed(env);
    console.log(JSON.stringify({ kind: "SEEDED", ...counts }));
    return;
  }
  const config = readHealthieSandboxConfig(env);
  if (
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_DEMO_COHORT_CONFIRMED !== "true" ||
    env.HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED !== "false" ||
    env.COVERAGE_PROVIDER !== "mock"
  ) {
    throw new Error("Synthetic mock-only cohort required");
  }
  if (process.argv.includes("--discover-preflight")) {
    const organizationId = env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ?? "";
    const group = await discoverHealthieSeedGroup(config, organizationId);
    if (
      group.kind !== "GROUP_FOUND" ||
      !group.empty ||
      !group.onboardingDisabled ||
      !group.recurringFormsDisabled
    ) {
      throw new Error("Dedicated empty group not confirmed");
    }
    const scope = {
      organizationId,
      providerId: group.providerId,
      groupId: group.groupId,
    };
    const typeId = env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID ?? "";
    const plan = healthieDemoSeedPlan(
      scope.groupId,
      scope.providerId,
      typeId,
      env.HEALTHIE_DEMO_SEED_START_DAY ?? "",
      [
        env.HEALTHIE_DEMO_SEED_PLAN_A ?? "",
        env.HEALTHIE_DEMO_SEED_PLAN_B ?? "",
      ],
    );
    const emptyGroup = await verifyEmptyHealthieDemoGroup(config, scope);
    const roster = await readHealthieDemoRoster(config, {
      expectedOrganizationId: organizationId,
      groupId: scope.groupId,
    });
    const settings = await inspectHealthieSeedReadiness(config, {
      organizationId,
      providerId: scope.providerId,
      typeId,
    });
    console.log(
      JSON.stringify({
        kind: "PREFLIGHT",
        emptyGroup,
        emptyRoster: roster.kind === "ROSTER" && roster.patientIds.length === 0,
        patients: plan.length,
        policies: plan.length,
        appointments: plan.flatMap((item) => item.appointments).length,
        settings,
      }),
    );
    if (
      !emptyGroup ||
      roster.kind !== "ROSTER" ||
      roster.patientIds.length ||
      settings.kind !== "READINESS"
    ) {
      process.exitCode = 1;
    }
    return;
  }
  const scope = {
    organizationId: env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ?? "",
    providerId: env.HEALTHIE_DEMO_SEED_PROVIDER_ID ?? "",
    groupId: env.HEALTHIE_DEMO_GROUP_ID ?? "",
  };
  const plan = healthieDemoSeedPlan(
    scope.groupId,
    scope.providerId,
    env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID ?? "",
    env.HEALTHIE_DEMO_SEED_START_DAY ?? "",
    [env.HEALTHIE_DEMO_SEED_PLAN_A ?? "", env.HEALTHIE_DEMO_SEED_PLAN_B ?? ""],
  );
  if (!(await verifyEmptyHealthieDemoGroup(config, scope))) {
    throw new Error("Demo group preflight refused");
  }
  // Only synthetic proposed records; no external response data or credentials.
  console.log(JSON.stringify({ kind: "PLAN_ONLY", scope, plan }, null, 2));
}

if (require.main === module) {
  void main().catch(() => {
    console.error(
      "Healthie seed refused or failed. If execution was requested, reconcile the group before retrying.",
    );
    process.exitCode = 1;
  });
}
