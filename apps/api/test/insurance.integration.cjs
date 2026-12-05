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

test("restricted insurance HTTP endpoints mask identifiers and serialize priority conflicts", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "insurance_http_" + randomUUID().replaceAll("-", "");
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
  const path = (id) => "/organizations/" + id + "/patients";
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$2,'viewer')",
    [a, viewer.id],
  );
  const patient = await request("POST", path(a), owner.cookie, {
    firstName: "Synthetic",
    lastName: "Patient",
    dateOfBirth: "1992-02-29",
  });
  assert.equal(patient.status, 201);
  const patientId = (await patient.json()).id;
  const policies = (org) => path(org) + "/" + patientId + "/policies";
  const input = {
    payerId: "SYNTHETIC",
    payerName: "Mock payer",
    memberId: "MOCK-1234",
    groupNumber: "XYZ",
    relationship: "self",
    priority: 1,
  };
  const race = await Promise.all([
    request("POST", policies(a), owner.cookie, input),
    request("POST", policies(a), owner.cookie, input),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  const created = await race.find((r) => r.status === 201).json();
  assert.equal(created.maskedMemberId, "****1234");
  assert.equal(created.maskedGroupNumber, "****");
  assert.equal(Object.hasOwn(created, "memberId"), false);
  assert.equal(Object.hasOwn(created, "groupNumber"), false);
  assert.equal(
    (await request("POST", policies(a), viewer.cookie, input)).status,
    403,
  );
  assert.equal((await request("GET", policies(b), owner.cookie)).status, 404);
  assert.equal((await request("GET", policies(b), viewer.cookie)).status, 403);
  const child = { ...input, priority: 2, relationship: "child" };
  assert.equal(
    (await request("POST", policies(a), owner.cookie, child)).status,
    400,
  );
  const subscriber = {
    subscriberFirstName: "Synthetic",
    subscriberLastName: "Subscriber",
    subscriberDateOfBirth: "1965-01-01",
  };
  assert.equal(
    (
      await request("POST", policies(a), owner.cookie, {
        ...child,
        ...subscriber,
        subscriberDateOfBirth: "2999-01-01",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request("POST", policies(a), owner.cookie, {
        ...input,
        ...subscriber,
        priority: 2,
      })
    ).status,
    400,
  );
  const dependent = await request("POST", policies(a), owner.cookie, {
    ...child,
    ...subscriber,
  });
  assert.equal(dependent.status, 201);
  const dependentPolicy = await dependent.json();
  const list = await request("GET", policies(a), viewer.cookie);
  assert.equal(list.status, 200);
  const data = await list.json();
  assert.deepEqual(data.policies, [created, dependentPolicy]);
  assert.ok(!JSON.stringify(data).includes("MOCK-1234"));
  assert.ok(!JSON.stringify(data).includes("1965-01-01"));
  assert.ok(!JSON.stringify(data).includes("Subscriber"));
  const events = await admin.query(
    "SELECT actor_id,resource_id FROM app.audit_events WHERE organization_id = $1 AND action = 'INSURANCE_POLICY_CREATED'",
    [a],
  );
  assert.equal(events.rowCount, 2);
  assert.ok(events.rows.every((event) => event.actor_id === owner.id));
  assert.deepEqual(
    events.rows.map((event) => event.resource_id).sort(),
    [created.id, dependentPolicy.id].sort(),
  );
  const disable = policies(a) + "/" + created.id + "/disable";
  assert.equal((await request("POST", disable, viewer.cookie)).status, 403);
  const concurrent = await Promise.all([
    request("POST", disable, owner.cookie),
    request("POST", disable, owner.cookie),
  ]);
  assert.deepEqual(
    concurrent.map((r) => r.status),
    [201, 201],
  );
  for (const response of concurrent) {
    assert.equal((await response.json()).enabled, false);
  }
  const replacement = await request("POST", policies(a), owner.cookie, {
    ...input,
    memberId: "REPLACEMENT-5678",
  });
  assert.equal(replacement.status, 201);
  const newPolicy = await replacement.json();
  const history = await (
    await request("GET", policies(a) + "/history", viewer.cookie)
  ).json();
  assert.equal(history.policies.length, 3);
  assert.equal(history.nextCursor, null);
  assert.ok(history.policies.some((p) => p.id === created.id && !p.enabled));
  assert.ok(history.policies.some((p) => p.id === newPolicy.id && p.enabled));
  assert.ok(!JSON.stringify(history).includes("REPLACEMENT-5678"));
  const disabledEvents = await admin.query(
    "SELECT actor_id,resource_id FROM app.audit_events WHERE organization_id = $1 AND action = 'INSURANCE_POLICY_DISABLED'",
    [a],
  );
  assert.deepEqual(disabledEvents.rows, [
    { actor_id: owner.id, resource_id: created.id },
  ]);
  const visit = await request(
    "POST",
    "/organizations/" + a + "/appointments",
    owner.cookie,
    {
      patientId,
      policyId: created.id,
      scheduledAt: "2026-12-05T01:30:00Z",
      timeZone: "America/New_York",
      serviceType: "PT",
    },
  );
  assert.equal(visit.status, 404);
});
