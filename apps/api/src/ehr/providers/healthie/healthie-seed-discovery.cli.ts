import {
  discoverHealthieSeedGroup,
  readHealthieSandboxConfig,
} from "./healthie.client";

async function main() {
  const env = process.env;
  const config = readHealthieSandboxConfig(env);
  if (env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true") {
    throw new Error("Explicit synthetic sandbox required");
  }
  const result = await discoverHealthieSeedGroup(
    config,
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ?? "",
  );
  if (result.kind === "REVIEW") {
    console.error("Healthie seed group discovery: " + result.reason);
    process.exitCode = 1;
    return;
  }
  // Only group readiness, no identifiers, credentials or patient records.
  console.log(
    "Healthie seed group discovery: " +
      JSON.stringify(
        result.kind === "GROUP_FOUND"
          ? {
              kind: result.kind,
              empty: result.empty,
              onboardingDisabled: result.onboardingDisabled,
              recurringFormsDisabled: result.recurringFormsDisabled,
            }
          : result,
      ),
  );
}

if (require.main === module) {
  void main().catch(() => {
    console.error("Healthie seed group discovery refused or failed.");
    process.exitCode = 1;
  });
}
