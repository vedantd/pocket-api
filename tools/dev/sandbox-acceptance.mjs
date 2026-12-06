import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readTrustedEnvFile, resolveLocalValue } from "./local-env.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

class ConfigurationError extends Error {}

export function planSandboxAcceptance(processEnv, fileEnv, liveStedi = false) {
  const value = (key) => resolveLocalValue(key, processEnv, fileEnv);
  const required = (key) => {
    const result = value(key);
    if (!result)
      throw new ConfigurationError("Missing required configuration: " + key);
    return result;
  };
  const confirmed = (key) => {
    if (value(key) !== "true") {
      throw new ConfigurationError("Explicit confirmation required: " + key);
    }
    return "true";
  };
  const fixture = value("STEDI_SANDBOX_FIXTURE") || "uhc";
  if (!["uhc", "cigna"].includes(fixture)) {
    throw new ConfigurationError("Unsupported Stedi synthetic fixture");
  }
  const serviceDate = required("HEALTHIE_STEDI_SERVICE_DATE");
  if (fixture === "cigna" && serviceDate !== "2024-06-17") {
    throw new ConfigurationError(
      "Cigna requires its approved historical service date",
    );
  }
  const timeZone = required("HEALTHIE_STEDI_TIME_ZONE");
  const organization = required("HEALTHIE_SYNTHETIC_ORGANIZATION_ID");
  const patient = required("HEALTHIE_SYNTHETIC_PATIENT_ID");
  if (
    fixture === "cigna" &&
    (organization !== "451652" ||
      patient !== "6919459" ||
      timeZone !== "America/New_York")
  ) {
    throw new ConfigurationError(
      "Cigna requires its approved Healthie fixture and time zone",
    );
  }
  const shard = value("HEALTHIE_AUTHORIZATION_SHARD");
  const healthie = {
    name: "Healthie combined fixture preflight",
    args: [
      "apps/api/dist/ehr/providers/healthie/healthie-read-check.cli.js",
      organization,
      patient,
      required("HEALTHIE_LOCAL_SYNC_START"),
      required("HEALTHIE_LOCAL_SYNC_END"),
    ],
    env: {
      NODE_ENV: "development",
      HEALTHIE_SANDBOX_CONFIRMED: confirmed("HEALTHIE_SANDBOX_CONFIRMED"),
      HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: confirmed(
        "HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED",
      ),
      HEALTHIE_SYNTHETIC_ORGANIZATION_ID: organization,
      HEALTHIE_SYNTHETIC_PATIENT_ID: patient,
      HEALTHIE_API_KEY: required("HEALTHIE_API_KEY"),
      HEALTHIE_STEDI_ACCEPTANCE: "true",
      HEALTHIE_STEDI_SERVICE_DATE: serviceDate,
      ...(fixture === "cigna" ? { STEDI_SANDBOX_FIXTURE: fixture } : {}),
      HEALTHIE_STEDI_TIME_ZONE: timeZone,
      ...(shard ? { HEALTHIE_AUTHORIZATION_SHARD: shard } : {}),
    },
  };
  if (!liveStedi) return [healthie];
  return [
    healthie,
    {
      name: "Stedi dated synthetic coverage",
      args: ["apps/api/dist/worker/stedi-sandbox-check.cli.js"],
      env: {
        NODE_ENV: "development",
        STEDI_SANDBOX_CONFIRMED: confirmed("STEDI_SANDBOX_CONFIRMED"),
        STEDI_API_KEY: required("STEDI_API_KEY"),
        STEDI_SANDBOX_SERVICE_DATE: serviceDate,
        ...(fixture === "cigna" ? { STEDI_SANDBOX_FIXTURE: fixture } : {}),
      },
    },
  ];
}

export function runSandboxAcceptance(steps, run) {
  for (const step of steps) {
    if (!run(step)) return false;
  }
  return true;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--live-stedi")) {
    throw new ConfigurationError(
      "Usage: node tools/dev/sandbox-acceptance.mjs [--live-stedi]",
    );
  }
  const liveStedi = args.length === 1;
  const steps = planSandboxAcceptance(
    process.env,
    readTrustedEnvFile(resolve(root, "apps/api/.env")),
    liveStedi,
  );
  const success = runSandboxAcceptance(steps, (step) => {
    console.log("Running " + step.name);
    const result = spawnSync(process.execPath, step.args, {
      cwd: root,
      env: step.env,
      stdio: "inherit",
      timeout: 60000,
    });
    if (result.status === 0) return true;
    console.error(step.name + " failed; no subsequent check will run.");
    return false;
  });
  if (!success) {
    process.exitCode = 1;
    return;
  }
  console.log(
    liveStedi
      ? "Both provider checkpoints passed. Local lifecycle validation remains required."
      : "Healthie preflight passed. Stedi was not called.",
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main();
  } catch (error) {
    console.error(
      error instanceof ConfigurationError
        ? error.message
        : "Sandbox checkpoint refused.",
    );
    process.exitCode = 1;
  }
}
