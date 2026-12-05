const { test } = require("node:test");
const assert = require("node:assert/strict");
const { runWorkerLoop } = require("../dist/worker/run-coverage-worker");
const { readWorkerEnvironment } = require("../dist/worker/main");

test("mock worker requires explicit selection and a separate non-production URL", () => {
  const env = {
    NODE_ENV: "test",
    COVERAGE_PROVIDER: "mock",
    WORKER_DATABASE_URL: "postgresql://worker:synthetic@localhost/test",
  };
  assert.equal(readWorkerEnvironment(env), env.WORKER_DATABASE_URL);
  assert.throws(() =>
    readWorkerEnvironment({ ...env, NODE_ENV: "production" }),
  );
  assert.throws(() => readWorkerEnvironment({ ...env, COVERAGE_PROVIDER: "" }));
  assert.throws(() =>
    readWorkerEnvironment({ ...env, WORKER_DATABASE_URL: "" }),
  );
  assert.throws(() =>
    readWorkerEnvironment({
      ...env,
      WORKER_DATABASE_URL: "https://example.com",
    }),
  );
});

test("polls sequentially, sleeps when idle, and runs recovery every ten seconds", async () => {
  const stop = new AbortController();
  const events = [];
  let now = 0;
  const clock = {
    now: () => now,
    async sleep(ms) {
      assert.equal(ms, 1000);
      now += ms;
    },
  };
  await runWorkerLoop(
    {
      async recover() {
        events.push("recover:" + now);
      },
      async processOne() {
        events.push("process:" + now);
        if (now === 11_000) stop.abort();
        return false;
      },
      reportFailure() {
        assert.fail("unexpected failure");
      },
    },
    stop.signal,
    clock,
  );
  assert.equal(events[0], "recover:0");
  assert.equal(events[1], "process:0");
  assert.deepEqual(
    events.filter((event) => event.startsWith("recover")),
    ["recover:0", "recover:10000"],
  );
  assert.equal(events.at(-1), "process:11000");
});

test("database failures back off, successful work resets the delay, shutdown stops claims", async () => {
  const stop = new AbortController();
  const delays = [];
  let now = 0;
  let failures = 0;
  let sweeps = 0;
  let jobs = 0;
  await runWorkerLoop(
    {
      async recover() {
        sweeps++;
        if (sweeps === 1) throw new Error("synthetic failure");
      },
      async processOne() {
        jobs++;
        if (jobs === 1 || jobs === 3) throw new Error("synthetic failure");
        if (jobs === 4) stop.abort();
        return true;
      },
      reportFailure() {
        failures++;
      },
    },
    stop.signal,
    {
      now: () => now,
      async sleep(ms) {
        delays.push(ms);
        now += ms;
      },
    },
  );
  assert.equal(sweeps, 2);
  assert.equal(jobs, 4);
  assert.equal(failures, 3);
  assert.deepEqual(delays, [1000, 2000, 1000]);
});

test("shutdown during recovery prevents a new claim", async () => {
  const stop = new AbortController();
  await runWorkerLoop(
    {
      async recover() {
        stop.abort();
      },
      async processOne() {
        assert.fail("claimed after shutdown");
      },
      reportFailure() {
        assert.fail("unexpected failure");
      },
    },
    stop.signal,
  );
});
