const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readEnvironment } = require("../dist/config/environment");
const { createApplication } = require("../dist/application");
const base = { DATABASE_URL: "postgresql://127.0.0.1:1/test" };

test("configuration validates port, database URL, origin and environment", () => {
  assert.equal(readEnvironment(base).port, 3001);
  assert.equal(
    readEnvironment({
      ...base,
      NODE_ENV: "production",
      DATABASE_URL: base.DATABASE_URL + "?sslmode=verify-full",
      APP_ORIGIN: "https://demo.example.invalid",
      RESEND_API_KEY: "test-only-not-used",
      EMAIL_FROM: "clearcheck@example.invalid",
    }).swaggerEnabled,
    false,
  );
  for (const env of [
    { PORT: "0" },
    { PORT: "123abc" },
    { NODE_ENV: "invalid" },
    { SWAGGER_ENABLED: "yes" },
    { DATABASE_URL: "invalid" },
    { APP_ORIGIN: "http://localhost:3000/path" },
    { NODE_ENV: "production" },
  ]) {
    assert.throws(() => readEnvironment({ ...base, ...env }));
  }
  assert.throws(() => readEnvironment({}));
});

test("liveness is independent of database readiness; errors and origin checks are safe", async (t) => {
  const app = await createApplication(
    readEnvironment({ ...base, NODE_ENV: "test", SWAGGER_ENABLED: "false" }),
  );
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  const origin = "http://127.0.0.1:" + address.port;
  const live = await fetch(origin + "/v1/health/live");
  assert.equal(live.status, 200);
  assert.deepEqual(await live.json(), { status: "ok" });
  const missing = await fetch(origin + "/v1/missing");
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), {
    error: { code: "NOT_FOUND", message: "Resource not found" },
  });
  assert.equal((await fetch(origin + "/v1/health/ready")).status, 503);
  assert.equal((await fetch(origin + "/docs")).status, 404);
  assert.equal(
    (await fetch(origin + "/v1/auth/logout", { method: "POST" })).status,
    403,
  );
  assert.equal((await fetch(origin + "/v1/auth/me")).status, 401);
});
