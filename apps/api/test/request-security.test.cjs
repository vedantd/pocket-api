const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const {
  cookieOptions,
  sessionCookieName,
  readSessionToken,
} = require("../dist/auth/session-http");

const base = { DATABASE_URL: "postgresql://127.0.0.1:1/test" };

test("production cookie settings are host-only, Secure and Strict", () => {
  const config = readEnvironment({
    ...base,
    NODE_ENV: "production",
    DATABASE_URL: base.DATABASE_URL + "?sslmode=verify-full",
    APP_ORIGIN: "https://demo.example.invalid",
    RESEND_API_KEY: "synthetic-key",
    EMAIL_FROM: "demo@example.invalid",
  });
  assert.equal(sessionCookieName(config), "__Host-clearcheck_session");
  assert.deepEqual(cookieOptions(config), {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/",
  });
  const token = "a".repeat(43);
  const cookie = sessionCookieName(config) + "=" + token;
  const read = (value) =>
    readSessionToken({ headers: { cookie: value } }, config);
  assert.equal(read(cookie), token);
  assert.equal(read(cookie + "; " + cookie), undefined);
  assert.equal(read("clearcheck_session=" + token), undefined);
});

test("unsafe requests reject absent or mismatched origins before routing", async (t) => {
  const app = await createApplication(
    readEnvironment({ ...base, NODE_ENV: "test", SWAGGER_ENABLED: "false" }),
  );
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const url = "http://127.0.0.1:" + app.getHttpServer().address().port;
  for (const headers of [{}, { origin: "https://evil.example.invalid" }]) {
    const response = await fetch(url + "/v1/missing", {
      method: "POST",
      headers,
    });
    assert.equal(response.status, 403);
  }
  assert.equal(
    (
      await fetch(url + "/v1/missing", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      })
    ).status,
    404,
  );
  assert.equal((await fetch(url + "/v1/health/live")).status, 200);
});
