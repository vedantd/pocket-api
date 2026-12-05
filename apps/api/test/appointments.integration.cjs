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

test("restricted appointment HTTP endpoints preserve local dates and patient-policy boundaries", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "appt_http_" + randomUUID().replaceAll("-", "");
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
        memberId: "MOCK-1234",
        relationship: "self",
        priority: 1,
      },
    );
    assert.equal(policy.status, 201);
    return { patientId, policyId: (await policy.json()).id };
  }
  const patient = await patientAndPolicy(a);
  const other = await patientAndPolicy(a);
  const foreign = await patientAndPolicy(b);
  const visits = (org) => "/organizations/" + org + "/appointments";
  const input = {
    ...patient,
    scheduledAt: "2026-12-05T01:30:00Z",
    timeZone: "America/New_York",
    serviceType: "PT",
  };
  const response = await request("POST", visits(a), owner.cookie, input);
  assert.equal(response.status, 201);
  const visit = await response.json();
  assert.equal(visit.serviceDate, "2026-12-04");
  assert.equal(visit.scheduledAt, "2026-12-05T01:30:00.000Z");
  assert.equal(visit.status, "scheduled");
  assert.equal(
    (await request("GET", visits(a) + "/" + visit.id, viewer.cookie)).status,
    200,
  );
  assert.equal(
    (await request("POST", visits(a), viewer.cookie, input)).status,
    403,
  );
  assert.equal(
    (await request("GET", visits(b) + "/" + visit.id, owner.cookie)).status,
    404,
  );
  for (const patch of [{ policyId: other.policyId }, foreign]) {
    assert.equal(
      (await request("POST", visits(a), owner.cookie, { ...input, ...patch }))
        .status,
      404,
    );
  }
  for (const patch of [
    { timeZone: "America/Not_A_Zone" },
    { scheduledAt: "2026-12-05T01:30:00" },
    { serviceType: "UNKNOWN" },
  ]) {
    assert.equal(
      (await request("POST", visits(a), owner.cookie, { ...input, ...patch }))
        .status,
      400,
    );
  }
  // Distinct instants during the fall DST overlap are both unambiguous.
  for (const offset of ["-04:00", "-05:00"]) {
    const response = await request("POST", visits(a), owner.cookie, {
      ...input,
      scheduledAt: "2026-11-01T01:30:00" + offset,
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).serviceDate, "2026-11-01");
  }
  const events = await admin.query(
    "SELECT actor_id,resource_id FROM app.audit_events WHERE organization_id = $1 AND action = 'APPOINTMENT_CREATED'",
    [a],
  );
  assert.equal(events.rowCount, 3);
  assert.ok(events.rows.every((event) => event.actor_id === owner.id));
  assert.ok(events.rows.some((event) => event.resource_id === visit.id));
  await admin.query(
    `INSERT INTO app.appointments
       (organization_id,patient_id,policy_id,scheduled_at,time_zone,service_date,service_type)
     SELECT $1::uuid,$2::uuid,$3::uuid,'2026-12-05T01:30:00Z',
       'America/New_York','2026-12-04','PT' FROM generate_series(1,48)`,
    [a, patient.patientId, patient.policyId],
  );
  const first = await (await request("GET", visits(a), viewer.cookie)).json();
  assert.equal(first.appointments.length, 50);
  assert.ok(first.nextCursor);
  const second = await (
    await request(
      "GET",
      visits(a) + "?after=" + first.nextCursor,
      viewer.cookie,
    )
  ).json();
  assert.equal(second.appointments.length, 1);
  assert.equal(second.nextCursor, null);
  assert.equal(
    new Set([...first.appointments, ...second.appointments].map((p) => p.id))
      .size,
    51,
  );
  const day = await (
    await request("GET", visits(a) + "?serviceDate=2026-12-04", viewer.cookie)
  ).json();
  assert.equal(day.appointments.length, 49);
  assert.equal(day.nextCursor, null);
  assert.ok(
    day.appointments.every(
      (item) =>
        item.serviceDate === "2026-12-04" &&
        item.patientName === "Synthetic Patient",
    ),
  );
  const wrongDay = await (
    await request("GET", visits(a) + "?serviceDate=2026-12-05", viewer.cookie)
  ).json();
  assert.deepEqual(wrongDay.appointments, []);
  assert.equal(
    (await request("GET", visits(a) + "?serviceDate=2026-02-30", viewer.cookie))
      .status,
    400,
  );
  assert.equal(
    (await request("GET", visits(b) + "?serviceDate=2026-12-04", viewer.cookie))
      .status,
    403,
  );
  const reschedule = visits(a) + "/" + visit.id + "/reschedule";
  const cancel = visits(a) + "/" + visit.id + "/cancel";
  const change = {
    revision: 1,
    scheduledAt: "2026-12-07T01:30:00Z",
    timeZone: "America/New_York",
    policyId: patient.policyId,
  };
  assert.equal(visit.revision, 1);
  assert.equal(
    (await request("POST", reschedule, viewer.cookie, change)).status,
    403,
  );
  assert.equal(
    (
      await request("POST", reschedule, owner.cookie, {
        ...change,
        policyId: other.policyId,
      })
    ).status,
    404,
  );
  const race = await Promise.all([
    request("POST", reschedule, owner.cookie, change),
    request("POST", reschedule, owner.cookie, change),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const updated = await race.find((r) => r.status === 200).json();
  assert.equal(updated.revision, 2);
  assert.equal(updated.serviceDate, "2026-12-06");
  assert.equal(updated.id, visit.id);
  assert.equal(
    (await request("POST", cancel, owner.cookie, { revision: 1 })).status,
    409,
  );
  const cancelled = await request("POST", cancel, owner.cookie, {
    revision: 2,
  });
  assert.equal(cancelled.status, 200);
  assert.equal((await cancelled.json()).status, "cancelled");
  assert.equal(
    (
      await request("POST", reschedule, owner.cookie, {
        ...change,
        revision: 3,
      })
    ).status,
    409,
  );
  const transitions = await admin.query(
    "SELECT action FROM app.audit_events WHERE organization_id = $1 AND resource_id = $2 ORDER BY occurred_at,id",
    [a, visit.id],
  );
  assert.deepEqual(
    transitions.rows.map((row) => row.action),
    ["APPOINTMENT_CREATED", "APPOINTMENT_RESCHEDULED", "APPOINTMENT_CANCELLED"],
  );
});
