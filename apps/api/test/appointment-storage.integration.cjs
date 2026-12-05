const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("appointments enforce tenant/patient/policy consistency and local service dates", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "appt_api_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_api`,
  );
  const runtime = new URL(url);
  runtime.username = role;
  runtime.password = password;
  const db = new Database(runtime.toString());
  t.after(async () => {
    try {
      await db.onApplicationShutdown();
      await admin.query(`DROP ROLE "${role}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });
  const actor = randomUUID();
  const a = randomUUID();
  const b = randomUUID();
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [actor, actor + "@example.invalid"],
  );
  await admin.query(
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'Appointment A','1234567893',$3),($2,'Appointment B','1234567893',$3)",
    [a, b, actor],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'staff'),($2,$3,'staff')",
    [a, b, actor],
  );
  const tenant = new TenantDatabase(db);
  const fixture = (org) =>
    tenant.run(actor, org, "clinic:write", async (c) => {
      const patient = await c.query(
        "INSERT INTO app.patients (organization_id,first_name,last_name,date_of_birth) VALUES ($1,'Synthetic','Patient','1990-01-01') RETURNING id",
        [org],
      );
      const patientId = patient.rows[0].id;
      const policy = await c.query(
        `INSERT INTO app.insurance_policies
         (organization_id,patient_id,payer_id,payer_name,member_id,relationship,priority)
         VALUES ($1,$2,'MOCK','Mock payer','TEST-1234','self',1) RETURNING id`,
        [org, patientId],
      );
      return { patientId, policyId: policy.rows[0].id };
    });
  const first = await fixture(a);
  const second = await fixture(a);
  const foreign = await fixture(b);
  const insert = (c, org, patient, policy, date = "2026-12-04") =>
    c.query(
      `INSERT INTO app.appointments
       (organization_id,patient_id,policy_id,scheduled_at,time_zone,service_date,service_type)
       VALUES ($1,$2,$3,'2026-12-05T01:30:00Z','America/New_York',$4,'PT')
       RETURNING id`,
      [org, patient, policy, date],
    );
  const appointment = await tenant.run(actor, a, "clinic:write", (c) =>
    insert(c, a, first.patientId, first.policyId),
  );
  await tenant.run(actor, b, "clinic:write", (c) =>
    insert(c, b, foreign.patientId, foreign.policyId),
  );
  await tenant.run(actor, a, "clinic:read", async (c) => {
    assert.deepEqual(
      (await c.query("SELECT id FROM app.appointments")).rows,
      appointment.rows,
    );
  });
  assert.equal((await db.query("SELECT id FROM app.appointments")).rowCount, 0);
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      insert(c, a, first.patientId, second.policyId),
    ),
    { code: "23503" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      insert(c, a, foreign.patientId, foreign.policyId),
    ),
    { code: "23503" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      insert(c, b, foreign.patientId, foreign.policyId),
    ),
    { code: "42501" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      insert(c, a, first.patientId, first.policyId, "2026-12-05"),
    ),
    { code: "23514" },
  );
  await assert.rejects(db.query("DELETE FROM app.appointments"), {
    code: "42501",
  });
});
