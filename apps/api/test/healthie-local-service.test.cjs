const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  HealthieLocalService,
} = require("../dist/ehr/providers/healthie/healthie-local.service");

const organization = "00000000-0000-4000-8000-000000000001";
const reference = "00000000-0000-4000-8000-000000000002";
const connection = "00000000-0000-4000-8000-000000000003";
const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_API_KEY: "synthetic-key",
  HEALTHIE_LOCAL_ORGANIZATION_ID: organization,
  HEALTHIE_LOCAL_CREDENTIAL_REFERENCE: reference,
};

function tenant(rows, expected = organization) {
  return {
    run: async (actor, org, permission, fn) => {
      assert.equal(actor, "actor");
      assert.equal(org, expected);
      assert.equal(permission, "organization:manage");
      return fn({
        query: async (_query, args) => {
          assert.deepEqual(args, [expected]);
          return { rows };
        },
      });
    },
  };
}

test("connection status discloses only local registration state", async () => {
  const service = new HealthieLocalService(
    tenant([{ connection_id: connection, credential_reference: reference }]),
    env,
  );
  const expected = { kind: "REGISTERED", connectionId: connection };
  assert.deepEqual(await service.status("actor", organization), expected);
  // No outbound request is necessary on replay.
  assert.deepEqual(await service.connect("actor", organization), expected);
  assert.deepEqual(
    await new HealthieLocalService(tenant([]), env).status(
      "actor",
      organization,
    ),
    { kind: "AVAILABLE" },
  );
});

test("unbound tenant and mismatched credential are unavailable", async () => {
  const other = "00000000-0000-4000-8000-000000000004";
  const wrong = new HealthieLocalService(tenant([], other), env);
  assert.deepEqual(await wrong.connect("actor", other), {
    kind: "UNAVAILABLE",
  });
  const mismatched = new HealthieLocalService(
    tenant([{ connection_id: connection, credential_reference: other }]),
    env,
  );
  assert.deepEqual(await mismatched.connect("actor", organization), {
    kind: "UNAVAILABLE",
  });
});
