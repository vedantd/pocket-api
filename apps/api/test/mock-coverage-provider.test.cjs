const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const {
  MockCoverageProvider,
} = require("../dist/worker/mock-coverage-provider");

function request(memberId, payerId = "MOCK", kind = "COVERAGE") {
  return {
    verificationId: randomUUID(),
    snapshot: { kind, policy: { payerId, memberId } },
    signal: new AbortController().signal,
  };
}

test("mock coverage resolves explicit synthetic fixtures deterministically", async () => {
  const provider = new MockCoverageProvider();
  for (const coverage of ["ACTIVE", "INACTIVE", "UNKNOWN"]) {
    const input = request("TEST-" + coverage);
    const expected = {
      kind: "EVIDENCE",
      evidence: {
        coverage,
        provider: "MOCK",
        providerReference: input.verificationId,
        effectiveDate: null,
        terminationDate: null,
      },
    };
    assert.deepEqual(await provider.verify(input), expected);
    assert.deepEqual(await provider.verify(input), expected);
  }
});

test("mock rejects unsupported inputs and models uncertainty without evidence", async () => {
  const provider = new MockCoverageProvider();
  for (const input of [
    request("UNRECOGNIZED"),
    request("TEST-ACTIVE", "OTHER"),
    request("TEST-ACTIVE", "MOCK", "BENEFITS"),
  ]) {
    assert.deepEqual(await provider.verify(input), { kind: "REJECTED" });
  }
  assert.deepEqual(await provider.verify(request("TEST-UNCERTAIN")), {
    kind: "UNCERTAIN",
  });
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(
    await provider.verify({
      ...request("TEST-ACTIVE"),
      signal: controller.signal,
    }),
    { kind: "UNCERTAIN" },
  );
});
