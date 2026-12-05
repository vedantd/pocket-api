const { test } = require("node:test");
const assert = require("node:assert/strict");
require("reflect-metadata");
const {
  HealthieLocalModule,
} = require("../dist/ehr/providers/healthie/healthie-local.module");
const {
  HEALTHIE_LOCAL_ENV,
} = require("../dist/ehr/providers/healthie/healthie-local.service");
const {
  allowHealthieStediSandbox,
} = require("../dist/ehr/providers/healthie/healthie-stedi-gate");

test("actual Nest provider forwards every sandbox gate but never the Stedi key", () => {
  const providers = Reflect.getMetadata("providers", HealthieLocalModule);
  const binding = providers.find((item) => item.provide === HEALTHIE_LOCAL_ENV);
  assert.equal(typeof binding.useFactory, "function");
  const original = process.env;
  const approved = {
    NODE_ENV: "development",
    HEALTHIE_LOCAL_HTTP_ENABLED: "true",
    HEALTHIE_LOCAL_SYNC_ENABLED: "true",
    HEALTHIE_SANDBOX_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
    HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "true",
    COVERAGE_PROVIDER: "stedi-sandbox",
    STEDI_SANDBOX_CONFIRMED: "true",
  };
  try {
    process.env = {
      ...approved,
      STEDI_API_KEY: "test-not-for-api",
      HEALTHIE_API_KEY: "synthetic-healthie-key",
    };
    const actual = binding.useFactory();
    assert.equal(allowHealthieStediSandbox(actual), true);
    assert.equal(actual.STEDI_API_KEY, undefined);
    assert.equal(actual.HEALTHIE_API_KEY, "synthetic-healthie-key");
    for (const key of Object.keys(approved)) {
      process.env = { ...approved, [key]: "" };
      assert.equal(allowHealthieStediSandbox(binding.useFactory()), false);
    }
  } finally {
    process.env = original;
  }
});
