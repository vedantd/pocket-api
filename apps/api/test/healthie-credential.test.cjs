const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  createHealthieSandboxCredentialResolver,
} = require("../dist/ehr/providers/healthie/healthie-credential");

const organization = "00000000-0000-4000-8000-000000000001";
const reference = "00000000-0000-4000-8000-000000000002";
const other = "00000000-0000-4000-8000-000000000003";
const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_API_KEY: "synthetic-test-key",
  HEALTHIE_LOCAL_ORGANIZATION_ID: organization,
  HEALTHIE_LOCAL_CREDENTIAL_REFERENCE: reference,
};

test("Healthie credential resolver requires the exact local tenant and reference", async () => {
  const resolve = createHealthieSandboxCredentialResolver(env);
  assert.deepEqual(await resolve(organization, reference), {
    apiKey: env.HEALTHIE_API_KEY,
  });
  assert.equal(await resolve(other, reference), null);
  assert.equal(await resolve(organization, other), null);
  assert.equal(await resolve("", reference), null);
});

test("Healthie credential resolver fails closed on absent or invalid configuration", async () => {
  for (const patch of [
    { NODE_ENV: "production" },
    { HEALTHIE_SANDBOX_CONFIRMED: "false" },
    { HEALTHIE_API_KEY: "" },
    { HEALTHIE_LOCAL_ORGANIZATION_ID: undefined },
    { HEALTHIE_LOCAL_CREDENTIAL_REFERENCE: "not-a-uuid" },
    { HEALTHIE_AUTHORIZATION_SHARD: "" },
  ]) {
    const resolve = createHealthieSandboxCredentialResolver({
      ...env,
      ...patch,
    });
    assert.equal(await resolve(organization, reference), null);
  }
});

test("Healthie credential resolver snapshots configuration and returns a fresh copy", async () => {
  const supplied = { ...env, HEALTHIE_AUTHORIZATION_SHARD: "synthetic-shard" };
  const resolve = createHealthieSandboxCredentialResolver(supplied);
  supplied.HEALTHIE_API_KEY = "changed";
  supplied.HEALTHIE_LOCAL_ORGANIZATION_ID = other;
  const first = await resolve(organization, reference);
  first.apiKey = "mutated";
  assert.deepEqual(await resolve(organization, reference), {
    apiKey: env.HEALTHIE_API_KEY,
    shard: "synthetic-shard",
  });
  assert.equal(await resolve(other, reference), null);
});
