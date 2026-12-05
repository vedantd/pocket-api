import { approvedHealthieFixture } from "./healthie-approved-fixture";
import { readHealthieSandboxConfig } from "./healthie.client";
import { checkHealthieSandboxReads } from "./healthie-read-check";

async function main() {
  const config = readHealthieSandboxConfig(process.env);
  const fixture = approvedHealthieFixture(process.env, process.argv.slice(2));
  const result = await checkHealthieSandboxReads(config, fixture);
  if (result.kind === "REVIEW") {
    console.error("Healthie sandbox read check: " + result.reason);
    process.exitCode = 1;
    return;
  }
  console.log(
    "Healthie sandbox read check: READ_COMPLETE " +
      JSON.stringify({
        appointments: result.appointments,
        policies: result.policies,
        activePatient: result.activePatient,
      }),
  );
}

if (require.main === module) {
  void main().catch(() => {
    console.error("Healthie sandbox read check refused or failed.");
    process.exitCode = 1;
  });
}
