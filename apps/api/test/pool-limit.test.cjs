const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readPoolLimit } = require("../dist/config/pool-limit");
const { readEnvironment } = require("../dist/config/environment");

test("connection budgets are bounded and preserve the local default", () => {
  assert.equal(readPoolLimit(undefined), 10);
  for (const value of ["1", "2", "10", "20"]) {
    assert.equal(readPoolLimit(value), Number(value));
  }
  for (const value of ["", "0", "21", "-1", "1.5", "01", " 2", "1e1"]) {
    assert.throws(() => readPoolLimit(value), /pool limit/);
  }
});

test("API configuration rejects invalid pool limits", () => {
  const env = { DATABASE_URL: "postgresql://localhost/test" };
  assert.equal(readEnvironment(env).databasePoolMax, 10);
  assert.equal(
    readEnvironment({ ...env, DATABASE_POOL_MAX: "4" }).databasePoolMax,
    4,
  );
  assert.throws(() => readEnvironment({ ...env, DATABASE_POOL_MAX: "0" }));
});
