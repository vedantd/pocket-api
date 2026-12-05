import { checkStediPublishedFixture } from "./stedi-published-fixture";
import { readSandboxKey } from "./stedi-sandbox-cli";

async function main() {
  const result = await checkStediPublishedFixture(readSandboxKey(process.env));
  console.log("Stedi published fixture acceptance: " + result);
  if (result !== "FIXTURE_ACCEPTED") process.exitCode = 1;
}

if (require.main === module) {
  void main().catch(() => {
    console.error("Stedi published fixture check refused.");
    process.exitCode = 1;
  });
}
