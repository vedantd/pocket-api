const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  MockBenefitsProvider,
} = require("../dist/worker/mock-benefits-provider");

function request(memberId = "TEST-ACTIVE") {
  return {
    verificationId: "synthetic-check",
    signal: new AbortController().signal,
    snapshot: {
      kind: "BENEFITS",
      serviceType: "PT",
      policy: { payerId: "MOCK", memberId },
    },
  };
}

test("returns explicit synthetic active benefits in normalized units", async () => {
  const provider = new MockBenefitsProvider();
  const result = await provider.verify(request());
  assert.equal(result.kind, "EVIDENCE");
  assert.equal(result.evidence.provider, "MOCK");
  assert.equal(result.evidence.coverage, "ACTIVE");
  assert.deepEqual(
    result.evidence.items.map(({ metric, total, remaining }) => [
      metric,
      total,
      remaining,
    ]),
    [
      ["COPAY", 2500, null],
      ["COINSURANCE", 2000, null],
      ["DEDUCTIBLE", 100000, 25000],
      ["OUT_OF_POCKET", 500000, 100000],
      ["VISIT_LIMIT", 20, 12],
    ],
  );
  assert.deepEqual(await provider.verify(request()), result);
});

test("inactive has no benefits and ambiguous coverage remains uncertain", async () => {
  const provider = new MockBenefitsProvider();
  const inactive = await provider.verify(request("TEST-INACTIVE"));
  assert.equal(inactive.evidence.coverage, "INACTIVE");
  assert.deepEqual(inactive.evidence.items, []);
  for (const id of ["TEST-UNKNOWN", "TEST-UNCERTAIN"]) {
    assert.deepEqual(await provider.verify(request(id)), { kind: "UNCERTAIN" });
  }
});

test("rejects unsupported payer, arbitrary member and coverage-only jobs", async () => {
  const provider = new MockBenefitsProvider();
  for (const input of [
    request("REAL-MEMBER"),
    {
      ...request(),
      snapshot: {
        ...request().snapshot,
        policy: { payerId: "OTHER", memberId: "TEST-ACTIVE" },
      },
    },
    {
      ...request(),
      snapshot: { ...request().snapshot, kind: "COVERAGE" },
    },
    {
      ...request(),
      snapshot: { ...request().snapshot, serviceType: null },
    },
  ]) {
    assert.deepEqual(await provider.verify(input), { kind: "REJECTED" });
  }
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(
    await provider.verify({ ...request(), signal: controller.signal }),
    { kind: "UNCERTAIN" },
  );
});
