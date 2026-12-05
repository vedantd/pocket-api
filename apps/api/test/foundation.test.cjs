const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readEnvironment } = require("../dist/config/environment");
const { createApplication } = require("../dist/application");
const base = { DATABASE_URL: "postgresql://127.0.0.1:1/test" };

test("configuration validates port, database URL and environment", () => {
  assert.equal(readEnvironment(base).port, 3001);
  assert.equal(readEnvironment(base).healthieLocalHttpEnabled, false);
  assert.equal(
    readEnvironment({
      ...base,
      HOST: "127.0.0.1",
      NODE_ENV: "development",
      HEALTHIE_LOCAL_HTTP_ENABLED: "true",
    }).healthieLocalHttpEnabled,
    true,
  );
  for (const patch of [
    { NODE_ENV: "test" },
    { HOST: "0.0.0.0" },
    { DATABASE_URL: "postgresql://remote.invalid/test" },
  ]) {
    assert.throws(() =>
      readEnvironment({
        ...base,
        HOST: "127.0.0.1",
        NODE_ENV: "development",
        HEALTHIE_LOCAL_HTTP_ENABLED: "true",
        ...patch,
      }),
    );
  }
  assert.equal(
    readEnvironment({
      ...base,
      DATABASE_URL: base.DATABASE_URL + "?sslmode=verify-full",
      NODE_ENV: "production",
      APP_ORIGIN: "https://demo.example.invalid",
      RESEND_API_KEY: "synthetic-key",
      EMAIL_FROM: "demo@example.invalid",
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
  ]) {
    assert.throws(() => readEnvironment({ ...base, ...env }));
  }
  assert.throws(() => readEnvironment({}));
});

test("liveness is independent of database readiness; errors are safe", async (t) => {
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
    (
      await fetch(
        origin +
          "/v1/organizations/00000000-0000-4000-8000-000000000001/ehr/healthie",
      )
    ).status,
    404,
  );
});
