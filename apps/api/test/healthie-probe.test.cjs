const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  probeHealthieSandbox,
  readHealthieSandboxConfig,
} = require("../dist/ehr/providers/healthie/healthie.client");

const config = { apiKey: "synthetic-key" };
const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_API_KEY: "synthetic-key",
};

const json = (value) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });

test("Healthie probe requires explicit local sandbox confirmation", () => {
  assert.deepEqual(readHealthieSandboxConfig(env), config);
  for (const change of [
    { NODE_ENV: "production" },
    { HEALTHIE_SANDBOX_CONFIRMED: "false" },
    { HEALTHIE_API_KEY: "" },
    { HEALTHIE_API_KEY: "invalid\nheader" },
    { HEALTHIE_AUTHORIZATION_SHARD: "" },
  ]) {
    assert.throws(() => readHealthieSandboxConfig({ ...env, ...change }));
  }
});

test("Healthie probe uses fixed sandbox, pinned version and minimal identity fields", async () => {
  const result = await probeHealthieSandbox(
    { ...config, shard: "synthetic-shard" },
    async (url, init) => {
      assert.equal(url, "https://staging-api.gethealthie.com/graphql");
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "error");
      assert.equal(init.credentials, "omit");
      assert.equal(init.headers.Authorization, "Basic synthetic-key");
      assert.equal(init.headers.AuthorizationSource, "API");
      assert.equal(init.headers.AuthorizationShard, "synthetic-shard");
      assert.equal(init.headers["Healthie-GraphQL-API-Version"], "2025-11-30");
      assert.equal(
        JSON.parse(init.body).query,
        "query ClearCheckConnection { currentUser { id organization_id } }",
      );
      assert.ok(init.signal instanceof AbortSignal);
      return json({
        data: { currentUser: { id: "123", organization_id: "456" } },
      });
    },
  );
  assert.deepEqual(result, {
    kind: "CONNECTED",
    userId: "123",
    organizationId: "456",
  });
});

test("Healthie probe rejects partial data and unsafe responses", async () => {
  const cases = [
    ["AUTH_REJECTED", () => new Response(null, { status: 401 })],
    ["AUTH_REJECTED", () => new Response(null, { status: 403 })],
    ["RATE_LIMITED", () => new Response(null, { status: 429 })],
    ["HTTP_REJECTED", () => new Response(null, { status: 302 })],
    ["HTTP_REJECTED", () => new Response(null, { status: 503 })],
    [
      "GRAPHQL_REJECTED",
      () =>
        json({
          data: { currentUser: { id: "123", organization_id: "456" } },
          errors: [{ message: "Sensitive upstream detail" }],
        }),
    ],
    ["INVALID_RESPONSE", () => json({ data: { currentUser: null } })],
    [
      "INVALID_RESPONSE",
      () => json({ data: { currentUser: { id: "123" } } }),
    ],
    ["INVALID_RESPONSE", () => json({ body: "x".repeat(70000) })],
    ["INVALID_RESPONSE", () => new Response("<html>")],
  ];
  for (const [reason, reply] of cases) {
    assert.deepEqual(
      await probeHealthieSandbox(config, async () => reply()),
      { kind: "REVIEW", reason },
    );
  }
});

test("Healthie probe never exposes raw transport errors", async () => {
  const result = await probeHealthieSandbox(config, async () => {
    throw new Error("Sensitive credential or transport detail");
  });
  assert.deepEqual(result, {
    kind: "REVIEW",
    reason: "TRANSPORT_FAILURE",
  });
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(
    await probeHealthieSandbox(
      config,
      async () => assert.fail("Unexpected outbound request"),
      controller.signal,
    ),
    { kind: "REVIEW", reason: "TRANSPORT_FAILURE" },
  );
});
