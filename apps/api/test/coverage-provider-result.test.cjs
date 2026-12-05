const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  validateCoverageResult,
} = require("../dist/worker/validate-coverage-result");

function evidence(overrides = {}) {
  return {
    kind: "EVIDENCE",
    evidence: {
      coverage: "ACTIVE",
      provider: "MOCK",
      providerReference: "synthetic-reference",
      effectiveDate: "2024-02-29",
      terminationDate: null,
      ...overrides,
    },
  };
}

test("accepts explicit evidence and rejection, without inferring coverage", () => {
  for (const coverage of ["ACTIVE", "INACTIVE", "UNKNOWN"]) {
    const result = evidence({ coverage });
    assert.deepEqual(validateCoverageResult(result, "MOCK"), result);
  }
  assert.deepEqual(validateCoverageResult({ kind: "REJECTED" }, "MOCK"), {
    kind: "REJECTED",
  });
  assert.deepEqual(validateCoverageResult({ kind: "UNCERTAIN" }, "MOCK"), {
    kind: "UNCERTAIN",
  });
});

test("malformed and mismatched provider results become uncertain", () => {
  for (const value of [
    null,
    [],
    { kind: "EVIDENCE" },
    { kind: "REJECTED", rawResponse: "synthetic" },
    evidence({ coverage: "YES" }),
    evidence({ provider: "STEDI" }),
    evidence({ providerReference: "with spaces" }),
    evidence({ providerReference: "x".repeat(161) }),
    evidence({ effectiveDate: "2023-02-29" }),
    evidence({ effectiveDate: "2024-02-30" }),
    evidence({ terminationDate: "2024-02-28" }),
    evidence({ effectiveDate: undefined }),
    evidence({ rawResponse: "synthetic" }),
  ]) {
    assert.deepEqual(validateCoverageResult(value, "MOCK"), {
      kind: "UNCERTAIN",
    });
  }
});
