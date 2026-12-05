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
    assert.equal(
      parsed.INJECT,
      "$(touch /tmp/clearcheck-should-not-run)",
    );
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
