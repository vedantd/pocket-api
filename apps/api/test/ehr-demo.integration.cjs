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

test("synthetic EHR sync is authorized, idempotent and clinic scoped", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "ehr_http_" + randomUUID().replaceAll("-", "");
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
  const request = (method, path, cookie, body) =>
    fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...(cookie ? { cookie } : {}),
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
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$2,'viewer')",
    [a, viewer.id],
  );
  const sync = (org) => "/organizations/" + org + "/ehr/demo/sync";
  const body = { serviceDate: "2026-12-08" };
  assert.equal((await request("POST", sync(a), null, body)).status, 401);
  assert.equal(
    (await request("POST", sync(a), viewer.cookie, body)).status,
    403,
  );
  assert.equal(
    (await request("POST", sync(b), viewer.cookie, body)).status,
    403,
  );
  for (const invalid of [
    { serviceDate: "2026-02-30" },
    { serviceDate: "1800-01-01" },
    { ...body, patientId: "untrusted" },
    { ...body, url: "https://example.invalid" },
  ]) {
    assert.equal(
      (await request("POST", sync(a), owner.cookie, invalid)).status,
      400,
    );
  }
  const race = await Promise.all([
    request("POST", sync(a), owner.cookie, body),
    request("POST", sync(a), owner.cookie, body),
  ]);
  assert.ok(race.every((response) => response.status === 200));
  const [first, replay] = await Promise.all(race.map((r) => r.json()));
  assert.equal(first.kind, "IMPORTED");
  assert.equal(replay.kind, "IMPORTED");
  assert.equal(first.appointmentId, replay.appointmentId);
  assert.equal(first.patientId, replay.patientId);
  assert.equal(first.policyId, replay.policyId);
  assert.equal(first.verification.id, replay.verification.id);
  assert.equal(first.verification.executionState, "QUEUED");
  assert.equal(first.verification.coverageState, "UNKNOWN");
  assert.equal(
    [first, replay].filter((item) => item.createdAppointment).length,
    1,
  );
  const other = await request("POST", sync(b), owner.cookie, body);
  assert.equal(other.status, 200);
  const foreign = await other.json();
  assert.notEqual(first.patientId, foreign.patientId);
  assert.notEqual(first.appointmentId, foreign.appointmentId);
  assert.notEqual(first.verification.id, foreign.verification.id);

  // A different authorized actor replays the same automatic submission.
  await admin.query(
    "UPDATE app.organization_memberships SET role = 'staff' WHERE organization_id = $1 AND user_id = $2",
    [a, viewer.id],
  );
  const staffReplay = await request("POST", sync(a), viewer.cookie, body);
  assert.equal(staffReplay.status, 200);
  assert.equal(
    (await staffReplay.json()).verification.id,
    first.verification.id,
  );
  const checks = await request(
    "GET",
    "/organizations/" + a + "/verifications",
    owner.cookie,
  );
  assert.equal(checks.status, 200);
  const worklist = await checks.json();
  assert.equal(worklist.verifications.length, 1);
  assert.equal(worklist.verifications[0].id, first.verification.id);
  assert.equal(worklist.verifications[0].appointmentId, first.appointmentId);
  const audit = await admin.query(
    "SELECT actor_id FROM app.audit_events WHERE organization_id = $1 AND action = 'VERIFICATION_QUEUED'",
    [a],
  );
  assert.equal(audit.rowCount, 1);
  assert.equal(audit.rows[0].actor_id, owner.id);

  const visits = "/organizations/" + a + "/appointments";
  const listing = await request("GET", visits, viewer.cookie);
  assert.equal(listing.status, 200);
  const records = await listing.json();
  assert.equal(records.appointments.length, 1);
  assert.equal(records.appointments[0].id, first.appointmentId);
  assert.equal(records.appointments[0].serviceDate, body.serviceDate);
  assert.equal(
    (
      await request(
        "GET",
        "/organizations/" + b + "/appointments/" + first.appointmentId,
        owner.cookie,
      )
    ).status,
    404,
  );
});
