import { approvedHealthieFixture } from "./healthie-approved-fixture";
import { readHealthieSandboxConfig } from "./healthie.client";
import {
  checkHealthieSandboxReads,
  collectHealthieSandboxBatch,
} from "./healthie-read-check";
import { assessHealthieStediFixture } from "./healthie-stedi-acceptance";

async function main() {
  const config = readHealthieSandboxConfig(process.env);
  const fixture = approvedHealthieFixture(process.env, process.argv.slice(2));
  if (process.env.HEALTHIE_STEDI_ACCEPTANCE === "true") {
    const expectedServiceDate = process.env.HEALTHIE_STEDI_SERVICE_DATE ?? "";
    const timeZone = process.env.HEALTHIE_STEDI_TIME_ZONE ?? "";
    if (!expectedServiceDate || !timeZone) {
      throw new Error("Explicit combined fixture date and time zone required");
    }
    const batch = await collectHealthieSandboxBatch(config, fixture);
    if (batch.kind !== "BATCH") {
      console.error("Healthie combined fixture check: " + batch.reason);
      process.exitCode = 1;
      return;
    }
    const acceptance = await assessHealthieStediFixture(
      batch,
      new Date(),
      expectedServiceDate,
      timeZone,
      process.env.STEDI_SANDBOX_FIXTURE,
    );
    if (acceptance.kind !== "READY") {
      console.error("Healthie combined fixture check: " + acceptance.reason);
      process.exitCode = 1;
      return;
    }
    console.log(
      "Healthie combined fixture check: READY " +
        JSON.stringify({
          eligibleAppointments: acceptance.eligibleAppointments,
        }),
    );
    return;
  }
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
