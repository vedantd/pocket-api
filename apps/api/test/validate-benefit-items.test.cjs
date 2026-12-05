const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  validateBenefitItems,
} = require("../dist/worker/validate-benefit-items");

const copay = {
  metric: "COPAY",
  network: "IN_NETWORK",
  coverageLevel: "INDIVIDUAL",
  period: "PER_VISIT",
  total: 0,
  remaining: null,
};

test("preserves explicit zero, unknown amounts and distinct benefit scopes", () => {
  const items = [
    copay,
    { ...copay, network: "OUT_OF_NETWORK", total: 3500 },
    { ...copay, metric: "DEDUCTIBLE", total: null, remaining: 50000 },
    { ...copay, metric: "COINSURANCE", total: 10000 },
    { ...copay, metric: "VISIT_LIMIT", total: 20, remaining: 5 },
  ];
  assert.deepEqual(validateBenefitItems(items, "ACTIVE"), items);
  assert.deepEqual(validateBenefitItems([], "INACTIVE"), []);
  assert.notEqual(validateBenefitItems(items, "ACTIVE")[0], copay);
});

test("rejects ambiguous coverage, duplicate scopes and malformed units", () => {
  for (const items of [
    [],
    null,
    {},
    [null],
    [copay, copay],
    [{ ...copay, extra: "raw" }],
    [{ ...copay, total: -1 }],
    [{ ...copay, total: 1.5 }],
    [{ ...copay, total: "0" }],
    [{ ...copay, total: Number.NaN }],
    [{ ...copay, total: 100000001 }],
    [{ ...copay, total: null }],
    [{ ...copay, remaining: 0 }],
    [{ ...copay, metric: "COINSURANCE", total: 10001 }],
    [{ ...copay, metric: "VISIT_LIMIT", total: 100001 }],
    [{ ...copay, metric: "DEDUCTIBLE", total: 10, remaining: 11 }],
    [{ ...copay, network: "OTHER" }],
    Array.from({ length: 41 }, () => copay),
  ]) {
    assert.equal(validateBenefitItems(items, "ACTIVE"), null);
  }
  assert.equal(validateBenefitItems([copay], "INACTIVE"), null);
  assert.equal(validateBenefitItems([], "UNKNOWN"), null);
});
