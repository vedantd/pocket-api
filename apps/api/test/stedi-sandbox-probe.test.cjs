const { test } = require("node:test");
const assert = require("node:assert/strict");
const { probeStediSandbox } = require("../dist/worker/stedi-sandbox-probe");

const signal = () => new AbortController().signal;

test("sandbox probe submits only a fixed example to the pinned HTTPS endpoint", async () => {
  let calls = 0;
  const result = await probeStediSandbox(
    "test_synthetic.key",
    async (url, init) => {
      calls++;
      assert.equal(
        url,
        "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
      );
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.Authorization, "test_synthetic.key");
      assert.deepEqual(JSON.parse(init.body), {
        encounter: { services: [{ system: "STC", value: "30" }] },
        payerId: "87726",
        provider: {
          name: { organization: "Provider Name" },
          npi: "1999999984",
        },
        subscriber: {
          dateOfBirth: "1971-01-01",
          memberId: "UHC123456",
          name: { person: { firstName: "Jane", lastName: "Doe" } },
        },
      });
      return Response.json({ id: "synthetic" });
    },
    signal(),
  );
  assert.equal(calls, 1);
  assert.equal(result, "RESPONSE_RECEIVED");
});

test("invalid keys and cancelled probes never call the transport", async () => {
  const transport = async () => assert.fail("unexpected outbound call");
  const cancelled = new AbortController();
  cancelled.abort();
  assert.equal(
    await probeStediSandbox("test_synthetic", transport, cancelled.signal),
    "NOT_ACCEPTED",
  );
  assert.equal(
    await probeStediSandbox("prod_synthetic", transport, signal()),
    "NOT_ACCEPTED",
  );
  assert.equal(
    await probeStediSandbox("invalid key", transport, signal()),
    "NOT_ACCEPTED",
  );
});

test("HTTP failures, invalid JSON and oversized bodies are not retried", async () => {
  for (const [response, expected] of [
    [new Response(null, { status: 429 }), "NOT_ACCEPTED"],
    [new Response(null, { status: 500 }), "NOT_ACCEPTED"],
    [new Response("not json"), "UNCERTAIN"],
    [
      new Response("{", {
        headers: { "content-type": "application/json" },
      }),
      "UNCERTAIN",
    ],
    [Response.json([]), "UNCERTAIN"],
    [Response.json({ value: "x".repeat(1024 * 1024) }), "UNCERTAIN"],
  ]) {
    let calls = 0;
    assert.equal(
      await probeStediSandbox(
        "test_synthetic",
        async () => {
          calls++;
          return response;
        },
        signal(),
      ),
      expected,
    );
    assert.equal(calls, 1);
  }
  assert.equal(
    await probeStediSandbox(
      "test_synthetic",
      async () => {
        throw new Error("synthetic failure");
      },
      signal(),
    ),
    "UNCERTAIN",
  );
});
