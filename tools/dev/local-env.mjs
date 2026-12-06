import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

/**
 * Parse a trusted, shell-compatible environment file without executing it.
 * Missing files resolve to an empty map so local setup remains optional.
 */
export function readTrustedEnvFile(path) {
  if (!existsSync(path)) return {};
  return parseEnv(readFileSync(path, "utf8"));
}

/**
 * Explicitly exported process values win, including empty strings.
 * File values fill gaps only when the process does not define the key.
 */
export function resolveLocalValue(key, processEnv, fileEnv, fallback = "") {
  if (Object.hasOwn(processEnv, key)) return processEnv[key] ?? fallback;
  if (Object.hasOwn(fileEnv, key)) return fileEnv[key] ?? fallback;
  return fallback;
}

export function resolveLocalConfig(processEnv, fileEnv) {
  const value = (key, fallback = "") =>
    resolveLocalValue(key, processEnv, fileEnv, fallback);
  return {
    coverageProvider: value("COVERAGE_PROVIDER", "mock"),
    googleClientId: value("GOOGLE_CLIENT_ID"),
    googleClientSecret: value("GOOGLE_CLIENT_SECRET"),
    stediApiKey: value("STEDI_API_KEY"),
    stediSandboxConfirmed: value("STEDI_SANDBOX_CONFIRMED"),
    healthieApiKey: value("HEALTHIE_API_KEY"),
    healthieSandboxConfirmed: value("HEALTHIE_SANDBOX_CONFIRMED"),
    healthieSyntheticFixtureConfirmed: value(
      "HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED",
    ),
    healthieSyntheticOrganizationId: value(
      "HEALTHIE_SYNTHETIC_ORGANIZATION_ID",
    ),
    healthieSyntheticPatientId: value("HEALTHIE_SYNTHETIC_PATIENT_ID"),
    healthieLocalOrganizationId: value("HEALTHIE_LOCAL_ORGANIZATION_ID"),
    healthieLocalCredentialReference: value(
      "HEALTHIE_LOCAL_CREDENTIAL_REFERENCE",
    ),
    healthieLocalHttpEnabled: value("HEALTHIE_LOCAL_HTTP_ENABLED", "false"),
    healthieLocalSyncEnabled: value("HEALTHIE_LOCAL_SYNC_ENABLED", "false"),
    healthieStediSandboxQueueEnabled: value(
      "HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED",
      "false",
    ),
    healthieLocalSyncStart: value("HEALTHIE_LOCAL_SYNC_START"),
    healthieLocalSyncEnd: value("HEALTHIE_LOCAL_SYNC_END"),
    healthieAuthorizationShard: value("HEALTHIE_AUTHORIZATION_SHARD"),
    healthieDemoCohortConfirmed: value(
      "HEALTHIE_DEMO_COHORT_CONFIRMED",
      "false",
    ),
    healthieDemoGroupId: value("HEALTHIE_DEMO_GROUP_ID"),
    healthieDemoAppointmentTypeId: value("HEALTHIE_DEMO_APPOINTMENT_TYPE_ID"),
    healthieDemoServiceType: value("HEALTHIE_DEMO_SERVICE_TYPE", "PT"),
    healthieDemoTimeZone: value("HEALTHIE_DEMO_TIME_ZONE", "America/New_York"),
    healthieIntakeWriteEnabled: value("HEALTHIE_INTAKE_WRITE_ENABLED", "false"),
    healthieIntakeSummaryEnabled: value(
      "HEALTHIE_INTAKE_SUMMARY_ENABLED",
      "false",
    ),
    healthieIntakeStediEnabled: value("HEALTHIE_INTAKE_STEDI_ENABLED", "false"),
    healthieIntakeStediPlanId: value("HEALTHIE_INTAKE_STEDI_PLAN_ID"),
    healthieDemoNotificationsIsolated: value(
      "HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED",
      "false",
    ),
    healthieDemoSeedProviderId: value("HEALTHIE_DEMO_SEED_PROVIDER_ID"),
    healthieDemoSeedPlanA: value("HEALTHIE_DEMO_SEED_PLAN_A"),
    healthieDemoSeedPlanB: value("HEALTHIE_DEMO_SEED_PLAN_B"),
  };
}

/**
 * API receives Google and gated Healthie credentials only.
 * Never receive Stedi keys or browser-facing NEXT_PUBLIC secrets.
 */
export function apiProcessEnv(config) {
  const env = {
    GOOGLE_CLIENT_ID: config.googleClientId,
    GOOGLE_CLIENT_SECRET: config.googleClientSecret,
  };
  if (config.healthieLocalHttpEnabled === "true") {
    env.HEALTHIE_LOCAL_HTTP_ENABLED = "true";
    env.HEALTHIE_API_KEY = config.healthieApiKey;
    env.HEALTHIE_SANDBOX_CONFIRMED = config.healthieSandboxConfirmed;
    env.HEALTHIE_LOCAL_ORGANIZATION_ID = config.healthieLocalOrganizationId;
    env.HEALTHIE_LOCAL_CREDENTIAL_REFERENCE =
      config.healthieLocalCredentialReference;
    if (config.healthieLocalSyncEnabled === "true") {
      env.HEALTHIE_LOCAL_SYNC_ENABLED = "true";
      env.HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED =
        config.healthieStediSandboxQueueEnabled;
      env.COVERAGE_PROVIDER = config.coverageProvider || "mock";
      env.STEDI_SANDBOX_CONFIRMED = config.stediSandboxConfirmed;
      env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED =
        config.healthieSyntheticFixtureConfirmed;
      env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID =
        config.healthieSyntheticOrganizationId;
      env.HEALTHIE_SYNTHETIC_PATIENT_ID = config.healthieSyntheticPatientId;
      env.HEALTHIE_LOCAL_SYNC_START = config.healthieLocalSyncStart;
      env.HEALTHIE_LOCAL_SYNC_END = config.healthieLocalSyncEnd;
      env.HEALTHIE_DEMO_COHORT_CONFIRMED = config.healthieDemoCohortConfirmed;
      if (config.healthieDemoCohortConfirmed === "true") {
        env.HEALTHIE_DEMO_GROUP_ID = config.healthieDemoGroupId;
        env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID =
          config.healthieDemoAppointmentTypeId;
        env.HEALTHIE_DEMO_SERVICE_TYPE = config.healthieDemoServiceType;
        env.HEALTHIE_DEMO_TIME_ZONE = config.healthieDemoTimeZone;
      }
    }
    // Intake is an outbound operation, independent of inbound sync.
    if (config.healthieIntakeWriteEnabled === "true") {
      Object.assign(env, {
        HEALTHIE_INTAKE_WRITE_ENABLED: "true",
        HEALTHIE_INTAKE_SUMMARY_ENABLED: config.healthieIntakeSummaryEnabled,
        HEALTHIE_INTAKE_STEDI_ENABLED: config.healthieIntakeStediEnabled,
        HEALTHIE_INTAKE_STEDI_PLAN_ID: config.healthieIntakeStediPlanId,
        HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED:
          config.healthieDemoNotificationsIsolated,
        HEALTHIE_DEMO_SEED_PROVIDER_ID: config.healthieDemoSeedProviderId,
        HEALTHIE_DEMO_SEED_PLAN_A: config.healthieDemoSeedPlanA,
        HEALTHIE_DEMO_SEED_PLAN_B: config.healthieDemoSeedPlanB,
        HEALTHIE_DEMO_GROUP_ID: config.healthieDemoGroupId,
        HEALTHIE_DEMO_APPOINTMENT_TYPE_ID: config.healthieDemoAppointmentTypeId,
        HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED:
          config.healthieSyntheticFixtureConfirmed,
        HEALTHIE_SYNTHETIC_ORGANIZATION_ID:
          config.healthieSyntheticOrganizationId,
        COVERAGE_PROVIDER: config.coverageProvider || "mock",
        STEDI_SANDBOX_CONFIRMED: config.stediSandboxConfirmed,
      });
    }
    if (config.healthieAuthorizationShard) {
      env.HEALTHIE_AUTHORIZATION_SHARD = config.healthieAuthorizationShard;
    }
  }
  assertNoForbiddenKeys(env, [
    "STEDI_API_KEY",
    "NEXT_PUBLIC_STEDI_API_KEY",
    "NEXT_PUBLIC_HEALTHIE_API_KEY",
    "NEXT_PUBLIC_GOOGLE_CLIENT_SECRET",
  ]);
  return env;
}

/**
 * Worker receives coverage provider settings and Stedi keys only when opted in.
 * Never receive Healthie or Google credentials.
 */
export function workerProcessEnv(config) {
  const env = {
    COVERAGE_PROVIDER: config.coverageProvider || "mock",
  };
  if (config.coverageProvider === "stedi-sandbox") {
    env.STEDI_API_KEY = config.stediApiKey;
    env.STEDI_SANDBOX_CONFIRMED = config.stediSandboxConfirmed;
  }
  assertNoForbiddenKeys(env, [
    "HEALTHIE_API_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "NEXT_PUBLIC_STEDI_API_KEY",
    "NEXT_PUBLIC_HEALTHIE_API_KEY",
  ]);
  return env;
}

/** Frontend receives no server secrets and no NEXT_PUBLIC credential mirrors. */
export function webProcessEnv() {
  const env = {
    API_INTERNAL_ORIGIN: "http://127.0.0.1:3001",
  };
  assertNoForbiddenKeys(env, [
    "STEDI_API_KEY",
    "HEALTHIE_API_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "DATABASE_URL",
    "WORKER_DATABASE_URL",
    "NEXT_PUBLIC_STEDI_API_KEY",
    "NEXT_PUBLIC_HEALTHIE_API_KEY",
    "NEXT_PUBLIC_GOOGLE_CLIENT_SECRET",
  ]);
  return env;
}

function assertNoForbiddenKeys(env, keys) {
  for (const key of keys) {
    if (Object.hasOwn(env, key)) {
      throw new Error("Local launcher refused to forward " + key);
    }
  }
}
