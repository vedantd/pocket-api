const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  getHealthieStatus,
  connectHealthie,
} = require("../src/lib/integrations.ts");

const clinic = "11111111-1111-4111-8111-111111111111";
const path = "/v1/organizations/" + clinic + "/ehr/healthie";

test("integration status distinguishes disabled from unauthorized", async () => {
  assert.equal(
    await getHealthieStatus(clinic, undefined, async (url, options) => {
      assert.equal(url, path);
      assert.equal(options.method, "GET");
      return new Response(null, { status: 404 });
    }),
    "DISABLED",
  );
  await assert.rejects(
    getHealthieStatus(
      clinic,
      undefined,
      async () => new Response(null, { status: 403 }),
    ),
  );
});

test("connection submits no external identifiers or credentials", async () => {
  for (const [kind, expected] of [
    ["CONNECTED", "REGISTERED"],
    ["REGISTERED", "REGISTERED"],
    ["UNAVAILABLE", "UNAVAILABLE"],
    ["REVIEW", "REVIEW"],
  ]) {
    assert.equal(
      await connectHealthie(clinic, undefined, async (url, options) => {
        assert.equal(url, path + "/connect");
        assert.equal(options.method, "POST");
        assert.equal(options.credentials, "same-origin");
        assert.deepEqual(JSON.parse(options.body), {});
        return Response.json({ kind, connectionId: "synthetic" });
      }),
      expected,
    );
  }
  await assert.rejects(
    connectHealthie(clinic, undefined, async () =>
      Response.json({ kind: "unexpected" }),
    ),
  );
});
