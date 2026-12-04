const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { ReadinessProbe } = require("../dist/database/readiness-probe");
const url = "postgresql://127.0.0.1:1/test";

test("readiness coalesces a concurrent flood and caches failures", async (t) => {
  const probe = new ReadinessProbe(url);
  t.after(() => probe.onApplicationShutdown());
  let complete;
  let queries = 0;
  t.mock.method(Pool.prototype, "query", function () {
    queries++;
    assert.equal(this.options.max, 1);
    assert.equal(this.options.query_timeout, 1500);
    return new Promise((_resolve, reject) => {
      complete = () => reject(new Error("unavailable"));
    });
  });
  const requests = Array.from({ length: 100 }, () => probe.ready());
  assert.equal(queries, 1);
  complete();
  assert.deepEqual(await Promise.all(requests), Array(100).fill(false));
  assert.equal(await probe.ready(), false);
  assert.equal(queries, 1);
});
