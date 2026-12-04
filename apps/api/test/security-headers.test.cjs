const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");

test("API, error and Swagger responses include security and cache headers", async (t) => {
  const app = await createApplication(
    readEnvironment({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://127.0.0.1:1/test",
      SWAGGER_ENABLED: "true",
    }),
  );
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const origin = "http://127.0.0.1:" + app.getHttpServer().address().port;
  for (const [path, status] of [
    ["/v1/health/live", 200],
    ["/v1/missing", 404],
    ["/docs", 200],
    ["/docs/swagger-ui-bundle.js", 200],
  ]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("x-powered-by"), null);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.match(
      response.headers.get("content-security-policy"),
      /script-src 'self'/,
    );
    await response.arrayBuffer();
  }
});
