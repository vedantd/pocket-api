const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  HealthieLocalSyncService,
} = require("../dist/ehr/providers/healthie/healthie-local-sync.service");

const {
  allowHealthieStediSandbox,
} = require("../dist/ehr/providers/healthie/healthie-stedi-gate");

const connectionId = "00000000-0000-4000-8000-000000000001";
const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
  HEALTHIE_LOCAL_SYNC_ENABLED: "true",
  HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "external",
  HEALTHIE_SYNTHETIC_PATIENT_ID: "synthetic",
  HEALTHIE_LOCAL_SYNC_START: "2026-12-05T00:00:00Z",
  HEALTHIE_LOCAL_SYNC_END: "2026-12-19T00:00:00Z",
};

function service(config, kind = "REGISTERED") {
  return new HealthieLocalSyncService(
    {
      run: async (actor, organization, permission, fn) => {
        assert.equal(actor, "actor");
        assert.equal(organization, "clinic");
        if (permission === "organization:manage") {
          return fn({
            query: async (sql) => {
              assert.match(sql, /ehr_healthie_operations/);
              return { rows: [], rowCount: 0 };
            },
          });
        }
        assert.equal(permission, "clinic:write");
        return fn({
          query: async () => ({
            rows: [
              {
                connection_id: connectionId,
                external_organization_id: "external",
                credential_reference: "opaque",
              },
            ],
          }),
        });
      },
    },
    config,
    {
      status: async (actor, organization) => {
        assert.equal(actor, "actor");
        assert.equal(organization, "clinic");
        return { kind, connectionId };
      },
    },
    {},
  );
}

test("sync readiness exposes only a state and performs no provider requests", async () => {
  assert.deepEqual(await service(env).status("actor", "clinic"), {
    kind: "READY",
    stediSandboxEnabled: false,
  });
  assert.deepEqual(
    await service({ ...env, HEALTHIE_LOCAL_SYNC_ENABLED: "false" }).sync(
      "actor",
      "clinic",
    ),
    { kind: "DISABLED" },
  );
  assert.deepEqual(await service(env, "AVAILABLE").sync("actor", "clinic"), {
    kind: "UNAVAILABLE",
  });
});

test("unapproved fixture or window cannot enter the sync command", async () => {
  for (const patch of [
    { HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "false" },
    { HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "wrong" },
    { HEALTHIE_LOCAL_SYNC_START: "invalid" },
    { HEALTHIE_LOCAL_SYNC_END: "2027-02-01T00:00:00Z" },
  ]) {
    assert.deepEqual(
      await service({ ...env, ...patch }).sync("actor", "clinic"),
      { kind: "UNAVAILABLE" },
    );
  }
});

test("mapping routes are disabled without an approved synthetic fixture", async () => {
  for (const config of [
    { ...env, HEALTHIE_LOCAL_SYNC_ENABLED: "false" },
    { ...env, HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "false" },
  ]) {
    const instance = service(config);
    const result = await instance.previewMapping("actor", "clinic");
    assert.ok(["DISABLED", "UNAVAILABLE"].includes(result.kind));
    assert.deepEqual(
      await instance.confirmMapping("actor", "clinic", {}),
      result,
    );
  }
});

test("combined Stedi queue requires every explicit local sandbox gate", async () => {
  const selection = {
    previewId: "00000000-0000-4000-8000-000000000001",
    eligibilityProvider: "stedi",
    externalAppointmentTypeId: "type",
    serviceType: "PT",
    timeZone: "America/New_York",
  };
  assert.deepEqual(
    await service(env).confirmMapping("actor", "clinic", selection),
    { kind: "REVIEW", reason: "STEDI_SANDBOX_DISABLED" },
  );
  const enabled = {
    ...env,
    HEALTHIE_LOCAL_HTTP_ENABLED: "true",
    HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "true",
    COVERAGE_PROVIDER: "stedi-sandbox",
    STEDI_SANDBOX_CONFIRMED: "true",
  };
  assert.equal(allowHealthieStediSandbox(enabled), true);
  assert.deepEqual(await service(enabled).status("actor", "clinic"), {
    kind: "READY",
    stediSandboxEnabled: true,
  });
  assert.deepEqual(
    await service(enabled).confirmMapping("actor", "clinic", selection),
    { kind: "REVIEW", reason: "PREVIEW_EXPIRED" },
  );
  for (const key of [
    "NODE_ENV",
    "HEALTHIE_LOCAL_HTTP_ENABLED",
    "HEALTHIE_LOCAL_SYNC_ENABLED",
    "HEALTHIE_SANDBOX_CONFIRMED",
    "HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED",
    "HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED",
    "COVERAGE_PROVIDER",
    "STEDI_SANDBOX_CONFIRMED",
  ]) {
    assert.equal(allowHealthieStediSandbox({ ...enabled, [key]: "" }), false);
  }
});
