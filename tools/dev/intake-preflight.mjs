import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

// Run the same adapter as intake, but prohibit every Healthie mutation.
// Only a single Stedi test request is permitted after a real slot is found.
export async function runIntakePreflight(env, adapters, now = new Date()) {
  if (
    env.NODE_ENV !== "development" ||
    env.HEALTHIE_SANDBOX_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED !== "true" ||
    env.HEALTHIE_INTAKE_WRITE_ENABLED !== "true" ||
    env.HEALTHIE_INTAKE_STEDI_ENABLED !== "true" ||
    env.HEALTHIE_LOCAL_HTTP_ENABLED !== "true" ||
    env.COVERAGE_PROVIDER !== "stedi-sandbox" ||
    env.STEDI_SANDBOX_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID !== "451652" ||
    !/^test_[!-~]+$/.test(env.STEDI_API_KEY ?? "") ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(env.HEALTHIE_INTAKE_STEDI_PLAN_ID ?? "") ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(env.HEALTHIE_DEMO_GROUP_ID ?? "") ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(env.HEALTHIE_DEMO_SEED_PROVIDER_ID ?? "") ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID ?? "")
  ) {
    return { kind: "REVIEW", checkpoint: "CONFIGURATION" };
  }
  const start = env.HEALTHIE_INTAKE_PREFLIGHT_START ?? "";
  const end = env.HEALTHIE_INTAKE_PREFLIGHT_END ?? "";
  if (
    !Number.isFinite(Date.parse(start)) ||
    !Number.isFinite(Date.parse(end)) ||
    Date.parse(start) <= now.getTime() ||
    Date.parse(end) <= Date.parse(start) ||
    Date.parse(end) - Date.parse(start) > 86400000 ||
    Date.parse(end) - now.getTime() > 31 * 86400000
  ) {
    return { kind: "REVIEW", checkpoint: "PROSPECTIVE_WINDOW" };
  }
  const { STEDI_API_KEY: stediKey, ...healthieEnv } = env;
  const config = adapters.readHealthieSandboxConfig(healthieEnv);
  const group = await adapters.discoverHealthieSeedGroup(
    config,
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID,
  );
  if (
    group.kind !== "GROUP_FOUND" ||
    group.groupId !== env.HEALTHIE_DEMO_GROUP_ID ||
    group.providerId !== env.HEALTHIE_DEMO_SEED_PROVIDER_ID ||
    !group.onboardingDisabled ||
    !group.recurringFormsDisabled
  ) {
    return { kind: "REVIEW", checkpoint: "HEALTHIE_GROUP" };
  }
  const readiness = await adapters.inspectHealthieSeedReadiness(config, {
    organizationId: env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID,
    providerId: group.providerId,
    typeId: env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID,
  });
  if (
    readiness.kind !== "READINESS" ||
    Object.entries(readiness).some(
      ([key, value]) => key !== "kind" && value !== true,
    )
  ) {
    return { kind: "REVIEW", checkpoint: "HEALTHIE_NOTIFICATION_SETTINGS" };
  }
  const result = await adapters.listHealthieIntakeSlots(
    healthieEnv,
    start,
    end,
  );
  const slot = result.kind === "SLOTS" ? result.slots[0] : null;
  if (!slot) {
    return { kind: "REVIEW", checkpoint: "HEALTHIE_AVAILABILITY" };
  }
  const serviceDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(slot.startsAt));
  const coverage = await adapters.checkStediSandboxCoverage(
    stediKey,
    serviceDate,
  );
  return {
    kind: coverage === "ACTIVE" ? "PREFLIGHT_PASSED" : "REVIEW",
    checkpoint: "STEDI_DATED_COVERAGE",
    serviceDate,
    coverage,
  };
}

async function main() {
  const healthie = require("../../apps/api/dist/ehr/providers/healthie/healthie.client.js");
  const stedi = require("../../apps/api/dist/worker/stedi-sandbox-check.js");
  const readOnly = async (url, options) => {
    const body = JSON.parse(options.body);
    if (
      url !== "https://staging-api.gethealthie.com/graphql" ||
      typeof body.query !== "string" ||
      !/^query\s+ClearCheck/.test(body.query.trim()) ||
      /\bmutation\b/.test(body.query)
    ) {
      throw new Error("Only bounded Healthie reads are permitted");
    }
    return fetch(url, { ...options, redirect: "error" });
  };
  let calls = 0;
  const result = await runIntakePreflight(process.env, {
    readHealthieSandboxConfig: healthie.readHealthieSandboxConfig,
    discoverHealthieSeedGroup: (config, org) =>
      healthie.discoverHealthieSeedGroup(config, org, readOnly),
    inspectHealthieSeedReadiness: (config, scope) =>
      healthie.inspectHealthieSeedReadiness(config, scope, readOnly),
    listHealthieIntakeSlots: (env, start, end) =>
      healthie.listHealthieIntakeSlots(env, start, end, readOnly),
    checkStediSandboxCoverage: (key, date) =>
      stedi.checkStediSandboxCoverage(key, date, async (url, options) => {
        if (
          calls !== 0 ||
          url !== "https://healthcare.us.stedi.com/2026-06-01/eligibility-check"
        ) {
          throw new Error("Unexpected test dispatch");
        }
        calls++;
        return fetch(url, { ...options, redirect: "error" });
      }),
  });
  console.log(JSON.stringify(result));
  if (result.kind !== "PREFLIGHT_PASSED") process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main().catch(() => {
    console.error("Intake preflight refused; no success asserted.");
    process.exitCode = 1;
  });
}
