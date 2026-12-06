import {
  executeHealthieDemoSeed,
  readHealthieSandboxConfig,
  verifyEmptyHealthieDemoGroup,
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
