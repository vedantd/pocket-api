import { appendFileSync } from "node:fs";
import {
  inspectHealthieOutboundPrerequisites,
  readHealthieSandboxConfig,
} from "./healthie.client";

async function main() {
  const env = process.env;
  if (env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true") {
    throw new Error("Sandbox attestation required");
  }
  const config = readHealthieSandboxConfig(env);
  const result = await inspectHealthieOutboundPrerequisites(
    config,
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ?? "",
  );
  console.log(JSON.stringify(result));
  if (result.kind !== "SLOT_FOUND") {
    process.exitCode = 1;
    return;
  }
  if (env.GITHUB_OUTPUT) {
    appendFileSync(
      env.GITHUB_OUTPUT,
      "service_date=" + result.serviceDate + "\n",
    );
  }
}

void main().catch(() => {
  console.error("Outbound read-only checkpoint refused");
  process.exitCode = 1;
});
