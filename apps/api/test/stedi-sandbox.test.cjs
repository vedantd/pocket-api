const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readSandboxKey } = require("../dist/worker/stedi-sandbox-cli");
const { probeStediSandbox } = require("../dist/worker/stedi-sandbox-probe");

test("sandbox probe requires explicit local opt-in and configured key", () => {
  const env = {
    NODE_ENV: "development",
    STEDI_SANDBOX_CONFIRMED: "true",
    STEDI_API_KEY: "test_synthetic.key",
  };
  assert.equal(readSandboxKey(env), env.STEDI_API_KEY);
  for (const override of [
    { NODE_ENV: "production" },
    { NODE_ENV: "test" },
    { NODE_ENV: undefined },
    { STEDI_SANDBOX_CONFIRMED: "" },
    { STEDI_API_KEY: "" },
    { STEDI_API_KEY: "prod_synthetic" },
    { STEDI_API_KEY: "unsafe\nheader" },
  ]) {
    assert.throws(() => readSandboxKey({ ...env, ...override }));
  }
});

test("sandbox probe sends only the published synthetic fixture", async () => {
  let calls = 0;
  const result = await probeStediSandbox(
    "test_synthetic.key",
    async (url, options) => {
      calls++;
      assert.equal(
        url,
        "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
      );
      assert.equal(options.method, "POST");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "test_synthetic.key");
      const request = JSON.parse(options.body);
      assert.equal(request.payerId, "87726");
      assert.equal(request.provider.npi, "1999999984");
      assert.equal(request.subscriber.memberId, "UHC123456");
      return Response.json({ private: "must not escape" });
    },
    new AbortController().signal,
  );
  assert.equal(calls, 1);
  assert.equal(result, "RESPONSE_RECEIVED");
});

test("sandbox probe rejects invalid transport and never returns raw bodies", async () => {
  const probe = (transport) =>
    probeStediSandbox(
      "test_synthetic.key",
      transport,
      new AbortController().signal,
    );
  assert.equal(
    await probe(async () => new Response("secret", { status: 401 })),
    "NOT_ACCEPTED",
  );
  assert.equal(await probe(async () => new Response("secret")), "UNCERTAIN");
  assert.equal(await probe(async () => Response.json([])), "UNCERTAIN");
  assert.equal(
    await probe(async () => Response.json({ value: "x".repeat(1024 * 1024) })),
    "UNCERTAIN",
  );
  assert.equal(
    await probe(async () => {
      throw new Error("sensitive payload");
    }),
    "UNCERTAIN",
  );
});
