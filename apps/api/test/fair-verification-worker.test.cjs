const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  createFairProcessor,
} = require("../dist/worker/run-verification-worker");

test("alternates preferred queues even with a continuous backlog", async () => {
  const calls = [];
  const process = createFairProcessor(
    async () => {
      calls.push("coverage");
      return "COMPLETED";
    },
    async () => {
      calls.push("benefits");
      return "COMPLETED";
    },
    new AbortController().signal,
  );
  for (let i = 0; i < 4; i++) assert.equal(await process(), true);
  assert.deepEqual(calls, ["coverage", "benefits", "coverage", "benefits"]);
});

test("checks the other queue when the preferred queue is empty", async () => {
  let benefitCalls = 0;
  const process = createFairProcessor(
    async () => "IDLE",
    async () => {
      benefitCalls++;
      return "COMPLETED";
    },
    new AbortController().signal,
  );
  assert.equal(await process(), true);
  assert.equal(await process(), true);
  assert.equal(benefitCalls, 2);
});

test("never starts a fallback after shutdown or a lost lease", async () => {
  for (const outcome of ["IDLE", "LEASE_NOT_ACCEPTED"]) {
    const controller = new AbortController();
    const process = createFairProcessor(
      async () => {
        if (outcome === "IDLE") controller.abort();
        return outcome;
      },
      async () => assert.fail("unexpected fallback"),
      controller.signal,
    );
    assert.equal(await process(), false);
  }
});

test("a failure propagates and the next iteration prefers the other queue", async () => {
  const process = createFairProcessor(
    async () => {
      throw new Error("synthetic database failure");
    },
    async () => "COMPLETED",
    new AbortController().signal,
  );
  await assert.rejects(process(), /synthetic database failure/);
  assert.equal(await process(), true);
});
