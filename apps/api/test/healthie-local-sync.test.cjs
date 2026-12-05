const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  HealthieLocalSyncService,
} = require("../dist/ehr/providers/healthie/healthie-local-sync.service");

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
