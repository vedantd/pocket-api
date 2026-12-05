import {
  probeHealthieSandbox,
  readHealthieSandboxConfig,
} from "./healthie.client";

async function main() {
  const config = readHealthieSandboxConfig(process.env);
  const result = await probeHealthieSandbox(config);
  // Deliberately omit account IDs, raw responses and credential values.
  console.log(
    "Healthie sandbox probe: " +
      (result.kind === "CONNECTED" ? result.kind : result.reason),
  );
  if (result.kind !== "CONNECTED") process.exitCode = 1;
}

if (require.main === module) {
  void main().catch(() => {
    console.error("Healthie sandbox probe refused. Check local configuration.");
    process.exitCode = 1;
  });
}
