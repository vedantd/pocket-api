import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  apiProcessEnv,
  readTrustedEnvFile,
  resolveLocalConfig,
  resolveLocalValue,
  webProcessEnv,
  workerProcessEnv,
} from "./local-env.mjs";
import {
  planSandboxAcceptance,
  runSandboxAcceptance,
} from "./sandbox-acceptance.mjs";

test("missing env files resolve to an empty map", () => {
  assert.deepEqual(
    readTrustedEnvFile(join(tmpdir(), "clearcheck-missing-" + Date.now())),
    {},
  );
});

test("trusted env files are parsed without shell execution", () => {
  const directory = mkdtempSync(join(tmpdir(), "clearcheck-env-"));
  const path = join(directory, ".env");
  try {
    writeFileSync(
      path,
      [
        "# comment",
        "GOOGLE_CLIENT_ID=file-client.apps.googleusercontent.com",
        "STEDI_API_KEY='file-stedi'",
        'HEALTHIE_API_KEY="file-healthie"',
        "COVERAGE_PROVIDER=mock",
        "INJECT=$(touch /tmp/clearcheck-should-not-run)",
      ].join("\n"),
    );
    const parsed = readTrustedEnvFile(path);
    assert.equal(
      parsed.GOOGLE_CLIENT_ID,
      "file-client.apps.googleusercontent.com",
    );
    assert.equal(parsed.STEDI_API_KEY, "file-stedi");
    assert.equal(parsed.HEALTHIE_API_KEY, "file-healthie");
    assert.equal(parsed.COVERAGE_PROVIDER, "mock");
    assert.equal(parsed.INJECT, "$(touch /tmp/clearcheck-should-not-run)");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("exported process values win over file values", () => {
  assert.equal(
    resolveLocalValue(
      "GOOGLE_CLIENT_ID",
      { GOOGLE_CLIENT_ID: "exported-client" },
      { GOOGLE_CLIENT_ID: "file-client" },
    ),
    "exported-client",
  );
  assert.equal(
    resolveLocalValue(
      "GOOGLE_CLIENT_ID",
      { GOOGLE_CLIENT_ID: "" },
      { GOOGLE_CLIENT_ID: "file-client" },
    ),
    "",
  );
  assert.equal(
    resolveLocalValue(
      "GOOGLE_CLIENT_ID",
      {},
      { GOOGLE_CLIENT_ID: "file-client" },
    ),
    "file-client",
  );
});

test("mock remains the default coverage provider", () => {
  assert.equal(resolveLocalConfig({}, {}).coverageProvider, "mock");
  assert.equal(
    resolveLocalConfig({}, { COVERAGE_PROVIDER: "stedi-sandbox" })
      .coverageProvider,
    "stedi-sandbox",
  );
  assert.equal(
    resolveLocalConfig(
      { COVERAGE_PROVIDER: "mock" },
      { COVERAGE_PROVIDER: "stedi-sandbox" },
    ).coverageProvider,
    "mock",
  );
});

test("API receives Google and gated Healthie credentials only", () => {
  const config = resolveLocalConfig(
    {},
    {
      GOOGLE_CLIENT_ID: "google-client",
      GOOGLE_CLIENT_SECRET: "google-secret",
      STEDI_API_KEY: "stedi-secret",
      HEALTHIE_API_KEY: "healthie-secret",
      HEALTHIE_LOCAL_HTTP_ENABLED: "true",
      HEALTHIE_SANDBOX_CONFIRMED: "true",
      HEALTHIE_LOCAL_ORGANIZATION_ID: "org",
      HEALTHIE_LOCAL_CREDENTIAL_REFERENCE: "cred",
    },
  );
  const env = apiProcessEnv(config);
  assert.equal(env.GOOGLE_CLIENT_ID, "google-client");
  assert.equal(env.GOOGLE_CLIENT_SECRET, "google-secret");
  assert.equal(env.HEALTHIE_API_KEY, "healthie-secret");
  assert.equal(Object.hasOwn(env, "STEDI_API_KEY"), false);
  assert.equal(Object.hasOwn(env, "NEXT_PUBLIC_STEDI_API_KEY"), false);
});

test("API omits Healthie credentials until local HTTP is enabled", () => {
  const env = apiProcessEnv(
    resolveLocalConfig(
      {},
      {
        HEALTHIE_API_KEY: "healthie-secret",
        HEALTHIE_LOCAL_HTTP_ENABLED: "false",
      },
    ),
  );
  assert.equal(Object.hasOwn(env, "HEALTHIE_API_KEY"), false);
});

test("worker receives Stedi credentials only for the sandbox provider", () => {
  const mock = workerProcessEnv(
    resolveLocalConfig(
      {},
      { COVERAGE_PROVIDER: "mock", STEDI_API_KEY: "stedi-secret" },
    ),
  );
  assert.equal(mock.COVERAGE_PROVIDER, "mock");
  assert.equal(Object.hasOwn(mock, "STEDI_API_KEY"), false);
  assert.equal(Object.hasOwn(mock, "HEALTHIE_API_KEY"), false);
  assert.equal(Object.hasOwn(mock, "GOOGLE_CLIENT_SECRET"), false);

  const sandbox = workerProcessEnv(
    resolveLocalConfig(
      {},
      {
        COVERAGE_PROVIDER: "stedi-sandbox",
        STEDI_API_KEY: "stedi-secret",
        STEDI_SANDBOX_CONFIRMED: "true",
        HEALTHIE_API_KEY: "healthie-secret",
        GOOGLE_CLIENT_SECRET: "google-secret",
      },
    ),
  );
  assert.equal(sandbox.STEDI_API_KEY, "stedi-secret");
  assert.equal(sandbox.STEDI_SANDBOX_CONFIRMED, "true");
  assert.equal(Object.hasOwn(sandbox, "HEALTHIE_API_KEY"), false);
  assert.equal(Object.hasOwn(sandbox, "GOOGLE_CLIENT_SECRET"), false);
});

test("frontend environment never receives server secrets", () => {
  const env = webProcessEnv();
  assert.equal(env.API_INTERNAL_ORIGIN, "http://127.0.0.1:3001");
  for (const key of [
    "STEDI_API_KEY",
    "HEALTHIE_API_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "DATABASE_URL",
    "NEXT_PUBLIC_STEDI_API_KEY",
    "NEXT_PUBLIC_HEALTHIE_API_KEY",
  ]) {
    assert.equal(Object.hasOwn(env, key), false);
  }
});

const acceptanceEnv = {
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
  HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "100",
  HEALTHIE_SYNTHETIC_PATIENT_ID: "200",
  HEALTHIE_API_KEY: "synthetic-healthie-key",
  HEALTHIE_LOCAL_SYNC_START: "2026-12-01T00:00:00Z",
  HEALTHIE_LOCAL_SYNC_END: "2026-12-15T00:00:00Z",
  HEALTHIE_STEDI_SERVICE_DATE: "2026-12-10",
  HEALTHIE_STEDI_TIME_ZONE: "America/New_York",
  STEDI_SANDBOX_CONFIRMED: "true",
  STEDI_API_KEY: "synthetic-stedi-key",
  GOOGLE_CLIENT_SECRET: "unrelated-secret",
};

test("local checkpoint defaults to a Healthie-only isolated preflight", () => {
  const [healthie, ...rest] = planSandboxAcceptance({}, acceptanceEnv);
  assert.equal(rest.length, 0);
  assert.deepEqual(healthie.args.slice(1), [
    "100",
    "200",
    acceptanceEnv.HEALTHIE_LOCAL_SYNC_START,
    acceptanceEnv.HEALTHIE_LOCAL_SYNC_END,
  ]);
  assert.equal(healthie.env.HEALTHIE_STEDI_ACCEPTANCE, "true");
  assert.equal(healthie.env.HEALTHIE_STEDI_SERVICE_DATE, "2026-12-10");
  assert.equal(Object.hasOwn(healthie.env, "STEDI_API_KEY"), false);
  assert.equal(Object.hasOwn(healthie.env, "GOOGLE_CLIENT_SECRET"), false);
  assert.equal(
    Object.hasOwn(healthie.env, "HEALTHIE_AUTHORIZATION_SHARD"),
    false,
  );
});

test("live Stedi requires opt-in and receives only its own credentials", () => {
  const [healthie, stedi] = planSandboxAcceptance(
    { HEALTHIE_STEDI_SERVICE_DATE: "2026-12-11" },
    acceptanceEnv,
    true,
  );
  assert.equal(healthie.env.HEALTHIE_STEDI_SERVICE_DATE, "2026-12-11");
  assert.equal(stedi.env.STEDI_SANDBOX_SERVICE_DATE, "2026-12-11");
  assert.equal(stedi.env.STEDI_API_KEY, acceptanceEnv.STEDI_API_KEY);
  assert.equal(Object.hasOwn(stedi.env, "HEALTHIE_API_KEY"), false);
  assert.equal(Object.hasOwn(stedi.env, "GOOGLE_CLIENT_SECRET"), false);
  assert.throws(
    () =>
      planSandboxAcceptance(
        { STEDI_SANDBOX_CONFIRMED: "" },
        acceptanceEnv,
        true,
      ),
    /STEDI_SANDBOX_CONFIRMED/,
  );
});

test("local checkpoint fails closed on missing synthetic attestation", () => {
  assert.throws(
    () =>
      planSandboxAcceptance(
        { HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "false" },
        acceptanceEnv,
      ),
    /HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED/,
  );
});

test("failed preflight never spends a Stedi request", () => {
  const steps = planSandboxAcceptance({}, acceptanceEnv, true);
  const seen = [];
  assert.equal(
    runSandboxAcceptance(steps, (step) => {
      seen.push(step.name);
      return false;
    }),
    false,
  );
  assert.deepEqual(seen, [steps[0].name]);
  assert.equal(
    runSandboxAcceptance(steps, () => true),
    true,
  );
});

test("cohort settings reach only the opted-in local API", () => {
  const file = {
    HEALTHIE_LOCAL_HTTP_ENABLED: "true",
    HEALTHIE_LOCAL_SYNC_ENABLED: "true",
    HEALTHIE_DEMO_COHORT_CONFIRMED: "true",
    HEALTHIE_DEMO_GROUP_ID: "synthetic-group",
    HEALTHIE_DEMO_APPOINTMENT_TYPE_ID: "therapy-type",
    HEALTHIE_DEMO_SERVICE_TYPE: "OT",
    HEALTHIE_DEMO_TIME_ZONE: "America/Chicago",
  };
  const config = resolveLocalConfig({}, file);
  const api = apiProcessEnv(config);
  for (const key of Object.keys(file)) assert.equal(api[key], file[key]);
  for (const env of [
    workerProcessEnv(config),
    webProcessEnv(),
    apiProcessEnv(
      resolveLocalConfig({ HEALTHIE_LOCAL_HTTP_ENABLED: "false" }, file),
    ),
    apiProcessEnv(
      resolveLocalConfig({ HEALTHIE_LOCAL_SYNC_ENABLED: "false" }, file),
    ),
    apiProcessEnv(
      resolveLocalConfig({ HEALTHIE_DEMO_COHORT_CONFIRMED: "false" }, file),
    ),
  ]) {
    assert.equal(Object.hasOwn(env, "HEALTHIE_DEMO_GROUP_ID"), false);
    assert.equal(
      Object.hasOwn(env, "HEALTHIE_DEMO_APPOINTMENT_TYPE_ID"),
      false,
    );
  }
});

test("outbound intake config is isolated from inbound sync and credentials", () => {
  const settings = {
    HEALTHIE_LOCAL_HTTP_ENABLED: "true",
    HEALTHIE_INTAKE_WRITE_ENABLED: "true",
    HEALTHIE_INTAKE_SUMMARY_ENABLED: "true",
    HEALTHIE_INTAKE_STEDI_ENABLED: "true",
    HEALTHIE_INTAKE_STEDI_PLAN_ID: "test-plan",
    HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "true",
    HEALTHIE_DEMO_SEED_PROVIDER_ID: "test-provider",
    HEALTHIE_DEMO_GROUP_ID: "test-group",
    HEALTHIE_DEMO_APPOINTMENT_TYPE_ID: "test-type",
    HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "test-org",
    STEDI_SANDBOX_CONFIRMED: "true",
    COVERAGE_PROVIDER: "stedi-sandbox",
  };
  const config = resolveLocalConfig(
    {},
    {
      ...settings,
      HEALTHIE_API_KEY: "healthie-test",
      STEDI_API_KEY: "stedi-test",
    },
  );
  const api = apiProcessEnv(config);
  for (const key of Object.keys(settings))
    assert.equal(api[key], settings[key]);
  assert.equal(Object.hasOwn(api, "HEALTHIE_LOCAL_SYNC_ENABLED"), false);
  assert.equal(Object.hasOwn(api, "STEDI_API_KEY"), false);
  assert.equal(
    Object.hasOwn(workerProcessEnv(config), "HEALTHIE_API_KEY"),
    false,
  );
  for (const env of [
    apiProcessEnv(
      resolveLocalConfig({ HEALTHIE_INTAKE_WRITE_ENABLED: "false" }, settings),
    ),
    apiProcessEnv(
      resolveLocalConfig({ HEALTHIE_LOCAL_HTTP_ENABLED: "false" }, settings),
    ),
    workerProcessEnv(config),
    webProcessEnv(),
  ]) {
    assert.equal(Object.hasOwn(env, "HEALTHIE_INTAKE_WRITE_ENABLED"), false);
  }
});
