import assert from "node:assert/strict";
import { test } from "node:test";
import { loopbackOrigin, parseArgs } from "../src/config.mjs";
import { runScenarios, selectScenarios } from "../src/runner.mjs";
import { scenarios } from "../src/scenarios.mjs";

test("targets are explicit loopback origins, never public deployments", () => {
  assert.equal(
    loopbackOrigin("http://127.0.0.1:3000"),
    "http://127.0.0.1:3000",
  );
  for (const origin of [
    "https://example.invalid",
    "http://localhost:3000/path",
    "http://localhost:3000/",
    "http://user@localhost:3000",
    "http://localhost",
  ]) {
    assert.throws(() => loopbackOrigin(origin));
  }
});

test("sandbox selection fails closed without explicit local opt-in", () => {
  const args = ["--suite", "sandbox", "--provider", "stedi-sandbox"];
  assert.equal(
    parseArgs([], { STEDI_TEST_API_KEY: "synthetic" }).provider,
    "mock",
  );
  assert.throws(() => parseArgs(args));
  assert.throws(() =>
    parseArgs(args, { HARNESS_ALLOW_STEDI_SANDBOX: "yes", CI: "true" }),
  );
  const config = parseArgs(args, { HARNESS_ALLOW_STEDI_SANDBOX: "yes" });
  assert.throws(() => selectScenarios(scenarios, config));
});

test("selection rejects typos and missing or duplicate scenarios", () => {
  assert.throws(() => parseArgs(["--suite", "typo"]));
  assert.throws(() => parseArgs(["--list", "--list"]));
  assert.throws(() =>
    selectScenarios(scenarios, parseArgs(["--suite", "browser"])),
  );
  assert.throws(() =>
    selectScenarios([...scenarios, ...scenarios], parseArgs([])),
  );
  assert.equal(
    selectScenarios(scenarios, parseArgs(["--scenario", "CC-SMOKE-001"]))
      .length,
    1,
  );
});

test("liveness uses a bounded read without external redirects", async () => {
  const results = await runScenarios(scenarios, {
    origin: "http://127.0.0.1:3000",
    fetcher: async (url, options) => {
      assert.equal(url, "http://127.0.0.1:3000/v1/health/live");
      assert.equal(options.redirect, "error");
      assert.ok(options.signal instanceof AbortSignal);
      return Response.json({ status: "ok" });
    },
  });
  assert.equal(results[0].status, "passed");
});

test("failure results do not retain arbitrary exceptions or secret values", async () => {
  const results = await runScenarios(
    [
      {
        ...scenarios[0],
        async run() {
          throw new Error("sensitive synthetic example");
        },
      },
    ],
    {},
  );
  assert.equal(results[0].status, "failed");
  assert.equal(JSON.stringify(results).includes("sensitive"), false);
});
