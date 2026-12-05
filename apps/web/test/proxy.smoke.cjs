const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { resolve } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { migrate } = require("../../api/dist/database/migrate.js");
const { createApplication } = require("../../api/dist/application.js");
const { readEnvironment } = require("../../api/dist/config/environment.js");
const { EmailDelivery } = require("../../api/dist/users/email-delivery.js");

const origin = "http://127.0.0.1:3000";
const ownerUrl =
  "postgresql://clearcheck_smoke:synthetic_test_only@127.0.0.1:5432/clearcheck_smoke";
const apiUrl =
  "postgresql://smoke_api:synthetic_api_only@127.0.0.1:5432/clearcheck_smoke";
const workerUrl =
  "postgresql://smoke_worker:synthetic_worker_only@127.0.0.1:5432/clearcheck_smoke";

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await predicate()) return;
    await delay(500);
  }
  throw new Error("Smoke readiness deadline exceeded");
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), delay(3000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}

test("built web proxy preserves auth, tenant isolation and mock eligibility", { timeout: 90000 }, async () => {
  assert.equal(process.env.CLEARCHECK_SMOKE, "disposable-ci-only");
  await migrate(ownerUrl, resolve(__dirname, "../../api/migrations"));
  const owner = new Pool({ connectionString: ownerUrl });
  try {
    await owner.query(
      "CREATE ROLE smoke_api LOGIN PASSWORD 'synthetic_api_only' IN ROLE clearcheck_api",
    );
    await owner.query(
      "CREATE ROLE smoke_worker LOGIN PASSWORD 'synthetic_worker_only' IN ROLE clearcheck_worker",
    );
  } finally {
    await owner.end();
  }

  let app;
  let web;
  let worker;
  let cookie = "";
  async function request(path, method = "GET", body, expected = 200, extra = {}) {
    const headers = { Origin: origin, ...extra };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(origin + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(response.status, expected, method + " " + path);
    return response;
  }

  async function register(email) {
    const password = "synthetic-demo-password-42";
    await request("/v1/auth/register", "POST", { email }, 202);
    const token = app.get(EmailDelivery).takeTestToken(email, "registration");
    assert.ok(token, "Synthetic registration code was delivered");
    await request("/v1/auth/register/complete", "POST", { token, password }, 204);
    const login = await request("/v1/auth/login", "POST", { email, password });
    const header = login.headers.get("set-cookie") ?? "";
    assert.match(header, /HttpOnly/i);
    assert.match(header, /SameSite=Strict/i);
    cookie = header.split(";")[0];
    assert.ok(cookie.startsWith("clearcheck_session="));
  }

  try {
    app = await createApplication(
      readEnvironment({
        NODE_ENV: "test",
        DATABASE_URL: apiUrl,
        APP_ORIGIN: origin,
        SWAGGER_ENABLED: "false",
      }),
    );
    await app.listen(3001, "127.0.0.1");
    web = spawn(process.execPath, [
      require.resolve("next/dist/bin/next"),
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      "3000",
    ], {
      cwd: resolve(__dirname, ".."),
      env: { ...process.env, NODE_ENV: "production" },
      stdio: "ignore",
    });
    await waitFor(async () => {
      try {
        return (await fetch(origin + "/v1/health/ready")).ok;
      } catch {
        return false;
      }
    });
    await request("/", "GET");
    await request("/v1/auth/me", "GET", undefined, 401);
    await register("smoke-owner@example.invalid");
    await request("/v1/auth/me");
    await request("/v1/organizations", "POST", { name: "Rejected", npi: "1234567893" }, 403, {
      Origin: "https://other.example.invalid",
    });
    const clinic = await (await request("/v1/organizations", "POST", {
      name: "Synthetic smoke clinic",
      npi: "1234567893",
    }, 201)).json();
    const base = "/v1/organizations/" + clinic.id;
    const patient = await (await request(base + "/patients", "POST", {
      firstName: "Synthetic",
      lastName: "Patient",
      dateOfBirth: "1980-01-01",
    }, 201)).json();
    const policy = await (await request(base + "/patients/" + patient.id + "/policies", "POST", {
      payerId: "MOCK",
      payerName: "Synthetic mock payer",
      memberId: "TEST-ACTIVE",
      relationship: "self",
      priority: 1,
    }, 201)).json();
    const input = {
      kind: "BENEFITS",
      priority: "NORMAL",
      patientId: patient.id,
      policyId: policy.id,
      serviceDate: "2026-12-05",
      serviceType: "PT",
    };
    const key = { "Idempotency-Key": randomUUID() };
    const check = await (await request(base + "/verifications", "POST", input, 202, key)).json();
    const replay = await (await request(base + "/verifications", "POST", input, 202, key)).json();
    assert.equal(replay.id, check.id);
    worker = spawn(process.execPath, [resolve(__dirname, "../../api/dist/worker/main.js")], {
      env: {
        ...process.env,
        NODE_ENV: "test",
        COVERAGE_PROVIDER: "mock",
        WORKER_DATABASE_URL: workerUrl,
      },
      stdio: "ignore",
    });
    await waitFor(async () => {
      const detail = await (await request(base + "/verifications/" + check.id)).json();
      if (detail.executionState !== "COMPLETED") return false;
      assert.equal(detail.coverageState, "ACTIVE");
      assert.equal(detail.benefits.items.length, 5);
      return true;
    });
    await request(base + "/audit");
    await request("/v1/auth/logout", "POST", undefined, 204);
    await request("/v1/auth/me", "GET", undefined, 401);
    cookie = "";
    await register("smoke-outsider@example.invalid");
    await request(base + "/patients", "GET", undefined, 403);
    await request(base + "/verifications/" + check.id, "GET", undefined, 403);
  } finally {
    await stop(worker);
    await stop(web);
    if (app) await app.close();
  }
});
