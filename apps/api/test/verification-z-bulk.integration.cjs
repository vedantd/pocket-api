const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const { registerAccount } = require("./helpers/register.cjs");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("restricted bulk verification submissions support safe partial outcomes and replay", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "verify_bulk_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_api`,
  );
  const runtime = new URL(url);
  runtime.username = role;
  runtime.password = password;
  let app;
  t.after(async () => {
    try {
      if (app) await app.close();
      await admin.query(`DROP ROLE "${role}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });
  await admin.query("DELETE FROM app.auth_rate_limits");
  app = await createApplication(
    readEnvironment({ DATABASE_URL: runtime.toString(), NODE_ENV: "test" }),
  );
  await app.listen(0, "127.0.0.1");
  const base = "http://127.0.0.1:" + app.getHttpServer().address().port + "/v1";
  const request = (method, path, cookie, body, key) =>
    fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...(cookie ? { cookie } : {}),
        ...(key ? { "idempotency-key": key } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  async function account() {
    const credentials = {
      email: randomUUID() + "@example.invalid",
      password: "synthetic-test-password",
    };
    await registerAccount(
      app,
      (path, body) => request("POST", "/auth/" + path, null, body),
      credentials,
    );
    const login = await request("POST", "/auth/login", null, credentials);
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const me = await (await request("GET", "/auth/me", cookie)).json();
    return { cookie, id: me.userId };
  }
  const owner = await account();
  const viewer = await account();
  async function clinic() {
    const response = await request("POST", "/organizations", owner.cookie, {
      name: "Synthetic patient clinic",
      npi: "1234567893",
    });
    assert.equal(response.status, 201);
    return (await response.json()).id;
  }
  const a = await clinic();
  const b = await clinic();
  const path = (id) => "/organizations/" + id + "/patients";
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$2,'viewer')",
    [a, viewer.id],
  );
  async function patientAndPolicy(org) {
    const patient = await request("POST", path(org), owner.cookie, {
      firstName: "Synthetic",
      lastName: "Patient",
      dateOfBirth: "1992-02-29",
    });
    assert.equal(patient.status, 201);
    const patientId = (await patient.json()).id;
    const policy = await request(
      "POST",
      path(org) + "/" + patientId + "/policies",
      owner.cookie,
      {
        payerId: "MOCK",
        payerName: "Mock payer",
        memberId: "TEST-ACTIVE",
        relationship: "self",
        priority: 1,
      },
    );
    assert.equal(policy.status, 201);
    return { patientId, policyId: (await policy.json()).id };
  }
  const patient = await patientAndPolicy(a);
  const foreign = await patientAndPolicy(b);
  const endpoint = "/organizations/" + a + "/verifications/bulk";
  const input = {
    ...patient,
    kind: "COVERAGE",
    priority: "NORMAL",
    serviceDate: "2026-12-05",
  };
  const item = (data = input) => ({
    idempotencyKey: randomUUID(),
    input: data,
  });
  const first = item();
  const items = [
    first,
    item({ ...input, ...foreign }),
    item(),
    item({ ...input, serviceDate: "2026-12-06" }),
  ];
  const submit = (batch, cookie = owner.cookie) =>
    request("POST", endpoint, cookie, { items: batch });

  assert.equal((await submit(items, viewer.cookie)).status, 403);
  assert.equal((await submit(items, null)).status, 401);
  assert.equal((await submit([first, first])).status, 400);
  assert.equal(
    (await submit([first, item({ ...input, extra: true })])).status,
    400,
  );
  const before = await admin.query(
    "SELECT count(*)::int AS count FROM app.verifications WHERE organization_id = $1",
    [a],
  );
  assert.equal(before.rows[0].count, 0);

  const response = await submit(items);
  assert.equal(response.status, 202);
  const batch = await response.json();
  assert.deepEqual(
    batch.results.map((entry) => entry.outcome),
    ["ACCEPTED", "REJECTED", "REJECTED", "ACCEPTED"],
  );
  assert.equal(batch.results[1].reason, "NOT_FOUND");
  assert.equal(batch.results[2].reason, "CONFLICT");
  assert.equal(batch.results[0].verification.executionState, "QUEUED");
  assert.equal(batch.results[3].verification.executionState, "QUEUED");
  assert.equal(JSON.stringify(batch).includes("TEST-ACTIVE"), false);
  const retry = await submit(items);
  assert.equal(retry.status, 202);
  assert.deepEqual(await retry.json(), batch);
  const stored = await admin.query(
    `SELECT
       (SELECT count(*)::int FROM app.verifications WHERE organization_id = $1) AS checks,
       (SELECT count(*)::int FROM app.verification_inputs WHERE organization_id = $1) AS inputs,
       (SELECT count(*)::int FROM app.audit_events WHERE organization_id = $1 AND action = 'VERIFICATION_QUEUED') AS events`,
    [a],
  );
  assert.deepEqual(stored.rows[0], { checks: 2, inputs: 2, events: 2 });
});
