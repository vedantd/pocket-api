const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const {
  renderQueueMetrics,
  createMetricsServer,
} = require("../dist/ops/queue-metrics");

const row = {
  ready_jobs: "30",
  delayed_jobs: "2",
  processing_jobs: "4",
  expired_leases: "1",
  oldest_ready_seconds: "150",
};

test("renders only fixed aggregate gauges", () => {
  const text = renderQueueMetrics({ ...row, patient: "not a metric" });
  assert.match(text, /clearcheck_queue_ready_jobs 30\n/);
  assert.match(text, /clearcheck_queue_oldest_ready_seconds 150\n/);
  assert.equal(text.includes("patient"), false);
  assert.throws(() => renderQueueMetrics({ ...row, ready_jobs: "-1" }));
  assert.throws(() => renderQueueMetrics({ ...row, ready_jobs: null }));
  assert.throws(() => renderQueueMetrics({ ...row, ready_jobs: "1\nextra" }));
});

test("exporter fails closed instead of emitting fake zeroes", async (t) => {
  let fail = false;
  const server = createMetricsServer(async () => {
    if (fail) throw new Error("database unavailable");
    return renderQueueMetrics(row);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((done) => server.close(done)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const first = await fetch(origin + "/metrics");
  assert.equal(first.status, 200);
  assert.match(await first.text(), /clearcheck_queue_ready_jobs 30/);
  assert.equal((await fetch(origin + "/patients")).status, 404);
  fail = true;
  const unavailable = await fetch(origin + "/metrics");
  assert.equal(unavailable.status, 503);
  assert.equal(await unavailable.text(), "");
});
