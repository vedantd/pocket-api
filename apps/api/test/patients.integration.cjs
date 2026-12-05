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

test("restricted HTTP patient endpoints enforce role, tenancy, dates and pagination", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "patient_http_" + randomUUID().replaceAll("-", "");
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
  const locationPath = (org) => "/organizations/" + org + "/locations";
  const sites = await request("GET", locationPath(a), viewer.cookie);
  assert.equal(sites.status, 200);
  assert.deepEqual(await sites.json(), {
    locations: [{ id: a, name: "Main location", isDefault: true }],
  });
  assert.equal(
    (await request("GET", locationPath(b), viewer.cookie)).status,
    403,
  );
  const input = {
    firstName: " Synthetic ",
    lastName: "Patient",
    dateOfBirth: "1992-02-29",
  };
  const response = await request("POST", path(a), owner.cookie, input);
  assert.equal(response.status, 201);
  const patient = await response.json();
  assert.equal(patient.firstName, "Synthetic");
  assert.equal(patient.dateOfBirth, "1992-02-29");
  const event = await admin.query(
    "SELECT actor_id,action,resource_id FROM app.audit_events WHERE organization_id = $1 AND action = 'PATIENT_CREATED'",
    [a],
  );
  assert.deepEqual(event.rows, [
    { actor_id: owner.id, action: "PATIENT_CREATED", resource_id: patient.id },
  ]);
  // A failure in the audit insert must roll back the patient insert.
  await admin.query(
    "REVOKE INSERT (organization_id,actor_id,action,resource_id) ON app.audit_events FROM clearcheck_api",
  );
  try {
    assert.equal(
      (await request("POST", path(a), owner.cookie, input)).status,
      500,
    );
  } finally {
    await admin.query(
      "GRANT INSERT (organization_id,actor_id,action,resource_id) ON app.audit_events TO clearcheck_api",
    );
  }
  const remaining = await admin.query(
    "SELECT count(*)::int AS count FROM app.patients WHERE organization_id = $1",
    [a],
  );
  assert.equal(remaining.rows[0].count, 1);
  assert.equal(
    (await request("GET", path(a) + "/" + patient.id, viewer.cookie)).status,
    200,
  );
  assert.equal((await request("GET", path(b), viewer.cookie)).status, 403);
  assert.equal(
    (await request("GET", path(b) + "/" + patient.id, owner.cookie)).status,
    404,
  );
  assert.equal(
    (await request("POST", path(a), viewer.cookie, input)).status,
    403,
  );
  for (const dateOfBirth of [
    "2026-02-30",
    "2999-01-01",
    "1992-02-29T00:00:00Z",
  ]) {
    assert.equal(
      (await request("POST", path(a), owner.cookie, { ...input, dateOfBirth }))
        .status,
      400,
    );
  }
  assert.equal(
    (
      await request("POST", path(a), owner.cookie, {
        ...input,
        organizationId: b,
      })
    ).status,
    400,
  );
  await admin.query(
    `INSERT INTO app.patients (organization_id,first_name,last_name,date_of_birth)
     SELECT $1::uuid,'Synthetic','Patient',DATE '1990-01-01'
     FROM generate_series(1,50)`,
    [a],
  );
  const first = await (await request("GET", path(a), viewer.cookie)).json();
  assert.equal(first.patients.length, 50);
  assert.ok(first.nextCursor);
  const second = await (
    await request("GET", path(a) + "?after=" + first.nextCursor, viewer.cookie)
  ).json();
  assert.equal(second.patients.length, 1);
  assert.equal(second.nextCursor, null);
  assert.equal(
    new Set([...first.patients, ...second.patients].map((p) => p.id)).size,
    51,
  );
  assert.deepEqual(await (await request("GET", path(b), owner.cookie)).json(), {
    patients: [],
    nextCursor: null,
  });
  const correct = path(a) + "/" + patient.id + "/correct";
  const change = {
    firstName: "Corrected",
    lastName: "Patient",
    dateOfBirth: "1992-02-28",
    revision: 1,
  };
  assert.equal(patient.revision, 1);
  assert.equal(
    (await request("POST", correct, viewer.cookie, change)).status,
    403,
  );
  assert.equal(
    (
      await request(
        "POST",
        path(b) + "/" + patient.id + "/correct",
        owner.cookie,
        change,
      )
    ).status,
    404,
  );
  const race = await Promise.all([
    request("POST", correct, owner.cookie, change),
    request("POST", correct, owner.cookie, change),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const updated = await race.find((r) => r.status === 200).json();
  assert.equal(updated.revision, 2);
  assert.equal(updated.firstName, "Corrected");
  assert.equal(updated.dateOfBirth, "1992-02-28");
  const corrections = await admin.query(
    "SELECT actor_id,resource_id FROM app.audit_events WHERE organization_id = $1 AND action = 'PATIENT_CORRECTED'",
    [a],
  );
  assert.deepEqual(corrections.rows, [
    { actor_id: owner.id, resource_id: patient.id },
  ]);
  const search = path(a) + "/search";
  const matching = await request("POST", search, viewer.cookie, {
    query: "  corrected patient  ",
  });
  assert.equal(matching.status, 200);
  const matched = await matching.json();
  assert.deepEqual(
    matched.patients.map((p) => p.id),
    [patient.id],
  );
  assert.equal(matched.nextCursor, null);
  const reversed = await request("POST", search, viewer.cookie, {
    query: "Patient corrected",
  });
  assert.equal(reversed.status, 200);
  assert.equal((await reversed.json()).patients[0].id, patient.id);
  for (const query of ["%%", "__", "x' OR 1=1 --"]) {
    const response = await request("POST", search, owner.cookie, { query });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).patients, []);
  }
  assert.equal(
    (await request("POST", search, owner.cookie, { query: "a" })).status,
    400,
  );
  assert.equal(
    (
      await request("POST", path(b) + "/search", viewer.cookie, {
        query: "corrected",
      })
    ).status,
    403,
  );
  const foreign = await request("POST", path(b) + "/search", owner.cookie, {
    query: "corrected",
  });
  assert.equal(foreign.status, 200);
  assert.deepEqual((await foreign.json()).patients, []);
});
