const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  readWorkerEnvironment,
  selectCoverageProvider,
} = require("../dist/worker/main");
const {
  STEDI_SANDBOX_FIXTURE,
  StediSandboxCoverageProvider,
} = require("../dist/worker/stedi-sandbox-coverage-provider");

const env = {
  NODE_ENV: "development",
  COVERAGE_PROVIDER: "stedi-sandbox",
  WORKER_DATABASE_URL: "postgresql://worker:synthetic@localhost/test",
  STEDI_API_KEY: "test_synthetic.key",
  STEDI_SANDBOX_CONFIRMED: "true",
};

function request() {
  const f = STEDI_SANDBOX_FIXTURE;
  const person = {
    firstName: f.firstName,
    lastName: f.lastName,
    dateOfBirth: f.dateOfBirth,
  };
  return {
    verificationId: "00000000-0000-4000-8000-000000000001",
    signal: new AbortController().signal,
    snapshot: {
      kind: "COVERAGE",
      clinic: { npi: f.npi },
      patient: { ...person },
      policy: {
        payerId: f.payerId,
        memberId: f.memberId,
        relationship: "self",
        subscriber: { ...person },
        groupNumber: null,
      },
      serviceDate: "2026-12-05",
    },
  };
}

test("sandbox worker requires explicit local development and test key attestation", () => {
  assert.equal(readWorkerEnvironment(env), env.WORKER_DATABASE_URL);
  for (const override of [
    { NODE_ENV: "production" },
    { NODE_ENV: "test" },
    { NODE_ENV: undefined },
    { STEDI_API_KEY: "" },
    { STEDI_API_KEY: "prod_synthetic" },
    { STEDI_API_KEY: "synthetic.key" },
    { STEDI_SANDBOX_CONFIRMED: "" },
    { COVERAGE_PROVIDER: "stedi" },
    {
      WORKER_DATABASE_URL: "postgresql://worker:synthetic@remote.invalid/test",
    },
  ]) {
    assert.throws(() => readWorkerEnvironment({ ...env, ...override }));
  }
  const mock = selectCoverageProvider(
    { ...env, COVERAGE_PROVIDER: "mock", STEDI_API_KEY: "" },
    async () => assert.fail("mock mode must not send traffic"),
  );
  assert.equal(mock.name, "MOCK");
});

test("sandbox routing preserves mock coverage without contacting Stedi", () => {
  const select = selectCoverageProvider(env, async () => {
    assert.fail("selection must not send traffic");
  });
  const snapshot = request().snapshot;
  assert.equal(select(snapshot).name, "STEDI");
  snapshot.policy.payerId = "MOCK";
  assert.equal(select(snapshot).name, "MOCK");
});

test("sandbox provider sends only an allowlisted synthetic identity", async () => {
  let calls = 0;
  assert.throws(
    () =>
      new StediSandboxCoverageProvider("prod_synthetic", async () =>
        assert.fail("Unexpected transport"),
      ),
  );
  assert.equal(STEDI_SANDBOX_FIXTURE.memberId, "UHC123456");
  assert.equal(STEDI_SANDBOX_FIXTURE.firstName, "Jane");
  assert.equal(STEDI_SANDBOX_FIXTURE.dateOfBirth, "1971-01-01");
  const provider = new StediSandboxCoverageProvider(
    "test_synthetic.key",
    async (_url, options) => {
      calls++;
      const body = JSON.parse(options.body);
      assert.equal(body.payerId, STEDI_SANDBOX_FIXTURE.payerId);
      assert.equal(body.provider.npi, STEDI_SANDBOX_FIXTURE.npi);
      assert.equal(body.subscriber.memberId, STEDI_SANDBOX_FIXTURE.memberId);
      assert.equal(
        body.subscriber.dateOfBirth,
        STEDI_SANDBOX_FIXTURE.dateOfBirth,
      );
      return new Response("synthetic", { status: 503 });
    },
  );
  for (const mutate of [
    (s) => {
      s.kind = "BENEFITS";
    },
    (s) => {
      s.clinic.npi = "1234567893";
    },
    (s) => {
      s.policy.payerId = "OTHER";
    },
    (s) => {
      s.policy.memberId = "OTHER";
    },
    (s) => {
      s.policy.relationship = "child";
    },
    (s) => {
      s.policy.groupNumber = "OTHER";
    },
    (s) => {
      s.patient.firstName = "Other";
    },
    (s) => {
      s.patient.lastName = "Other";
    },
    (s) => {
      s.patient.dateOfBirth = "2000-01-01";
    },
    (s) => {
      s.policy.subscriber.firstName = "Other";
    },
    (s) => {
      s.policy.subscriber.lastName = "Other";
    },
    (s) => {
      s.policy.subscriber.dateOfBirth = "2000-01-01";
    },
  ]) {
    const input = request();
    mutate(input.snapshot);
    assert.deepEqual(await provider.verify(input), { kind: "REJECTED" });
  }
  assert.equal(calls, 0);
  assert.deepEqual(await provider.verify(request()), { kind: "UNCERTAIN" });
  assert.equal(calls, 1);
});
