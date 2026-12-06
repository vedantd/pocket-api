const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readEnvironment } = require("../dist/config/environment");
const {
  cookieOptions,
  sessionCookieName,
} = require("../dist/auth/session-http");
const { EmailDelivery } = require("../dist/users/email-delivery");
const {
  readWorkerEnvironment,
  selectCoverageProvider,
} = require("../dist/worker/main");

const url = "postgresql://db/clearcheck_demo?sslmode=verify-full";
const env = {
  NODE_ENV: "production",
  CLEARCHECK_SYNTHETIC_CLOUD: "true",
  APP_ORIGIN: "https://demo.example.invalid",
  MAILPIT_URL: "http://mailpit:8025",
  DATABASE_URL: url,
  WORKER_DATABASE_URL: url,
  COVERAGE_PROVIDER: "mock",
};

test("cloud demo preserves production transport and cookie security", () => {
  const config = readEnvironment(env);
  assert.equal(config.syntheticCloud, true);
  assert.equal(config.swaggerEnabled, false);
  assert.equal(cookieOptions(config).secure, true);
  assert.equal(sessionCookieName(config), "__Host-clearcheck_session");
  for (const override of [
    { APP_ORIGIN: "http://demo.example.invalid" },
    { DATABASE_URL: "postgresql://db/clearcheck_demo" },
    { DATABASE_URL: "postgresql://db/other?sslmode=verify-full" },
    { MAILPIT_URL: "http://localhost:8025" },
    { NODE_ENV: "development" },
    { CLEARCHECK_SYNTHETIC_CLOUD: "yes" },
    { CLEARCHECK_SYNTHETIC_CLOUD: "false" },
    { RESEND_API_KEY: "unexpected" },
    { GOOGLE_CLIENT_ID: "unexpected" },
  ]) {
    assert.throws(() => readEnvironment({ ...env, ...override }));
  }
});

test("cloud worker allows mock only and requires isolated TLS database", () => {
  assert.equal(readWorkerEnvironment(env), url);
  assert.equal(
    selectCoverageProvider(env, async () => assert.fail("network")).name,
    "MOCK",
  );
  for (const override of [
    { CLEARCHECK_SYNTHETIC_CLOUD: undefined },
    { COVERAGE_PROVIDER: "stedi-sandbox" },
    { COVERAGE_PROVIDER: "stedi" },
    { STEDI_API_KEY: "unexpected" },
    { STEDI_SANDBOX_CONFIRMED: "true" },
    { WORKER_DATABASE_URL: "postgresql://db/clearcheck_demo" },
    { WORKER_DATABASE_URL: "postgresql://db/other?sslmode=verify-full" },
  ]) {
    assert.throws(() => readWorkerEnvironment({ ...env, ...override }));
  }
});

test("cloud mail goes only to private synthetic mailbox", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "http://mailpit:8025/api/v1/send");
    return { ok: true };
  });
  const delivery = new EmailDelivery(readEnvironment(env));
  assert.equal(
    await delivery.sendToken("demo@example.invalid", "registration", "code"),
    true,
  );
  assert.equal(
    await delivery.sendToken("demo@example.com", "registration", "code"),
    false,
  );
  assert.equal(fetch.mock.callCount(), 1);
  assert.throws(() =>
    delivery.takeTestToken("demo@example.invalid", "registration"),
  );
});

test("reviewer OAuth is opt-in, API-only and preserves synthetic boundaries", () => {
  const reviewer = {
    ...env,
    CLEARCHECK_REVIEWER_GOOGLE: "true",
    CLEARCHECK_REVIEWER_EMAILS: "reviewer@example.invalid",
    GOOGLE_CLIENT_ID: "synthetic.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "synthetic-secret",
  };
  const config = readEnvironment(reviewer);
  assert.deepEqual(config.reviewerEmails, ["reviewer@example.invalid"]);
  assert.equal(
    config.google.redirectUri,
    env.APP_ORIGIN + "/v1/auth/google/callback",
  );
  assert.equal(config.syntheticCloud, true);
  assert.equal(cookieOptions(config).secure, true);
  assert.throws(() => readWorkerEnvironment(reviewer));
  for (const override of [
    { CLEARCHECK_REVIEWER_GOOGLE: "false" },
    { CLEARCHECK_REVIEWER_EMAILS: "" },
    { CLEARCHECK_REVIEWER_EMAILS: "a@example.invalid,a@example.invalid" },
    { GOOGLE_CLIENT_SECRET: "" },
    { STEDI_API_KEY: "unexpected" },
    { RESEND_API_KEY: "unexpected" },
    { HEALTHIE_LOCAL_HTTP_ENABLED: "true" },
    { DATABASE_URL: "postgresql://db/other?sslmode=verify-full" },
    { NODE_ENV: "development" },
  ]) {
    assert.throws(() => readEnvironment({ ...reviewer, ...override }));
  }
});
