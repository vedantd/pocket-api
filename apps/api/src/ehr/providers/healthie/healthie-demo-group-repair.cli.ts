import {
  readHealthieSandboxConfig,
  repairHealthieDemoTypeGroup,
} from "./healthie.client";

async function main() {
  readHealthieSandboxConfig(process.env);
  const result = await repairHealthieDemoTypeGroup(process.env);
  console.log(JSON.stringify(result));
  if (
    result.kind !== "GROUP_REPAIRED" &&
    result.kind !== "GROUP_ALREADY_CONFIRMED"
  ) {
    process.exitCode = 1;
  }
}

void main().catch(() => {
  console.error("Synthetic group repair refused");
  process.exitCode = 1;
});
