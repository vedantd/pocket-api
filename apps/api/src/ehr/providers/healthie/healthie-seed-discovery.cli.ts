import {
  discoverHealthieSeedGroup,
  ensureHealthieDemoGroup,
  ensureHealthieDemoType,
  readHealthieSandboxConfig,
} from "./healthie.client";

async function main() {
  const env = process.env;
  if (process.argv.includes("--create-demo-type")) {
    const result = await ensureHealthieDemoType(env);
    if (result.kind === "TYPE_READY") {
      console.log("Healthie demo type: READY " + JSON.stringify(result));
    } else {
      console.error(
        "Healthie demo type: " +
          JSON.stringify({
            reason: result.reason,
            ...("rejectedFields" in result
              ? { rejectedFields: result.rejectedFields }
              : {}),
          }),
      );
      process.exitCode = 1;
    }
    return;
  }
  if (process.argv.includes("--create-empty-group")) {
    const result = await ensureHealthieDemoGroup(env);
    console.log("Healthie seed group preparation: " + JSON.stringify(result));
    if (result.kind === "REVIEW") process.exitCode = 1;
    return;
  }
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
