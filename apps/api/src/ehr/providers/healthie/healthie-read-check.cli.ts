import { readHealthieSandboxConfig } from "./healthie.client";
import { checkHealthieSandboxReads } from "./healthie-read-check";

async function main() {
  const config = readHealthieSandboxConfig(process.env);
  const [expectedOrganizationId, syntheticPatientId, start, end, ...extra] =
    process.argv.slice(2);
  if (
    !expectedOrganizationId ||
    !syntheticPatientId ||
    !start ||
    !end ||
    extra.length
  ) {
    throw new Error("Four scope arguments required");
  }
  const result = await checkHealthieSandboxReads(config, {
    expectedOrganizationId,
    syntheticPatientId,
    start,
    end,
  });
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
