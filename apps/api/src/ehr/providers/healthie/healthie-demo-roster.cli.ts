import {
  readHealthieDemoRoster,
  readHealthieSandboxConfig,
} from "./healthie.client";

async function main() {
  const env = process.env;
  const config = readHealthieSandboxConfig(env);
  if (
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_DEMO_COHORT_CONFIRMED !== "true" ||
    !env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ||
    !env.HEALTHIE_DEMO_GROUP_ID
  ) {
    throw new Error("Explicit synthetic demo cohort required");
  }
  const result = await readHealthieDemoRoster(config, {
    expectedOrganizationId: env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID,
    groupId: env.HEALTHIE_DEMO_GROUP_ID,
  });
  if (result.kind !== "ROSTER") {
    console.error("Healthie demo roster: " + result.reason);
    process.exitCode = 1;
    return;
  }
  console.log("Healthie demo roster: READY count=" + result.patientIds.length);
}

if (require.main === module) {
  void main().catch(() => {
    console.error("Healthie demo roster refused or failed.");
    process.exitCode = 1;
  });
}
