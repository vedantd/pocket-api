import { readSandboxKey } from "./stedi-sandbox-cli";
import { checkStediSandboxCoverage } from "./stedi-sandbox-check";

async function main() {
  const key = readSandboxKey(process.env);
  const serviceDate =
    process.env.STEDI_SANDBOX_SERVICE_DATE ??
    new Date().toISOString().slice(0, 10);
  const result = await checkStediSandboxCoverage(
    key,
    serviceDate,
    fetch,
    (reason) => console.log("Stedi sandbox diagnostic: " + reason),
    process.env.STEDI_SANDBOX_FIXTURE,
  );
  // No member information, provider reference or raw response in CI.
  console.log("Stedi synthetic coverage: " + result);
  if (result !== "ACTIVE") process.exitCode = 1;
}

if (require.main === module) {
  void main().catch(() => {
    console.error("Stedi sandbox check refused or failed.");
    process.exitCode = 1;
  });
}
